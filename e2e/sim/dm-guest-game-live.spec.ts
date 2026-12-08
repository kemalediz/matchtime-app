/**
 * A PARTNER GUEST ASKS ABOUT TONIGHT'S GAME BY DM, LIVE-LLM, END TO END
 * (incident 8 Dec 2026, 09:20 UTC).
 *
 * The incident's shape, with made-up people: S1 plays for his own club
 * (Monday Lenders, which has no game coming), and has a live PARTNER guest
 * place, CONFIRMED, on the seeded club's game tonight at 21:30. He DMs "Is
 * tonight's game happening?". The question is answered for his own club
 * (`dm-qa.ts` `pickQaOrgAndQuote`), and its context now carries THE ASKER'S
 * GAMES (`asker-games.ts`): the reply must say yes, name the club, 21:30
 * and the venue. The REAL /api/whatsapp/dm-reply route and the REAL model;
 * no stub. Once (Kemal's cheap test plan). Opt-in: MT_SIM_LIVE_LLM=1, on
 * the developer key.
 *
 *   MT_SIM_LIVE_LLM=1 npx tsx e2e/run.ts sim/dm-guest-game-live.spec.ts
 */
import { test, expect, resetDb } from "../fixtures";
import { MATCH, ORG_ID, londonAt } from "../helpers/constants";
import { E2E } from "../helpers/env";

const LIVE = process.env.MT_SIM_LIVE_LLM === "1";
const HOME = "e2e-gg-home";
const S1 = "e2e-gg-s1";
const S1_PHONE = "447700900791";

(LIVE ? test.describe : test.describe.skip)("a partner guest's DM question about tonight's game LIVE (real Anthropic model)", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ db }) => {
    resetDb();
    // Tonight 21:30 London, so "tonight's game" is this one.
    await db.run(`UPDATE "Match" SET date = $2, "attendanceDeadline" = $3 WHERE id = $1`, [
      MATCH.upcoming,
      londonAt(0, 21, 30),
      new Date(londonAt(0, 21, 30).getTime() - 5 * 3600_000),
    ]);
    await db.run(
      `INSERT INTO "Organisation" (id,name,slug,"inviteCode","approvalStatus","whatsappBotEnabled","whatsappGroupId","createdAt","updatedAt")
       VALUES ($1,'Monday Lenders',$1,$2,'approved',true,$3,now(),now())`,
      [HOME, `${HOME}-invite`, `${HOME}@g.us`],
    );
    await db.run(`INSERT INTO "User" (id,name,email,"phoneNumber","isActive","updatedAt") VALUES ($1,'Sid One',$2,$3,true,now())`, [
      S1,
      `wa-sync+${S1}@matchtime.local`,
      `+${S1_PHONE}`,
    ]);
    await db.run(`INSERT INTO "Membership" (id,"userId","orgId",role,"createdAt") VALUES ('e2e-gg-mem-home',$1,$2,'PLAYER',now())`, [S1, HOME]);
    await db.run(
      `INSERT INTO "Membership" (id,"userId","orgId",role,"guestFromOrgId","guestMatchId","guestVia","createdAt")
       VALUES ('e2e-gg-mem-guest',$1,$2,'PLAYER',$3,$4,'partner',now())`,
      [S1, ORG_ID, HOME, MATCH.upcoming],
    );
    await db.run(`INSERT INTO "Attendance" (id,"matchId","userId",status,position,"updatedAt") VALUES ('e2e-gg-att',$1,$2,'CONFIRMED',50,now())`, [
      MATCH.upcoming,
      S1,
    ]);
    await db.run(`INSERT INTO "GuestPlace" (id,"orgId","matchId","userId",source,"fromOrgId","createdAt","updatedAt") VALUES ('e2e-gg-place',$1,$2,$3,'partner',$4,now(),now())`, [
      ORG_ID,
      MATCH.upcoming,
      S1,
      HOME,
    ]);
  });

  test.afterAll(() => resetDb());

  test("'Is tonight's game happening?': yes, the club he is a guest of, 21:30, the venue, his place", async ({ request, db }) => {
    const res = await request.post("/api/whatsapp/dm-reply", {
      headers: { "x-api-key": E2E.WHATSAPP_API_KEY },
      data: { phone: `+${S1_PHONE}`, body: "Is tonight's game happening?", waMessageId: `live-gg-${Date.now()}`, authorName: "Sid One" },
    });
    expect(res.status(), await res.text()).toBe(200);
    const json = await res.json();
    const venue = (await db.one<{ venue: string }>(`SELECT a.venue FROM "Match" m JOIN "Activity" a ON a.id = m."activityId" WHERE m.id = $1`, [MATCH.upcoming]))?.venue ?? "";
    const dms = (await db.all<{ text: string; orgId: string }>(`SELECT text, "orgId" FROM "BotJob" WHERE kind = 'dm' AND phone = $1 ORDER BY "createdAt"`, [S1_PHONE])) ?? [];
    console.log(`[live-gg] handled=${JSON.stringify(json)} venue=${venue}\n[live-gg] reply (${dms.at(-1)?.orgId}): ${dms.at(-1)?.text}`);
    expect(json.handled).toBe("dm-qa");
    expect(dms).toHaveLength(1);
    const reply = dms[0].text;
    expect(reply).toContain("E2E Test FC");
    expect(reply).toContain("21:30");
    if (venue.trim()) expect(reply).toContain(venue.trim());
    // His own club has no game, and the reply may say so; it must not say HE has none.
    expect(reply).not.toMatch(/(you have|there is) no (upcoming )?(match|game)/i);
    expect(reply).toMatch(/in the squad|confirmed/i);
  });
});
