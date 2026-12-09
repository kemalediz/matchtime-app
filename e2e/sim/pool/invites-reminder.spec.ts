/**
 * POOL SCENARIOS: the daily reminder to answer the club's question (T562,
 * Kemal 9 Dec 2026). A player asked to join a club's group (the after-game
 * question, or the organiser's Invite to club) who has not answered gets a
 * reminder DM every 24 hours from the moment the ask went, at most 7, then
 * nothing more. One per poll at most; his answer stops them. Model-free ($0).
 */
import { scenario, scenarios, expect } from "./fixtures";
import type { PoolClub, PoolWorld } from "./world";
import { openClub } from "./offers-world";
import { browserOf, invitationsOf, linkIn, openAndAnswer, organiserTaps, pasteLink, piPolls, playedGuest } from "./invites-world";
import type { SentMessage } from "./transcript";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const reminders = (sent: readonly SentMessage[]) => sent.filter((m) => m.purpose === "club-invite-reminder");

/** Quiet hours off, so each reminder is due on the dot whatever the time the run starts. */
async function noQuietHours(pool: PoolWorld, club: PoolClub): Promise<void> {
  await pool.db.run(`UPDATE "Organisation" SET "quietHoursEnabled" = false WHERE id = $1`, [club.group.orgId]);
}

scenarios("the daily reminder to answer the club's question", () => {
  scenario("he never answers: one reminder a day, never two at once, 7 at most, then nothing", async ({ pool }) => {
    const tot = await openClub(pool, "tot", { name: "Spurs Tuesday", hq: true });
    await pasteLink(pool, tot);
    await noQuietHours(pool, tot);
    const eli = await playedGuest(pool, tot, "eli", { name: "Eli Shaw" });

    const t0 = new Date();
    const { queued } = await piPolls(pool, { now: t0 });
    pool.expectSent(queued, [{ to: "eli", purpose: "club-invite-ask", text: /^Enjoyed the game with \*Spurs Tuesday\*/ }]);
    const at = (ms: number) => new Date(t0.getTime() + ms);

    pool.note("23 hours later: nothing yet");
    expect(reminders((await piPolls(pool, { now: at(23 * HOUR) })).queued)).toEqual([]);

    for (let n = 1; n <= 7; n++) {
      pool.note(`day ${n}: reminder ${n}`);
      const due = reminders((await piPolls(pool, { now: at(n * DAY + 60_000) })).queued);
      expect(due.map((m) => m.to)).toEqual(["eli"]);
      expect(due[0].text).toMatch(/^Still keen to join \*Spurs Tuesday\*'s group for future games\? Tap Yes or No here: \S+\/r\/\S+$/);
      pool.note("the next poll a minute later: no second one");
      expect(reminders((await piPolls(pool, { now: at(n * DAY + 120_000) })).queued)).toEqual([]);
    }

    pool.note("day 8 and later: nothing more, ever");
    expect(reminders((await piPolls(pool, { now: at(8 * DAY + 60_000) })).queued)).toEqual([]);
    expect(reminders((await piPolls(pool, { now: at(9 * DAY) })).queued)).toEqual([]);
    expect(await invitationsOf(pool, tot, eli)).toMatchObject([{ status: "open", playerYesAt: null }]);
    expect(reminders(pool.sent)).toHaveLength(7);
  });

  scenario("he taps Join after the first reminder: the reminders stop", async ({ pool, browser }) => {
    const lei = await openClub(pool, "lei", { name: "Leyton Weds", hq: true });
    await pasteLink(pool, lei);
    await noQuietHours(pool, lei);
    await playedGuest(pool, lei, "kai", { name: "Kai Moss" });

    const t0 = new Date();
    await piPolls(pool, { now: t0 });
    const first = reminders((await piPolls(pool, { now: new Date(t0.getTime() + DAY + 60_000) })).queued);
    expect(first.map((m) => m.to)).toEqual(["kai"]);

    expect(await openAndAnswer(pool, await browserOf(browser), linkIn(first[0]), "join", "kai")).toBe("waiting-club");
    await pool.collect();
    for (let n = 2; n <= 8; n++) expect(reminders((await piPolls(pool, { now: new Date(t0.getTime() + n * DAY + 60_000) })).queued)).toEqual([]);
  });

  scenario("an organiser's Invite to club: his reminder in the organiser's words", async ({ pool, browser }) => {
    const ful = await openClub(pool, "ful", { name: "Fulham Friday", hq: true });
    await pasteLink(pool, ful);
    await noQuietHours(pool, ful);
    await playedGuest(pool, ful, "max", { name: "Max Hill" });

    await organiserTaps(pool, await browserOf(browser), ful, "invite");
    await pool.collect();
    const t0 = new Date();
    await piPolls(pool, { now: t0 });
    const due = reminders((await piPolls(pool, { now: new Date(t0.getTime() + DAY + 60_000) })).queued);
    expect(due.map((m) => m.to)).toEqual(["max"]);
    expect(due[0].text).toMatch(/^\*Fulham Friday\* would still love to have you in their group for future games\. Tap Yes or No here: \S+\/r\/\S+$/);
  });
});
