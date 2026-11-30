/**
 * CANCELLING A MATCH FROM THE ADMIN GROUP, AND PUTTING IT BACK ON
 * (2026-10-22, FNF HQ: "Cancel the session" got "I can't do that from this
 * group"), against a real Postgres and the real routes. The shared router
 * and the admin extractor are STUBBED (admin_ops, then cancel_match or
 * restore_match); everything after is the shipped code: who may, which
 * match, the status, the players' group announcement and HQ's reply. Also
 * the help noise: "I can't do that from this group" is said once, short.
 *
 * Alex is the OWNER; Pat is a player. The fixture's upcoming match is the
 * next one still to come; the others are in the past.
 */
import { test, expect, resetDb } from "../fixtures";
import { MATCH, ORG_ID, PHONE, U } from "../helpers/constants";
import { E2E } from "../helpers/env";
import { engineOn, clearPipelineStubs } from "../helpers/stub";
import type { TestDb } from "../helpers/test-db";
import type { APIRequestContext } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const KEY = { "x-api-key": E2E.WHATSAPP_API_KEY };
const HQ = "120363777000000061@g.us";
const ADMIN = PHONE.admin.replace(/^\+/, "");
const PLAYER = PHONE.player.replace(/^\+/, "");

const CANCEL = "@Match Time cancel the session";
const CANCEL_TR = "@Match Time maçı iptal et";
const BACK_ON = "@Match Time it's back on, uncancel it";
const UNTAGGED = "storm, no game Friday";
const KIT = "@Match Time change the kit colour";

const admin = (action: string) => ({
  route: "admin_ops",
  facts: { action, payerRef: "", count: 0, coveredRefs: [], undo: false, matchDay: "", phrase: "", note: "", lookbackMatches: 0, playersFrom: "", clubRef: "" },
});

let seq = 0;
// Tagged by default: HQ answers only the Pi's real mention flag (2026-10-31).
async function say(request: APIRequestContext, text: string, senderPhone = ADMIN, tagged = true) {
  const res = await request.post("/api/whatsapp/admin-group", {
    headers: KEY,
    data: { channel: "admin-group", botMentioned: tagged, groupId: HQ, messageId: `e2e-cancel-${++seq}`, text, senderPhone, timestamp: String(Math.floor(Date.now() / 1000)) },
  });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

const status = async (db: TestDb) => (await db.one<{ status: string }>(`SELECT status FROM "Match" WHERE id = $1`, [MATCH.upcoming]))!.status;
const groupPosts = (db: TestDb) => db.all<{ text: string }>(`SELECT text FROM "BotJob" WHERE kind = 'group' AND "orgId" = $1 ORDER BY "createdAt"`, [ORG_ID]);

test.beforeEach(async ({ db }) => {
  resetDb();
  await db.run(`UPDATE "Organisation" SET "adminGroupId" = $2, "adminChannelMode" = 'admin-group' WHERE id = $1`, [ORG_ID, HQ]);
  // Exactly one match still to come: the upcoming one, in three days.
  await db.run(`UPDATE "Match" SET date = now() + interval '3 days', status = 'UPCOMING' WHERE id = $1`, [MATCH.upcoming]);
  await db.run(`DELETE FROM "BotJob"`);
  engineOn({
    [CANCEL]: admin("cancel_match"),
    [CANCEL_TR]: admin("cancel_match"),
    [BACK_ON]: admin("restore_match"),
    [KIT]: admin("other"),
    [UNTAGGED]: admin("cancel_match"),
  });
});

test.afterAll(() => {
  clearPipelineStubs();
  resetDb();
});

test("an organiser tags MatchTime to cancel: the next match is cancelled, the players' group told, HQ answered", async ({ request, db }) => {
  const out = await say(request, CANCEL);
  expect(out).toMatchObject({ handled: true, outcome: "hq-match-cancelled", react: "✅" });
  expect(out.replyText).toMatch(/^Done: .+, \w{3} \d{1,2} \w{3} at \d{2}:\d{2} is cancelled\. I've told the players' group\.$/);
  expect(await status(db)).toBe("CANCELLED");
  expect((await groupPosts(db)).map((p) => p.text)).toEqual([expect.stringMatching(/^❌ \*Match cancelled\*/)]);

  // Undo: back on, and the players' group told.
  const back = await say(request, BACK_ON);
  expect(back).toMatchObject({ outcome: "hq-match-restored", react: "✅" });
  expect(back.replyText).toMatch(/is back on\. I've told the players' group\.$/);
  expect(await status(db)).toBe("UPCOMING");
  expect((await groupPosts(db)).map((p) => p.text)[1]).toMatch(/^✅ \*Match back on\*/);
});

test("untagged, from an organiser (only a tag acts): nothing cancelled, nothing posted, nothing said", async ({ request, db }) => {
  const out = await say(request, UNTAGGED, ADMIN, false);
  expect(out.replyText ?? null).toBeNull();
  expect(await status(db)).toBe("UPCOMING");
  expect(await groupPosts(db)).toHaveLength(0);
});

test("Turkish club: cancelled and answered in Turkish", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET language = 'tr' WHERE id = $1`, [ORG_ID]);
  const out = await say(request, CANCEL_TR);
  expect(out.replyText).toMatch(/iptal edildi\. Oyuncu grubuna haber verdim\.$/);
  expect(await status(db)).toBe("CANCELLED");
});

test("a player in HQ: nothing cancelled, the line naming who can", async ({ request, db }) => {
  const out = await say(request, CANCEL, PLAYER);
  expect(out).toMatchObject({ handled: true, outcome: "hq-only-organisers", react: null });
  expect(await status(db)).toBe("UPCOMING");
  expect(await groupPosts(db)).toHaveLength(0);
});

test("a monthly club: cancelled from HQ the same way, then put back on", async ({ request, db }) => {
  await db.run(`UPDATE "Organisation" SET "squadMode" = 'monthly' WHERE id = $1`, [ORG_ID]);
  const out = await say(request, CANCEL);
  expect(out).toMatchObject({ outcome: "hq-match-cancelled" });
  expect(out.replyText).toMatch(/^Done: .+ is cancelled\. I've told the players' group\.$/);
  expect(await status(db)).toBe("CANCELLED");
  const back = await say(request, BACK_ON);
  expect(back).toMatchObject({ outcome: "hq-match-restored" });
  expect(await status(db)).toBe("UPCOMING");
});

test("'I can't do that from this group': short, and not said twice in a row", async ({ request }) => {
  const first = await say(request, KIT);
  expect(first).toMatchObject({ outcome: "hq-not-here", replyText: "I can't do that from this group." });
  const second = await say(request, KIT);
  expect(second).toMatchObject({ outcome: "hq-not-here", replyText: null });
});

// Incident of 30 Nov 2026 (Monday night vets): a partner club's guest
// holding a place was never told the game was off; the group post was the
// only notice and he is not in that group.
test("guests holding a place are DMed by the route that booked them; members are not; nobody twice", async ({ request, db }) => {
  const HOME = "e2e-org-home";
  await db.run(
    `INSERT INTO "Organisation" (id, name, slug, "inviteCode", language, "createdAt", "updatedAt") VALUES ($1, 'Home FC', 'e2e-home-fc', 'e2e-invite-home', 'tr', now(), now())`,
    [HOME],
  );
  // Tom: a partner guest from Home FC (confirmed). Ben: an organiser's pool
  // guest (bench). Pat: an ordinary member (the group post is his notice).
  await db.run(`UPDATE "Membership" SET "guestVia" = 'partner', "guestFromOrgId" = $3, "guestMatchId" = $2 WHERE "orgId" = $1 AND "userId" = $4`, [ORG_ID, MATCH.upcoming, HOME, U.third]);
  await db.run(`UPDATE "Membership" SET "guestVia" = 'pool', "guestMatchId" = $2 WHERE "orgId" = $1 AND "userId" = $3`, [ORG_ID, MATCH.upcoming, U.bench]);
  await db.run(
    `INSERT INTO "GuestPlace" (id, "orgId", "matchId", "userId", source, "fromOrgId", "updatedAt") VALUES ('e2e-gp-tom', $1, $2, $3, 'partner', $4, now())`,
    [ORG_ID, MATCH.upcoming, U.third, HOME],
  );
  await db.run(`INSERT INTO "GuestPlace" (id, "orgId", "matchId", "userId", source, "updatedAt") VALUES ('e2e-gp-ben', $1, $2, $3, 'pool', now())`, [ORG_ID, MATCH.upcoming, U.bench]);
  await db.run(`DELETE FROM "PlatformJob"`);

  const out = await say(request, CANCEL);
  expect(out).toMatchObject({ outcome: "hq-match-cancelled" });
  expect(await status(db)).toBe("CANCELLED");

  const dms = await db.all<{ orgId: string; phone: string; text: string }>(`SELECT "orgId", phone, text FROM "BotJob" WHERE kind = 'dm' ORDER BY "createdAt"`);
  expect(dms).toEqual([{ orgId: HOME, phone: PHONE.third.replace(/^\+/, ""), text: expect.stringMatching(/^❌ Üzgünüz, \*.+\* kulübünün .+ maçı iptal edildi/) }]);
  const platform = await db.all<{ phone: string; purpose: string; text: string }>(`SELECT phone, purpose, text FROM "PlatformJob" ORDER BY "createdAt"`);
  expect(platform).toEqual([{ phone: PHONE.bench.replace(/^\+/, ""), purpose: "pool-removed", text: expect.stringMatching(/^❌ Sorry, \*.+\*'s game on .+ has been cancelled/) }]);

  // Saying it again changes nothing and tells nobody again.
  await say(request, CANCEL);
  expect(await db.count(`SELECT count(*) FROM "BotJob" WHERE kind = 'dm'`)).toBe(1);
  expect(await db.count(`SELECT count(*) FROM "PlatformJob"`)).toBe(1);

  // Back on: each guest told it was off hears it is back on, by the same
  // route; both still hold their rows, so both keep their place.
  const back = await say(request, BACK_ON);
  expect(back).toMatchObject({ outcome: "hq-match-restored" });
  const dms2 = await db.all<{ orgId: string; text: string }>(`SELECT "orgId", text FROM "BotJob" WHERE kind = 'dm' ORDER BY "createdAt"`);
  expect(dms2).toHaveLength(2);
  expect(dms2[1]).toEqual({ orgId: HOME, text: expect.stringMatching(/^✅ Güzel haber, .+ yeniden yapılıyor ve yerin hâlâ duruyor\.$/) });
  const platform2 = await db.all<{ purpose: string; text: string }>(`SELECT purpose, text FROM "PlatformJob" ORDER BY "createdAt"`);
  expect(platform2).toHaveLength(2);
  expect(platform2[1]).toEqual({ purpose: "pool-removed", text: expect.stringMatching(/is back on, and you still have your place\.$/) });
});
