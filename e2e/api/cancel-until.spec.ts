/**
 * NO GAMES UNTIL A DECLARED DATE (2026-12-05; Monday night vets: "cancel all
 * games until 11 January"; Kemal: "available for all groups"), against a
 * real Postgres (with the new `Activity.pausedUntil` column migrated) and
 * the real routes: the organisers' group, and the players' group of a club
 * with none, for a weekly and a monthly club, in English and Turkish.
 *
 * The router and the admin extractor are STUBBED (admin_ops, then
 * cancel_match or restore_match with everyGame); everything after is the
 * shipped code: who may, the single cancel's own core for each game, the
 * pause on the activity, the ONE players' group post, and the reply.
 *
 * Alex is the OWNER; Pat is a player.
 */
import { test, expect, postAnalyze, resetDb } from "../fixtures";
import { ACTIVITY_ID, MATCH, NAME, ORG_ID, PHONE, U } from "../helpers/constants";
import { E2E } from "../helpers/env";
import { engineOn, clearPipelineStubs } from "../helpers/stub";
import type { TestDb } from "../helpers/test-db";
import type { APIRequestContext } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const KEY = { "x-api-key": E2E.WHATSAPP_API_KEY };
const HQ = "120363777000000063@g.us";
const ADMIN = PHONE.admin.replace(/^\+/, "");

/** The London day `days` from now, "YYYY-MM-DD". */
const londonDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86_400_000));
const UNTIL = londonDay(10);

const CANCEL = "@Match Time cancel all games until the 10 days are up";
const CANCEL_TR = "@Match Time 10 gün boyunca tüm maçları iptal et";
const NO_DATE = "@Match Time no games until January or February";
const BACK = "@Match Time the break is over, games are back on";
const BACK_ONE = "@Match Time the match is back on";

const facts = (action: string, extra: Record<string, unknown>) => ({
  route: "admin_ops",
  facts: { action, payerRef: "", count: 0, coveredRefs: [], undo: false, matchDay: "", phrase: "", note: "", lookbackMatches: 0, playersFrom: "", clubRef: "", ...extra },
});

let seq = 0;
async function hq(request: APIRequestContext, text: string) {
  const res = await request.post("/api/whatsapp/admin-group", {
    headers: KEY,
    data: { channel: "admin-group", botMentioned: true, groupId: HQ, messageId: `e2e-until-${++seq}`, text, senderPhone: ADMIN, timestamp: String(Math.floor(Date.now() / 1000)) },
  });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}
async function players(request: APIRequestContext, body: string, who: "admin" | "player" = "admin") {
  const waMessageId = `e2e-until-pg-${Date.now()}-${++seq}`;
  const res = await postAnalyze(request, [{ waMessageId, body, authorPhone: PHONE[who], authorName: NAME[who], botMentioned: true }]);
  const mine = res.results.filter((r: { waMessageId: string }) => r.waMessageId === waMessageId);
  expect(mine, JSON.stringify(res.results)).toHaveLength(1);
  return mine[0] as { reply: string | null; react: string | null; intent: string };
}

const status = async (db: TestDb) => (await db.one<{ status: string }>(`SELECT status FROM "Match" WHERE id = $1`, [MATCH.upcoming]))!.status;
const pausedUntil = async (db: TestDb) =>
  (await db.one<{ p: string | null }>(`SELECT to_char("pausedUntil", 'YYYY-MM-DD') AS p FROM "Activity" WHERE id = $1`, [ACTIVITY_ID]))!.p;
const groupPosts = async (db: TestDb) =>
  (await db.all<{ text: string }>(`SELECT text FROM "BotJob" WHERE kind = 'group' AND "orgId" = $1 ORDER BY "createdAt"`, [ORG_ID])).map((p) => p.text);

test.beforeEach(async ({ db }) => {
  resetDb();
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = $2, "adminChannelMode" = 'admin-group' WHERE id = $1`, [ORG_ID, HQ]);
  await db.run(`UPDATE "Match" SET date = now() + interval '3 days', status = 'UPCOMING' WHERE id = $1`, [MATCH.upcoming]);
  await db.run(`UPDATE "Activity" SET "pausedUntil" = NULL WHERE id = $1`, [ACTIVITY_ID]);
  await db.run(`DELETE FROM "BotJob"`);
  engineOn({
    [CANCEL]: facts("cancel_match", { everyGame: true, untilDate: UNTIL }),
    [CANCEL_TR]: facts("cancel_match", { everyGame: true, untilDate: UNTIL }),
    [NO_DATE]: facts("cancel_match", { everyGame: true, untilDate: "" }),
    [BACK]: facts("restore_match", { everyGame: true, backFrom: "" }),
    [BACK_ONE]: facts("restore_match", {}),
    ["@Match Time actually, no games only until tomorrow"]: facts("cancel_match", { everyGame: true, untilDate: londonDay(1) }),
  });
});

test.afterAll(() => {
  clearPipelineStubs();
  resetDb();
});

test("a weekly club's HQ: every game to the date cancelled, the pause set, ONE players' group post; then the break lifted", async ({ request, db }) => {
  const out = await hq(request, CANCEL);
  expect(out).toMatchObject({ handled: true, outcome: "hq-cancel-until-done", react: "✅" });
  expect(out.replyText).toMatch(/^✅ Done: no \*.+\* games until /);
  expect(await status(db)).toBe("CANCELLED");
  expect(await pausedUntil(db)).toBe(UNTIL);
  expect(await groupPosts(db)).toEqual([expect.stringMatching(/^❌ \*No .+ games until /)]);

  const back = await hq(request, BACK);
  expect(back).toMatchObject({ handled: true, outcome: "hq-cancel-until-lifted", react: "✅" });
  expect(await status(db)).toBe("UPCOMING");
  expect(await pausedUntil(db)).toBeNull();
  const posts = await groupPosts(db);
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatch(/^✅ \*Games are back\*/);
});

test("no clear date: MatchTime asks, nothing cancelled, nothing posted", async ({ request, db }) => {
  const out = await hq(request, NO_DATE);
  expect(out.outcome).toBe("hq-cancel-none");
  expect(out.replyText).toMatch(/date|day/i);
  expect(await status(db)).toBe("UPCOMING");
  expect(await pausedUntil(db)).toBeNull();
  expect(await groupPosts(db)).toHaveLength(0);
});

test("Turkish: the reply and the post in the club's language", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET language = 'tr' WHERE id = $1`, [ORG_ID]);
  const out = await hq(request, CANCEL_TR);
  expect(out.replyText).toMatch(/^✅ Tamam: .+ tarihine kadar \*.+\* maçı yok\./);
  expect(await status(db)).toBe("CANCELLED");
  expect(await groupPosts(db)).toEqual([expect.stringMatching(/^❌ \*.+ tarihine kadar .+ maçı yok\*/)]);
});

test("a club with no admin group: the owner does it in the players' group, the post is the one announcement", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = NULL WHERE id = $1`, [ORG_ID]);
  const out = await players(request, CANCEL);
  expect(out).toMatchObject({ reply: null, react: "✅", intent: "match_cancel_until_done" });
  expect(await status(db)).toBe("CANCELLED");
  expect(await pausedUntil(db)).toBe(UNTIL);
  expect(await groupPosts(db)).toEqual([expect.stringMatching(/^❌ \*No .+ games until /)]);
});

test("a monthly club: the same, through the single cancel's own core", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = NULL, "squadMode" = 'monthly' WHERE id = $1`, [ORG_ID]);
  const out = await players(request, CANCEL);
  expect(out).toMatchObject({ react: "✅", intent: "match_cancel_until_done" });
  expect(await status(db)).toBe("CANCELLED");
  expect(await pausedUntil(db)).toBe(UNTIL);
});

test("a player: refused as for a single cancel, nothing changed", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = NULL WHERE id = $1`, [ORG_ID]);
  const out = await players(request, CANCEL, "player");
  expect(out.reply).toMatch(/^Only .+ can cancel the game\.$/);
  expect(out.react).toBeNull();
  expect(await status(db)).toBe("UPCOMING");
  expect(await pausedUntil(db)).toBeNull();
  expect(await groupPosts(db)).toHaveLength(0);
});

// Review of the range (2026-12-05), items 1 and 3, on the real database.
const MONTH = "e2e-until-month";
const CANCEL_SHORT = "@Match Time actually, no games only until tomorrow";

async function monthlyWithPausedGame(db: TestDb) {
  // As the month's opener leaves a paused kickoff: CANCELLED, marked as the
  // range's own and as left out of the month's games (2 games counted).
  await db.run(`UPDATE "Organisation" SET "squadMode" = 'monthly' WHERE id = $1`, [ORG_ID]);
  await db.run(`UPDATE "Match" SET status = 'CANCELLED' WHERE id = $1`, [MATCH.upcoming]);
  await db.run(`UPDATE "Activity" SET "pausedUntil" = $2::date WHERE id = $1`, [ACTIVITY_ID, UNTIL]);
  await db.run(`DELETE FROM "SentNotification" WHERE key LIKE 'cancel-until%'`);
  await db.run(`INSERT INTO "SentNotification" (id, key, kind, "matchId") VALUES ('e2e-until-k1', $1, 'cancel-until', $2), ('e2e-until-k2', $3, 'cancel-until-uncounted', $2)`, [
    `cancel-until:${MATCH.upcoming}`,
    MATCH.upcoming,
    `cancel-until-uncounted:${MATCH.upcoming}`,
  ]);
  await db.run(`DELETE FROM "SquadMonthMember" WHERE "monthId" = $1`, [MONTH]);
  await db.run(`DELETE FROM "SquadMonth" WHERE id = $1`, [MONTH]);
  await db.run(
    `INSERT INTO "SquadMonth" (id, "orgId", "activityId", "monthStart", status, "gamesScheduled", "createdAt", "updatedAt")
     SELECT $1, $2, $3, date_trunc('month', (m.date AT TIME ZONE 'Europe/London'))::date, 'open', 2, now(), now() FROM "Match" m WHERE m.id = $4`,
    [MONTH, ORG_ID, ACTIVITY_ID, MATCH.upcoming],
  );
  await db.run(
    `INSERT INTO "SquadMonthMember" (id, "monthId", "userId", kind, slot, "gamesCovered", source, "joinedAt", "updatedAt")
     VALUES ('e2e-until-mm1', $1, $2, 'regular', 1, 2, 'seed', now() - interval '2 days', now()),
            ('e2e-until-mm2', $1, $3, 'regular', 2, 1, 'seed', now() - interval '2 days', now())`,
    [MONTH, U.player, U.third],
  );
}
const monthState = async (db: TestDb) => ({
  games: (await db.one<{ g: number }>(`SELECT "gamesScheduled" AS g FROM "SquadMonth" WHERE id = $1`, [MONTH]))!.g,
  covered: (await db.all<{ userId: string; c: number }>(`SELECT "userId", "gamesCovered" AS c FROM "SquadMonthMember" WHERE "monthId" = $1 ORDER BY slot`, [MONTH])).map((r) => [r.userId, r.c]),
  marks: (await db.all<{ key: string }>(`SELECT key FROM "SentNotification" WHERE key LIKE 'cancel-until%'`)).length,
});

test("a monthly list's paused game: the break lifted puts it back and counts it in, the whole-month regular covers it", async ({ request, db }) => {
  await monthlyWithPausedGame(db);
  const back = await hq(request, BACK);
  expect(back).toMatchObject({ handled: true, outcome: "hq-cancel-until-lifted", react: "✅" });
  expect(await status(db)).toBe("UPCOMING");
  expect(await monthState(db)).toEqual({ games: 3, covered: [[U.player, 3], [U.third, 1]], marks: 0 });
});

test("put back by hand (a single restore): counted in the same way, and its marks go", async ({ request, db }) => {
  await monthlyWithPausedGame(db);
  await db.run(`UPDATE "Activity" SET "pausedUntil" = NULL WHERE id = $1`, [ACTIVITY_ID]);
  const back = await hq(request, BACK_ONE);
  expect(back.react).toBe("✅");
  expect(await status(db)).toBe("UPCOMING");
  expect(await monthState(db)).toEqual({ games: 3, covered: [[U.player, 3], [U.third, 1]], marks: 0 });
});

test("the break shortened to before the game: it comes back, and the post says so", async ({ request, db }) => {
  const out = await hq(request, CANCEL);
  expect(await status(db)).toBe("CANCELLED");
  const short = await hq(request, CANCEL_SHORT);
  expect(short).toMatchObject({ handled: true, outcome: "hq-cancel-until-done", react: "✅" });
  expect(short.replyText).toMatch(/Back on: /);
  expect(await status(db)).toBe("UPCOMING");
  expect(await pausedUntil(db)).toBe(londonDay(1));
  const posts = await groupPosts(db);
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatch(/\nBack on:\n• /);
  expect(out.outcome).toBe("hq-cancel-until-done");
});
