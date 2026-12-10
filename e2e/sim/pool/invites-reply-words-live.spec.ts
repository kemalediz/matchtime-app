/**
 * POOL SCENARIOS, LIVE: the group invite question answered in words, with
 * the REAL model on the real DM route (Kemal, 8 Dec 2026: "typed yes
 * should be allowed"). PAID: one reader call per reply (Haiku 5.5, well
 * under $0.001 each) plus whatever the route asks after a reply it does not
 * take, on ANTHROPIC_API_KEY_DEV only.
 *
 *   MT_SIM_LIVE_LLM=1 npx tsx e2e/run.ts sim/pool/invites-reply-words-live.spec.ts
 *
 * The question is seeded as the morning-after sweep leaves it (one open
 * `guest-after-game` invitation and its delivered `club-invite-ask` DM), so
 * the scenario does not wait for the 10:00 window. The flow's switch is
 * this request's (`x-mt-test-guest-invite`, MT_TEST_MODE only).
 *
 *   the guest      "yes please, sounds good" is HIS yes only: the organisers
 *                  are asked, no link goes; "yok sağ ol, bana göre değil"
 *                  (TR) closes it for good; "not now, maybe after
 *                  Christmas" closes it as a later (asked again after his
 *                  next game, Kemal 8 Dec 2026);
 *                  "I'm out for Thursday" is left alone, the question open
 *   the organiser  of a club with no admin group, asked by DM: "yes go
 *                  ahead" is the club's yes, and the link goes to him
 *   the pool       (10 Dec 2026, Liam): a plain "Yes" to the pool's own
 *                  after-game reminder is his Join, the guest flow off
 */
import { scenario, scenarios, liveOnly, expect } from "./fixtures";
import { openClub } from "./offers-world";
import { PASTED, invitationsOf, pasteLink, playedGuest, type PlayedGuest } from "./invites-world";
import type { PoolClub, PoolWorld } from "./world";
import { nextMsgId } from "../group";
import { guestGroupInviteCopy } from "../../../src/lib/i18n/guest-group-invite";
import { inviteCopy } from "../../../src/lib/i18n/pool-invite";

const ON = { "x-mt-test-guest-invite": "1" };
const digits = (phone: string) => phone.replace(/\D/g, "");

/** The morning-after question, as the sweep leaves it: open, its DM delivered a minute ago. */
async function asked(pool: PoolWorld, club: PoolClub, guest: PlayedGuest, lang: "en" | "tr" = "en", playerYes = false): Promise<string> {
  const id = `sim-inv-${nextMsgId()}`;
  await pool.db.run(
    `INSERT INTO "ClubInvitation" (id, "orgId", "userId", "matchId", origin, "playerYesAt", "updatedAt") VALUES ($1, $2, $3, $4, 'guest-after-game', $5, now())`,
    [id, club.group.orgId, guest.userId, guest.matchId, playerYes ? new Date(Date.now() - 30 * 60_000) : null],
  );
  // Anything seeded for his number before goes back in time: the question is MatchTime's newest DM to him.
  await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(guest.phone)]);
  await pool.db.run(`UPDATE "BotJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(guest.phone)]);
  const text = guestGroupInviteCopy(lang).ask_dm({ club: club.name, day: "Tuesday 8 December", link: "https://matchtime.ai/r/SIGNED" });
  await pool.db.run(
    `INSERT INTO "PlatformJob" (id, kind, phone, text, purpose, "refId", status, "sentAt", "waMessageId", "updatedAt") VALUES ($1, 'dm', $2, $3, 'club-invite-ask', $4, 'sent', now() - interval '1 minute', $5, now())`,
    [`sim-pj-${nextMsgId()}`, digits(guest.phone), text, id, `wamid-ask-${id}`],
  );
  await pool.collect();
  return id;
}

scenarios("the group invite question answered in words (live model)", () => {
  scenario("guest, EN: 'yes please, sounds good' is his yes only: the organisers are asked, no link goes", async ({ pool }) => {
    liveOnly();
    const fnf = await openClub(pool, "fnf", { name: "FNF", hq: true });
    await pasteLink(pool, fnf);
    const sam = await playedGuest(pool, fnf, "sam", { name: "Sam Kerr" });
    await asked(pool, fnf, sam);
    const ex = await sam.dm("yes please, sounds good", { headers: ON });
    expect(ex.json).toMatchObject({ handled: "guest-invite-yes", outcome: "waiting-club" });
    expect(await invitationsOf(pool, fnf, sam)).toMatchObject([{ status: "open", playerYesAt: expect.any(Date), clubYesAt: null, linkSentAt: null }]);
    // No link: the organisers have not said yes.
    expect(pool.sent.filter((m) => m.text.includes(PASTED))).toEqual([]);
    const reply = ex.sent.find((m) => m.to === "sam" && m.purpose === "club-invite-reply");
    expect(reply?.text).toBe("👍 Great, I've asked *FNF*'s organisers. If they'd like you in the group, I'll let you know here.");
    // The organisers' question went to HQ (a YES there, or the card, is theirs).
    const hq = await pool.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM "BotJob" WHERE "orgId" = $1 AND kind = 'admin-group' AND "aboutKey" LIKE 'hq-ask:join-request:%'`, [fnf.group.orgId]);
    expect(hq?.n).toBe(1);
  });

  scenario("guest, TR: 'yok sağ ol, bana göre değil' closes it for good, one kind line", async ({ pool }) => {
    liveOnly();
    const gs = await openClub(pool, "gs", { name: "Galata FC", hq: true });
    const can = await playedGuest(pool, gs, "can", { name: "Can Demir", lang: "tr" });
    await asked(pool, gs, can, "tr");
    const ex = await can.dm("yok sağ ol, bana göre değil", { headers: ON });
    expect(ex.json).toMatchObject({ handled: "guest-invite-no", outcome: "declined" });
    expect(await invitationsOf(pool, gs, can)).toMatchObject([{ status: "declined", declinedBy: "player" }]);
    expect(ex.sent.find((m) => m.to === "can" && m.purpose === "club-invite-reply")?.text).toBe("👍 Sorun değil. *Galata FC* ile oynadığın için tekrar teşekkürler.");
    // A firm no leaves no "not now" marker: never asked again.
    const marker = await pool.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM "SentNotification" WHERE key LIKE 'guest-invite-later:%' AND "targetUser" = $1`, [can.userId]);
    expect(marker?.n).toBe(0);
  });

  scenario("guest, EN: 'not now mate, maybe after Christmas' closes it as a later: marked, one line saying he will be asked after his next game", async ({ pool }) => {
    liveOnly();
    const fnf = await openClub(pool, "fnf3", { name: "FNF", hq: true });
    const tom = await playedGuest(pool, fnf, "tom", { name: "Tom Fry" });
    const id = await asked(pool, fnf, tom);
    const ex = await tom.dm("not now mate, maybe after Christmas", { headers: ON });
    expect(ex.json).toMatchObject({ handled: "guest-invite-later", outcome: "later", invitationId: id });
    expect(await invitationsOf(pool, fnf, tom)).toMatchObject([{ status: "declined", declinedBy: "player", playerYesAt: null }]);
    const marker = await pool.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM "SentNotification" WHERE key = $1`, [`guest-invite-later:${id}`]);
    expect(marker?.n).toBe(1);
    expect(ex.sent.find((m) => m.to === "tom" && m.purpose === "club-invite-reply")?.text).toBe("👍 No problem, I'll ask again after your next game with *FNF*.");
    // The organisers are not asked about someone who said not now.
    const hq = await pool.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM "BotJob" WHERE "orgId" = $1 AND kind = 'admin-group' AND "aboutKey" LIKE 'hq-ask:join-request:%'`, [fnf.group.orgId]);
    expect(hq?.n).toBe(0);
  });

  scenario("guest: 'I'm out for Thursday' is not an answer: the question stays open and the DM carries on", async ({ pool }) => {
    liveOnly();
    const fnf = await openClub(pool, "fnf2", { name: "FNF", hq: true });
    const ben = await playedGuest(pool, fnf, "ben", { name: "Ben Hill" });
    await asked(pool, fnf, ben);
    const ex = await ben.dm("I'm out for Thursday", { headers: ON });
    expect(String(ex.json.handled ?? "")).not.toMatch(/^guest-invite/);
    expect(await invitationsOf(pool, fnf, ben)).toMatchObject([{ status: "open", playerYesAt: null }]);
  });

  scenario("organiser asked by DM (no admin group): 'yes go ahead' is the club's yes, and the link goes to him", async ({ pool }) => {
    liveOnly();
    const vets = await openClub(pool, "vets", { name: "Monday Vets" });
    await pasteLink(pool, vets);
    const sam = await playedGuest(pool, vets, "sam", { name: "Sam Kerr" });
    const id = await asked(pool, vets, sam, "en", true);
    const owner = vets.member("owner");
    await pool.db.run(`UPDATE "BotJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(owner.phone)]);
    await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(owner.phone)]);
    const notice = guestGroupInviteCopy("en").wants_join_dm({ name: "Sam K", from: null, day: "Tuesday 8 December", link: "https://matchtime.ai/r/ADMIN" });
    await pool.db.run(
      `INSERT INTO "BotJob" (id, "orgId", kind, phone, text, "aboutKey", "sentAt") VALUES ($1, $2, 'dm', $3, $4, $5, now() - interval '1 minute')`,
      [`sim-bj-${nextMsgId()}`, vets.group.orgId, digits(owner.phone), notice, `guest-join:${id}`],
    );
    await pool.collect();
    const ex = await owner.dm("yes go ahead", { headers: ON });
    expect(ex.json).toMatchObject({ handled: "guest-invite-club-yes", invitationId: id });
    expect(await invitationsOf(pool, vets, sam)).toMatchObject([{ status: "accepted", clubYesAt: expect.any(Date), linkSentAt: expect.any(Date) }]);
    const link = pool.sent.filter((m) => m.purpose === "club-invite-link");
    expect(link.map((m) => m.to)).toEqual(["sam"]);
    expect(link[0].text).toContain(PASTED);
  });

  scenario("the pool's after-game reminder (guest flow off): a plain 'Yes' is his Join, the organisers asked", async ({ pool }) => {
    liveOnly();
    const sfc = await openClub(pool, "sfc", { name: "Sutton Football Club", hq: true });
    await pasteLink(pool, sfc);
    const liam = await playedGuest(pool, sfc, "liam", { name: "Liam Hart" });
    const id = `sim-inv-${nextMsgId()}`;
    await pool.db.run(`INSERT INTO "ClubInvitation" (id, "orgId", "userId", "matchId", origin, "updatedAt") VALUES ($1, $2, $3, $4, 'after-game', now())`, [id, sfc.group.orgId, liam.userId, liam.matchId]);
    await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(liam.phone)]);
    await pool.db.run(`UPDATE "BotJob" SET "sentAt" = now() - interval '3 days' WHERE phone = $1 AND "sentAt" IS NOT NULL`, [digits(liam.phone)]);
    const c = inviteCopy("en");
    for (const [purpose, text, ago] of [
      ["club-invite-ask", c.ask_after_game({ club: sfc.name, day: "Tue 8 Dec", link: "https://matchtime.ai/r/SIGNED" }), "1 day"],
      ["club-invite-reminder", c.remind_after_game({ club: sfc.name, link: "https://matchtime.ai/r/SIGNED2" }), "1 minute"],
    ] as const) {
      await pool.db.run(
        `INSERT INTO "PlatformJob" (id, kind, phone, text, purpose, "refId", status, "sentAt", "waMessageId", "updatedAt") VALUES ($1, 'dm', $2, $3, $4, $5, 'sent', now() - $6::interval, $7, now())`,
        [`sim-pj-${nextMsgId()}`, digits(liam.phone), text, purpose, id, ago, `wamid-${purpose}-${id}`],
      );
    }
    await pool.collect();
    const ex = await liam.dm("Yes", { headers: { "x-mt-test-guest-invite": "0", "x-mt-test-pool-open": "1" } });
    expect(ex.json).toMatchObject({ handled: "guest-invite-yes", outcome: "waiting-club", invitationId: id });
    expect(await invitationsOf(pool, sfc, liam)).toMatchObject([{ status: "open", origin: "after-game", playerYesAt: expect.any(Date) }]);
  });
});
