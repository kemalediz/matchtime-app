/**
 * POOL SCENARIOS: the pool's own club invitation answered in words (10 Dec
 * 2026: Liam, Sutton FC, got the after-game question and the next day's
 * reminder, replied by DM just "Yes", and nothing happened). The reader is
 * STUBBED here (`setInviteReplyStub`: what the model would have said for
 * each reply body), so every rule around it runs for real through the DM
 * route: which question the DM may answer, the same writer as his tap on My
 * invitations (`answerAsPlayer`), the organisers' question, the link, his
 * one line back, and the reminders stopping. $0. The real model on the
 * guest's question is `invites-reply-words-live.spec.ts` (paid).
 *
 * The guest flow's switch is OFF for every request here
 * (`x-mt-test-guest-invite: 0`): the pool's own questions are read whatever
 * it says. The pool's switch is this request's (`x-mt-test-pool-open`).
 *
 *   the after-game question, then its reminder: a plain "Yes" is his Join
 *   (the organisers asked, no link yet), one line back, no more reminders;
 *   "hayır, sağ ol" (TR) is his No thanks, one line back in Turkish;
 *   an organiser's Invite to club is NOT read in words (review of
 *   40faf6e8: its yes would send the link at once): the DM carries on.
 *   A live pool offer or open bench offer keeping his plain yes from the
 *   reminder is unit tested (`guest-invite-reply.test.ts`).
 */
import { scenario, scenarios, stubbedOnly, expect } from "./fixtures";
import type { PoolClub, PoolWorld } from "./world";
import { openClub } from "./offers-world";
import { PASTED, browserOf, invitationsOf, organiserTaps, pasteLink, piPolls, playedGuest, type PlayedGuest } from "./invites-world";
import type { SentMessage } from "./transcript";
import { E2E } from "../../helpers/env";
import { clearInviteReplyStub, setInviteReplyStub, stubCalls } from "../../helpers/stub";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const HEADERS = { headers: { "x-mt-test-guest-invite": "0", "x-mt-test-pool-open": "1" } };
const reminders = (sent: readonly SentMessage[]) => sent.filter((m) => m.purpose === "club-invite-reminder");

async function noQuietHours(pool: PoolWorld, club: PoolClub): Promise<void> {
  await pool.db.run(`UPDATE "Organisation" SET "quietHoursEnabled" = false WHERE id = $1`, [club.group.orgId]);
}

/**
 * The after-game question and its first reminder, delivered at pinned poll
 * times, then put back in real time: the question yesterday, the reminder
 * a minute ago (the reply rules read the real clock).
 */
async function askedAndReminded(pool: PoolWorld, club: PoolClub, guest: PlayedGuest): Promise<{ t0: Date }> {
  const t0 = new Date();
  const { queued } = await piPolls(pool, { now: t0 });
  pool.expectSent(queued, [{ to: guest.key, purpose: "club-invite-ask", text: new RegExp(`\\*${club.name}\\*`) }]);
  const due = reminders((await piPolls(pool, { now: new Date(t0.getTime() + DAY + 60_000) })).queued);
  expect(due.map((m) => m.to)).toEqual([guest.key]);
  const inv = (await invitationsOf(pool, club, guest))[0];
  await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '1 day' WHERE "refId" = $1 AND purpose = 'club-invite-ask'`, [inv.id]);
  await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '1 minute' WHERE "refId" = $1 AND purpose = 'club-invite-reminder'`, [inv.id]);
  const delivered = await pool.db.all<{ purpose: string }>(`SELECT purpose FROM "PlatformJob" WHERE "refId" = $1 AND "sentAt" IS NOT NULL AND "waMessageId" IS NOT NULL ORDER BY "sentAt"`, [inv.id]);
  expect(delivered.map((d) => d.purpose)).toEqual(["club-invite-ask", "club-invite-reminder"]);
  return { t0 };
}

scenarios("the pool's club invitation answered in words", () => {
  scenario.afterEach(() => clearInviteReplyStub());

  scenario("after-game question and reminder: a plain 'Yes' is his Join; the organisers are asked, one line back, the reminders stop", async ({ pool }) => {
    stubbedOnly();
    pool.arm(() => setInviteReplyStub({ bodies: { Yes: "yes" } }));
    const sfc = await openClub(pool, "sfc", { name: "Sutton Football Club", hq: true });
    await pasteLink(pool, sfc);
    await noQuietHours(pool, sfc);
    const liam = await playedGuest(pool, sfc, "liam", { name: "Liam Hart" });
    const { t0 } = await askedAndReminded(pool, sfc, liam);

    const ex = await liam.dm("Yes", HEADERS);
    expect(ex.json).toMatchObject({ handled: "guest-invite-yes", outcome: "waiting-club" });
    expect(await invitationsOf(pool, sfc, liam)).toMatchObject([{ status: "open", origin: "after-game", playerYesAt: expect.any(Date), clubYesAt: null, linkSentAt: null }]);
    const reply = ex.sent.filter((m) => m.to === "liam" && m.purpose === "club-invite-reply");
    expect(reply.map((m) => m.text)).toEqual(["👍 Great, I've asked *Sutton Football Club*'s organisers. If they'd like you in the group, I'll let you know here."]);
    // No link: the organisers have not said yes.
    expect(pool.sent.filter((m) => m.text.includes(PASTED))).toEqual([]);

    pool.note("the reader saw the reminder he answered, never a link");
    const turn = stubCalls(E2E.INVITE_REPLY_STUB_FILE).filter((c) => c.label === "guest-invite-reply").pop()!;
    expect(turn.user).toContain("Still keen to join *Sutton Football Club*'s group");
    expect(turn.user).not.toMatch(/https?:\/\//);

    pool.note("the next days: no more reminders");
    for (let n = 2; n <= 3; n++) expect(reminders((await piPolls(pool, { now: new Date(t0.getTime() + n * DAY + 60_000) })).queued)).toEqual([]);
  });

  scenario("after-game question, TR: 'hayır, sağ ol' is his No thanks, one line back in Turkish", async ({ pool }) => {
    stubbedOnly();
    pool.arm(() => setInviteReplyStub({ bodies: { "hayır, sağ ol": "no" } }));
    const gs = await openClub(pool, "gs", { name: "Galata FC", hq: true });
    await pasteLink(pool, gs);
    await noQuietHours(pool, gs);
    const can = await playedGuest(pool, gs, "can", { name: "Can Demir", lang: "tr" });
    await askedAndReminded(pool, gs, can);

    const ex = await can.dm("hayır, sağ ol", HEADERS);
    expect(ex.json).toMatchObject({ handled: "guest-invite-no", outcome: "declined" });
    expect(await invitationsOf(pool, gs, can)).toMatchObject([{ status: "declined", declinedBy: "player" }]);
    expect(ex.sent.filter((m) => m.to === "can" && m.purpose === "club-invite-reply").map((m) => m.text)).toEqual([
      "👍 Sorun değil. *Galata FC* ile oynadığın için tekrar teşekkürler.",
    ]);
  });

  scenario("a reply that is not a clear yes or no leaves the question open and carries on", async ({ pool }) => {
    stubbedOnly();
    pool.arm(() => setInviteReplyStub({ bodies: { "how many play?": "neither" } }));
    const sfc = await openClub(pool, "sfc2", { name: "Sutton Football Club", hq: true });
    await noQuietHours(pool, sfc);
    const ben = await playedGuest(pool, sfc, "ben", { name: "Ben Hill" });
    await askedAndReminded(pool, sfc, ben);
    const ex = await ben.dm("how many play?", HEADERS);
    expect(String(ex.json.handled ?? "")).not.toMatch(/^guest-invite/);
    expect(await invitationsOf(pool, sfc, ben)).toMatchObject([{ status: "open", playerYesAt: null }]);
  });

  scenario("an organiser's Invite to club is not read in words (its yes sends the link at once): a plain 'yes' carries on, nothing changes", async ({ pool, browser }) => {
    stubbedOnly();
    pool.arm(() => setInviteReplyStub({ bodies: { yes: "yes" } }));
    const sut = await openClub(pool, "sut", { name: "Sutton Sunday", hq: true });
    await pasteLink(pool, sut);
    const raj = await playedGuest(pool, sut, "raj", { name: "Raj Patel" });

    await organiserTaps(pool, await browserOf(browser), sut, "invite");
    await pool.collect();
    // The Pi delivers the question (no other DM to him after it).
    await piPolls(pool);
    const inv = (await invitationsOf(pool, sut, raj))[0];
    await pool.db.run(`UPDATE "PlatformJob" SET "sentAt" = now() - interval '1 minute' WHERE "refId" = $1 AND purpose = 'club-invite-ask'`, [inv.id]);

    const ex = await raj.dm("yes", HEADERS);
    expect(String(ex.json.handled ?? "")).not.toMatch(/^guest-invite/);
    expect(await invitationsOf(pool, sut, raj)).toMatchObject([{ status: "open", origin: "organiser", playerYesAt: null, linkSentAt: null }]);
    expect([...ex.sent, ...(await pool.collect())].filter((m) => m.purpose === "club-invite-link")).toEqual([]);
    expect(stubCalls(E2E.INVITE_REPLY_STUB_FILE).filter((c) => c.label === "guest-invite-reply")).toEqual([]);
  });
});
