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
 * An older Pi that sends no header gets the post at once, as before.
 * No model call.
 */
import { test, expect, resetDb } from "../fixtures";
import { ORG_ID, londonAt } from "../helpers/constants";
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
