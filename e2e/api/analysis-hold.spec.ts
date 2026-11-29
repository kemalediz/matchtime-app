/**
 * /api/whatsapp/due-posts holds group posts while the Pi still has the
 * group's messages unanalysed (Sutton FC, 29 Nov 2026,
 * src/lib/analysis-hold.ts).
 *
 * Recai's "In" at 16:54 was still in the Pi's 10-minute buffer when the
 * 17:00 post was composed, so the post listed 12 and asked for 2 more. The
 * Pi now sends `x-mt-analysis-pending: <n>` on every poll. What this proves
 * is the wiring the unit tests cannot: a held post is NOT claimed (no
 * SentNotification row, its key stays free), the response says
 * `analysisFirst`, and the poll after the flush hands the same post out.
 * An older Pi that sends no header gets the post at once, as before. A post
 * the outbound guards stop asks for no flush (review of #643, M2).
 * No model call.
 */
import { test, expect, resetDb } from "../fixtures";
import { ORG_ID, londonAt } from "../helpers/constants";
import { hashOutboundText, outboundTextOf, OUTBOUND_TEXT_LOG_KIND, type Claimable } from "@/lib/dispatch-claim";
import { E2E } from "../helpers/env";
import type { APIRequestContext } from "@playwright/test";

test.describe.configure({ mode: "serial" });

interface PollBody {
  instructions?: Array<{ kind: string; key: string; text?: string }>;
  analysisFirst?: boolean;
}

async function poll(request: APIRequestContext, now: Date, pending?: number): Promise<PollBody> {
  const res = await request.get(`/api/whatsapp/due-posts?groupId=${encodeURIComponent(E2E.GROUP_ID)}`, {
    headers: {
      "x-api-key": E2E.WHATSAPP_API_KEY,
      "x-test-now": now.toISOString(),
      ...(pending !== undefined ? { "x-mt-analysis-pending": String(pending) } : {}),
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as PollBody;
}

const JOB_ID = "e2e-analysis-hold-1";
const KEY = `botjob-${JOB_ID}`;

test.beforeEach(async ({ db }) => {
  resetDb();
  await db.run(
    `INSERT INTO "BotJob" (id, "orgId", kind, text, "createdAt") VALUES ($1, $2, 'group', $3, now())`,
    [JOB_ID, ORG_ID, "squad update"],
  );
});

test("messages waiting: the group post is held, not claimed, and the Pi is told to flush first", async ({ request, db }) => {
  const now = londonAt(0, 17, 0);
  const held = await poll(request, now, 1);
  expect(held.analysisFirst).toBe(true);
  expect((held.instructions ?? []).filter((i) => i.key === KEY)).toEqual([]);
  const rows = await db.all<{ key: string }>(`SELECT key FROM "SentNotification" WHERE key = $1`, [KEY]);
  expect(rows, "a held post leaves its key free").toEqual([]);

  // After the flush: nothing waiting, the same post goes out.
  const after = await poll(request, now, 0);
  expect(after.analysisFirst).toBeUndefined();
  expect((after.instructions ?? []).map((i) => i.key)).toContain(KEY);
});

test("an older Pi (no header) gets the post at once, as before", async ({ request }) => {
  const body = await poll(request, londonAt(0, 17, 0));
  expect(body.analysisFirst).toBeUndefined();
  expect((body.instructions ?? []).map((i) => i.key)).toContain(KEY);
});

test("a post the repetition guard blocks asks for no flush (review of #643, M2)", async ({ request, db }) => {
  const now = londonAt(0, 17, 0);
  const res = await request.get(`/api/whatsapp/due-posts?groupId=${encodeURIComponent(E2E.GROUP_ID)}`, {
    // Previewed as the held poll composes it (no composer on a held poll).
    headers: {
      "x-api-key": E2E.WHATSAPP_API_KEY,
      "x-test-now": now.toISOString(),
      "x-no-claim": "1",
      "x-mt-analysis-pending": "2",
    },
  });
  // Every players' group post this poll would send (the BotJob, and the
  // fixture world's own 17:00 post) has already gone out three times.
  const planned = ((await res.json()).instructions as Claimable[]).filter(
    (i) => ["group-message", "group-poll", "bench-prompt"].includes(i.kind),
  );
  expect(planned.map((i) => i.key)).toContain(KEY);
  for (const [n, p] of planned.entries()) {
    const words = outboundTextOf(p);
    expect(words, p.key).toBeTruthy();
    const hash = hashOutboundText(words!);
    for (let i = 0; i < 3; i++) {
      await db.run(`INSERT INTO "SentNotification" (id, key, kind, "createdAt") VALUES ($1, $2, $3, $4)`, [
        `hold-rep-${n}-${i}`,
        `txtlog:${ORG_ID}:${hash}:seeded-${n}-${i}`,
        OUTBOUND_TEXT_LOG_KIND,
        new Date(now.getTime() - 60_000).toISOString(),
      ]);
    }
  }
  const body = await poll(request, now, 2);
  expect(body.analysisFirst, "the guard stops it anyway, so no flush is asked for").toBeUndefined();
  expect((body.instructions ?? []).map((i) => i.key)).not.toContain(KEY);
});
