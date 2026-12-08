/**
 * ONE-OFF: ask existing pool members who never gave a travel distance how
 * far they will travel (Kemal, 8 Dec 2026 14:17).
 *
 *   # DRY RUN (default): one READ ONLY transaction, rolled back. Prints the
 *   # count and the exact English and Turkish text. No names, no phones.
 *   npx tsx --env-file=.env scripts/pool-distance-ask-once.ts
 *
 *   # Queue the DMs. Only with an explicit go from Kemal for this run
 *   # (queuing a WhatsApp DM counts as a send).
 *   npx tsx --env-file=.env scripts/pool-distance-ask-once.ts --apply
 *
 * WHO (the pure rule is `details-rules.ts` `distanceAskDue`):
 *   an ACTIVE profile (not paused, stopped or waiting to confirm), with
 *   consent, a user with a number, not a staff test, still on the default
 *   3 miles, and never asked the distance: no later question or welcome
 *   queued since the distance went into them (POOL_DISTANCE_ASK.askedSince),
 *   no answer saved since then, and this question never queued before.
 *   Apply migration 20261208160000_pool_travel_15 first, so an answer of
 *   "15 miles" or more can be saved.
 *
 * HOW HIS ANSWER IS READ (no new reading code): the DM is a platform DM
 * under the later question's purpose ("pool-details-ask") with its own
 * refId (`distanceAskRefId`, once per profile: the dedupe key, under the
 * refId lock of `queueOnce`). `loadDetailsAsk` shows it to the pool's DM
 * reader like the later question, his answer is read by `reply-reader.ts`
 * and saved onto maxMiles by `saveDetailsFromWords` (rounded down to 1, 3,
 * 5, 10 or 15). Stopping or pausing before it goes takes it back
 * (`manage.ts`, a cancellable purpose).
 *
 * WHEN: held to POOL_DETAILS.secondAskAt (18:00 London) like the later
 * question; at most POOL_DETAILS.perRun per run. Re-running is safe: a
 * profile already asked is skipped.
 *
 * PROD READS: small targeted SELECTs only, inside BEGIN READ ONLY ...
 * ROLLBACK. Never a session-level SET (the 2026-09-29 pooler incident).
 */
import pg from "pg";
import { POOL_DETAILS, POOL_DISTANCE_ASK, DETAILS_ASK_PURPOSE, detailsAskRefId, distanceAskDue, distanceAskRefId } from "../src/lib/pool/details-rules";
import { DEFAULT_POOL_TRAVEL_MILES } from "../src/lib/pool/rules";
import { poolDistanceAskText } from "../src/lib/pool/copy";

const APPLY = process.argv.includes("--apply");

interface Row {
  id: string;
  status: string;
  consentAt: Date | null;
  staffTest: boolean;
  maxMiles: number;
  language: string;
  displayName: string | null;
  phone: string | null;
}

async function selectDue(): Promise<Row[]> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (run with --env-file=.env)");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const { rows } = await client.query<Row>(
      `SELECT p.id, p.status, p."consentAt", p."staffTest", p."maxMiles", p.language, p."displayName", u."phoneNumber" AS phone
         FROM "PoolProfile" p
         JOIN "User" u ON u.id = p."userId"
        WHERE p.status = 'active'
          AND p."consentAt" IS NOT NULL
          AND p."staffTest" = false
          AND p."maxMiles" = $1
          AND u."phoneNumber" IS NOT NULL
        ORDER BY p."consentAt" ASC
        LIMIT 2000`,
      [DEFAULT_POOL_TRAVEL_MILES],
    );
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const since = POOL_DISTANCE_ASK.askedSince;
    const answered = await client.query<{ key: string }>(
      `SELECT key FROM "SentNotification" WHERE key = ANY($1::text[]) AND "createdAt" >= $2`,
      [ids.map((id) => `pool-details:${id}:answered`), since],
    );
    const askedSince = await client.query<{ refId: string }>(
      `SELECT "refId" FROM "PlatformJob"
        WHERE kind = 'dm' AND "createdAt" >= $3
          AND ((purpose = $4 AND "refId" = ANY($1::text[])) OR (purpose = 'pool-welcome' AND "refId" = ANY($2::text[])))`,
      [ids.map(detailsAskRefId), ids.map((id) => `pool-welcome:${id}`), since, DETAILS_ASK_PURPOSE],
    );
    const queuedBefore = await client.query<{ refId: string }>(
      `SELECT "refId" FROM "PlatformJob" WHERE purpose = $2 AND "refId" = ANY($1::text[])`,
      [ids.map(distanceAskRefId), DETAILS_ASK_PURPOSE],
    );
    const answeredSet = new Set(answered.rows.map((r) => r.key));
    const askedSet = new Set(askedSince.rows.map((r) => r.refId));
    const queuedSet = new Set(queuedBefore.rows.map((r) => r.refId));
    return rows.filter((r) =>
      distanceAskDue({
        status: r.status,
        consentAt: r.consentAt,
        staffTest: r.staffTest,
        hasPhone: !!r.phone,
        maxMiles: r.maxMiles,
        answeredSinceDistanceAsked: answeredSet.has(`pool-details:${r.id}:answered`),
        askedSinceDistanceAsked: askedSet.has(detailsAskRefId(r.id)) || askedSet.has(`pool-welcome:${r.id}`),
        distanceAskQueued: queuedSet.has(distanceAskRefId(r.id)),
      }),
    );
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}

async function main() {
  const due = await selectDue();
  const byLang = due.reduce<Record<string, number>>((acc, r) => ((acc[r.language === "tr" ? "tr" : "en"] = (acc[r.language === "tr" ? "tr" : "en"] ?? 0) + 1), acc), {});
  console.log(`Pool members to ask how far they will travel: ${due.length} (en ${byLang.en ?? 0}, tr ${byLang.tr ?? 0})`);
  console.log("");
  console.log("EN, with his first name when the profile has one:");
  console.log(`  ${poolDistanceAskText("en", { displayName: "Name X" }).replace(/^Name/, "<first name>")}`);
  console.log("EN, without a name:");
  console.log(`  ${poolDistanceAskText("en", { displayName: null })}`);
  console.log("TR, with his first name:");
  console.log(`  ${poolDistanceAskText("tr", { displayName: "Name X" }).replace(/^Name/, "<first name>")}`);
  console.log("TR, without a name:");
  console.log(`  ${poolDistanceAskText("tr", { displayName: null })}`);
  console.log("");

  if (!APPLY) {
    console.log("DRY RUN: nothing queued. Pass --apply to queue (only with Kemal's go for this run).");
    return;
  }

  // --apply: the app's own queue (refId lock, once per profile).
  const { queueOnce } = await import("../src/lib/pool/queue-once");
  const { londonWallClockToUtc } = await import("../src/lib/london-time");
  const now = new Date();
  const today = londonWallClockToUtc(now, POOL_DETAILS.secondAskAt);
  const sendAt = today > now ? today : londonWallClockToUtc(new Date(now.getTime() + 24 * 3600_000), POOL_DETAILS.secondAskAt);
  let queued = 0;
  for (const r of due) {
    if (queued >= POOL_DETAILS.perRun) break;
    const text = poolDistanceAskText(r.language === "tr" ? "tr" : "en", { displayName: r.displayName });
    const phone = r.phone!.replace(/^\+/, "");
    if (await queueOnce(phone, text, DETAILS_ASK_PURPOSE, distanceAskRefId(r.id), sendAt)) queued++;
  }
  console.log(`Queued ${queued} of ${due.length}, to go at ${sendAt.toISOString()}.${due.length > queued ? " Run again for the rest." : ""}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
