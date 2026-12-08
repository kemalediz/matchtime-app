/**
 * ONE-OFF: ask existing pool members who never gave a travel distance how
 * far they will travel (Kemal, 8 Dec 2026 14:17; fixes from the review of
 * 53d0be50).
 *
 *   # DRY RUN (default): one READ ONLY transaction, rolled back. Prints the
 *   # count and the exact English and Turkish text. No names, no phones.
 *   npx tsx --env-file=.env scripts/pool-distance-ask-once.ts
 *
 *   # Queue the DMs. Only with an explicit go from Kemal for this run
 *   # (queuing a WhatsApp DM counts as a send).
 *   npx tsx --env-file=.env scripts/pool-distance-ask-once.ts --apply
 *
 * WHO: the pure rule `src/lib/pool/distance-ask-rules.ts` `distanceAskDue`
 * decides; the SQL here is only its coarse cut (DISTANCE_ASK_CANDIDATES_SQL,
 * pinned to the rule by its test). Left out: anyone not active, without
 * consent, a number or on another distance, a staff test, anyone whose club
 * DM opt-out covers him (as pool offers at dispatch), anyone the daily later
 * question may still ask (it carries the distance), and anyone asked or
 * answering since the distance went into the question, or asked this before.
 *
 * HOW HIS ANSWER IS READ (no new reading code): a platform DM under the
 * later question's purpose ("pool-details-ask") with its own refId
 * (`distanceAskRefId`, once per profile, the dedupe key under `queueOnce`'s
 * refId lock). `loadDetailsAsk` shows it to the pool's DM reader, and
 * `saveDetailsFromWords` saves the answer onto maxMiles (rounded down to 1,
 * 3, 5, 10 or 15). Stopping or pausing before it goes takes it back.
 *
 * WHEN: held to POOL_DETAILS.secondAskAt (18:00 London). At most
 * POOL_DETAILS.perRun a London day, counting the distance asks already
 * queued today, so a second run the same day only fills what is left.
 *
 * PROD READS: small targeted SELECTs only, inside BEGIN READ ONLY ...
 * ROLLBACK. Never a session-level SET (the 2026-09-29 pooler incident).
 */
import pg from "pg";
import { DM_SUB_FIELDS } from "../src/lib/dm-subscriptions";
import { DETAILS_ASK_PURPOSE, POOL_DETAILS, detailsAskRefId, distanceAskRefId, hoursPending } from "../src/lib/pool/details-rules";
import {
  DISTANCE_ASK_CANDIDATES_PARAMS,
  DISTANCE_ASK_CANDIDATES_SQL,
  POOL_DISTANCE_ASK,
  distanceAskDue,
  distanceAskRoomToday,
} from "../src/lib/pool/distance-ask-rules";
import { poolDistanceAskText } from "../src/lib/pool/copy";
import { londonWallClockToUtc } from "../src/lib/london-time";

const APPLY = process.argv.includes("--apply");

interface Candidate {
  id: string;
  userId: string;
  status: string;
  consentAt: Date | null;
  staffTest: boolean;
  maxMiles: number;
  language: string;
  displayName: string | null;
  createdAt: Date;
  phone: string | null;
}

interface Selection {
  due: Candidate[];
  queuedToday: number;
}

async function select(now: Date): Promise<Selection> {
  const url = process.env.DATABASE_URL;
  if (!url) throw Object.assign(new Error("no database"), { code: "NO_DATABASE_URL" });
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const startOfToday = londonWallClockToUtc(now, "00:00");
    const today = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "PlatformJob" WHERE purpose = $1 AND "refId" LIKE 'pool-details-ask:%:distance' AND "createdAt" >= $2`,
      [DETAILS_ASK_PURPOSE, startOfToday],
    );
    const queuedToday = Number(today.rows[0]?.n ?? 0);

    const { rows } = await client.query<Candidate>(DISTANCE_ASK_CANDIDATES_SQL, [...DISTANCE_ASK_CANDIDATES_PARAMS]);
    if (rows.length === 0) return { due: [], queuedToday };
    const ids = rows.map((r) => r.id);
    const userIds = rows.map((r) => r.userId);

    const subCols = DM_SUB_FIELDS.map((f) => `"${f}"`).join(", ");
    const [memberships, availability, answered, jobs] = await Promise.all([
      // His live memberships' DM preferences, as dispatch loads them.
      client.query<Record<string, unknown>>(`SELECT "userId", "subPrefsUpdatedAt", ${subCols} FROM "Membership" WHERE "userId" = ANY($1::text[]) AND "leftAt" IS NULL`, [userIds]),
      client.query<{ profileId: string; fromMin: number; toMin: number }>(`SELECT "profileId", "fromMin", "toMin" FROM "PoolAvailability" WHERE "profileId" = ANY($1::text[])`, [ids]),
      client.query<{ key: string; createdAt: Date }>(`SELECT key, "createdAt" FROM "SentNotification" WHERE key = ANY($1::text[])`, [ids.map((id) => `pool-details:${id}:answered`)]),
      client.query<{ purpose: string; refId: string; createdAt: Date }>(
        `SELECT purpose, "refId", "createdAt" FROM "PlatformJob"
          WHERE kind = 'dm'
            AND ((purpose = $1 AND "refId" = ANY($2::text[])) OR (purpose = 'pool-welcome' AND "refId" = ANY($3::text[]) AND "createdAt" >= $4))`,
        [DETAILS_ASK_PURPOSE, [...ids.map(detailsAskRefId), ...ids.map(distanceAskRefId)], ids.map((id) => `pool-welcome:${id}`), POOL_DISTANCE_ASK.askedSince],
      ),
    ]);
    const since = POOL_DISTANCE_ASK.askedSince.getTime();
    const answeredAt = new Map(answered.rows.map((r) => [r.key, new Date(r.createdAt)]));
    const jobAt = new Map(jobs.rows.map((j) => [j.refId, new Date(j.createdAt)]));

    const due = rows.filter((r) => {
      const ans = answeredAt.get(`pool-details:${r.id}:answered`);
      const later = jobAt.get(detailsAskRefId(r.id));
      const welcome = jobAt.get(`pool-welcome:${r.id}`);
      return distanceAskDue({
        status: r.status,
        consentAt: r.consentAt,
        staffTest: r.staffTest,
        hasPhone: !!r.phone,
        maxMiles: r.maxMiles,
        memberships: memberships.rows
          .filter((m) => m.userId === r.userId)
          .map((m) => ({ ...Object.fromEntries(DM_SUB_FIELDS.map((f) => [f, m[f] === true])), subPrefsUpdatedAt: (m.subPrefsUpdatedAt as Date | null) ?? null }) as never),
        hoursPending: hoursPending(availability.rows.filter((a) => a.profileId === r.id)),
        detailsAnswered: !!ans,
        laterQuestionQueued: !!later,
        answeredSinceDistanceAsked: !!ans && ans.getTime() >= since,
        askedSinceDistanceAsked: (!!later && later.getTime() >= since) || !!welcome,
        distanceAskQueued: jobAt.has(distanceAskRefId(r.id)),
        now,
      });
    });
    return { due, queuedToday };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}

async function main() {
  const now = new Date();
  const { due, queuedToday } = await select(now);
  const room = distanceAskRoomToday(queuedToday);
  const en = due.filter((r) => r.language !== "tr").length;
  const fullForm = due.filter((r) => new Date(r.createdAt).getTime() < POOL_DISTANCE_ASK.shortFormSince.getTime()).length;
  console.log(`Pool members to ask how far they will travel: ${due.length} (en ${en}, tr ${due.length - en})`);
  console.log(`  of whom joined while the full form (travel choice shown, 3 picked) was the sign-up: ${fullForm}`);
  console.log(`  distance asks already queued today: ${queuedToday}; room today: ${room} (cap ${POOL_DETAILS.perRun} a day)`);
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
  const at = londonWallClockToUtc(now, POOL_DETAILS.secondAskAt);
  const sendAt = at > now ? at : londonWallClockToUtc(new Date(now.getTime() + 24 * 3600_000), POOL_DETAILS.secondAskAt);
  let queued = 0;
  for (const r of due) {
    if (queued >= room) break;
    const text = poolDistanceAskText(r.language === "tr" ? "tr" : "en", { displayName: r.displayName });
    const phone = r.phone!.replace(/^\+/, "");
    if (await queueOnce(phone, text, DETAILS_ASK_PURPOSE, distanceAskRefId(r.id), sendAt)) queued++;
  }
  console.log(`Queued ${queued} of ${due.length}, to go at ${sendAt.toISOString()}.${due.length > queued ? " The rest wait for tomorrow's run." : ""}`);
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    const code = err && typeof err === "object" && "code" in err && typeof (err as { code: unknown }).code === "string" ? (err as { code: string }).code : null;
    console.error(code ? `pool-distance-ask-once failed: ${code}` : "pool-distance-ask-once failed");
    process.exit(1);
  },
);
