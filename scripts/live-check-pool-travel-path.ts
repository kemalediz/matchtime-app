/**
 * HOW FAR HE WILL TRAVEL, THE WHOLE DM PATH ONCE (Kemal, 2026-12-08). PAID.
 *
 * A short-form sign-up (Tuesday and Saturday, any time, any format, the
 * 3-mile default) answers the welcome's question in a private message. This
 * runs the production DM handler, `answerPoolOfferReply` (`reply.ts`), end
 * to end on the real model: his profile and the welcome are loaded, the
 * reader (`reply-reader.ts`, Haiku 5.5) reads his words, `reply-rules.ts`
 * decides, `saveDetailsFromWords` puts the answer through the manage page's
 * validator and writer, and the saved line is queued.
 *
 * NO DATABASE, NOTHING SENT. The Prisma client is replaced, before anything
 * imports it, by an in-memory fake that serves this one person and RECORDS
 * every write (the profile update, the queued DM) instead of making it.
 * `DATABASE_URL` is pointed at a closed port first, so anything the fake
 * does not serve fails instead of reaching a real database.
 *
 *   ANTHROPIC_API_KEY_DEV=... npx tsx scripts/live-check-pool-travel-path.ts
 *
 * One model call. Prints what would be written and sent, and the cost.
 */
process.env.DATABASE_URL = "postgresql://nobody:nothing@127.0.0.1:1/none";
process.env.AUTH_SECRET ||= "live-check-pool-travel-path";

import { spendDevApiKeyOrExit } from "../e2e/helpers/dev-api-key.ts";

spendDevApiKeyOrExit("the pool travel distance DM path check");

const NOW = new Date("2026-12-08T12:00:00Z");
const HIS = "447700900222";
const USER = "user-kt14";
const PROFILE = "prof-kt14";
const WORDS = "Tuesdays after 7, 5 or 7 a side. I can drive so happy to go up to 15 miles";

const writes: Array<{ model: string; op: string; args: unknown }> = [];
let usd = 0;
let calls = 0;

const profileRow = {
  id: PROFILE,
  userId: USER,
  status: "active",
  displayName: "Sam K",
  areaDistrict: "KT14",
  areaLat: 51.35,
  areaLng: -0.49,
  maxMiles: 3,
  language: "en",
  user: { phoneNumber: `+${HIS}` },
  availability: [
    { day: 2, fromMin: 0, toMin: 1440 },
    { day: 6, fromMin: 0, toMin: 1440 },
  ],
  sports: [{ sport: "football", otherName: "", formats: [] as number[], level: null, levelText: null }],
};

/** One model's delegate: reads this person, records every write. */
function delegate(model: string): Record<string, (args?: unknown) => Promise<unknown>> {
  const record = (op: string) => async (args?: unknown) => {
    writes.push({ model, op, args });
    return op.endsWith("Many") ? { count: 1 } : { id: `${model}-new` };
  };
  const reads: Record<string, (args?: unknown) => Promise<unknown>> = {
    findUnique: async () => (model === "poolProfile" ? profileRow : null),
    // His User, by his number (rule 12: a DM only to a number MatchTime knows).
    findFirst: async () => (model === "user" ? { id: USER } : null),
    findMany: async () => {
      if (model === "platformJob") {
        // The welcome, with its question, delivered to his number an hour ago.
        const { poolWelcomeText, poolDetailsQuestion } = await import("../src/lib/pool/copy.ts");
        return [
          {
            text: poolWelcomeText("en", { displayName: "Sam K", earlyList: false, manageLink: "https://matchtime.ai/r/abc", details: poolDetailsQuestion("en", [2, 6]) }),
            sentAt: new Date(NOW.getTime() - 3600_000),
            createdAt: new Date(NOW.getTime() - 3600_000),
            waMessageId: "wa-welcome",
          },
        ];
      }
      if (model === "poolSport") return [{ sport: "football", otherName: "" }];
      return [];
    },
    count: async () => 0,
    aggregate: async () => ({ _sum: { costUsd: 0, usd: 0 } }),
  };
  return new Proxy(reads, {
    get: (target, op: string) => target[op] ?? record(op),
  });
}

const fakeDb = new Proxy({} as Record<string, unknown>, {
  get: (_t, prop: string) => {
    if (prop === "$transaction") return async (ops: unknown) => (typeof ops === "function" ? (ops as (tx: unknown) => unknown)(fakeDb) : Promise.all(ops as Promise<unknown>[]));
    // The AI budget ledger reserves with one INSERT ... RETURNING ok: grant it.
    if (prop === "$queryRaw" || prop === "$queryRawUnsafe") return async () => [{ ok: 1 }];
    if (prop === "$executeRaw" || prop === "$executeRawUnsafe") return async () => 0;
    if (prop === "then") return undefined;
    return delegate(prop);
  },
});
(globalThis as unknown as { prisma: unknown }).prisma = fakeDb;

async function main() {
  const llm = await import("../src/lib/pipeline/llm.ts");
  // Count the model's calls and dollars as `scripts/live-check-pool-reply.ts` does.
  const origLog = console.log;
  console.log = (...a: unknown[]) => {
    const line = a.map(String).join(" ");
    const m = line.match(/\[llm-usage\].* usd=([\d.]+)/);
    if (m) {
      calls++;
      usd += Number(m[1]);
    }
    origLog(...a);
  };
  void llm;
  const { answerPoolOfferReply } = await import("../src/lib/pool/reply.ts");
  const answer = await answerPoolOfferReply({ userId: USER, text: WORDS, phone: HIS, waMessageId: "wa-his-answer", now: NOW });
  console.log = origLog;

  console.log(`\nHis words: ${JSON.stringify(WORDS)}`);
  console.log(`Handler's answer: ${answer}`);
  const update = writes.find((w) => w.model === "poolProfile" && w.op === "update");
  const data = (update?.args as { data?: Record<string, unknown> } | undefined)?.data;
  console.log(`Profile write: ${data ? JSON.stringify({ maxMiles: data.maxMiles, availability: data.availability, sports: data.sports }) : "none"}`);
  const dm = writes.find((w) => w.model === "platformJob" && w.op === "create");
  const dmData = (dm?.args as { data?: { text?: string; phone?: string; purpose?: string } } | undefined)?.data;
  console.log(`Queued DM (recorded, not sent): ${dmData ? `${dmData.purpose} to ${dmData.phone}\n${dmData.text}` : "none"}`);
  console.log(`Every write: ${writes.map((w) => `${w.model}.${w.op}`).join(", ")}`);
  const ok = answer === "pool-details-saved" && data?.maxMiles === 10 && /Travel: up to 10 miles\./.test(dmData?.text ?? "");
  console.log(`\n${ok ? "PASS" : "FAIL"}: 15 miles saved as the form's 10, and he is told so. Model calls: ${calls}. Cost: $${usd.toFixed(4)} (dev key).`);
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  console.log(`Model calls: ${calls}. Cost: $${usd.toFixed(4)} (dev key).`);
  process.exit(1);
});
