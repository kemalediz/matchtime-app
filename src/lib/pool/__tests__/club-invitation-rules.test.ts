import { describe, expect, it } from "vitest";
import {
  blocksAfterGameAsk,
  CLUB_INVITE_RULES,
  afterGameAskDue,
  inClubGroup,
  invitationStep,
  invitationView,
  inviteReminderDue,
  inviteReminderTimingDue,
  INVITE_REMINDER_RULES,
  type InvitationFacts,
} from "../club-invitation-rules";

const T0 = new Date("2026-10-27T20:00:00Z");
const h = (n: number) => new Date(T0.getTime() + n * 3600_000);
const d = (n: number) => h(n * 24);

const open = (over: Partial<InvitationFacts> = {}): InvitationFacts => ({
  status: "open",
  origin: "after-game",
  clubYesAt: null,
  playerYesAt: null,
  declinedBy: null,
  closedAt: null,
  createdAt: T0,
  ...over,
});

describe("invitationStep: both yeses send the link, and only both", () => {
  it("after the game: his yes first asks the club; the club's yes then sends the link", () => {
    const a = invitationStep(open(), { kind: "player-yes", at: h(1) });
    expect(a).toEqual({ ok: true, patch: { playerYesAt: h(1) }, effects: ["tell-club-wants-join"] });
    const b = invitationStep(open({ playerYesAt: h(1) }), { kind: "club-yes", at: h(2), byUserId: "org1" });
    expect(b).toEqual({ ok: true, patch: { clubYesAt: h(2), clubYesById: "org1", status: "accepted", closedAt: h(2) }, effects: ["send-link"] });
  });

  it("the club first (Invite to club), then his yes sends the link", () => {
    const a = invitationStep(open(), { kind: "club-yes", at: h(1), byUserId: "org1" });
    expect(a).toEqual({ ok: true, patch: { clubYesAt: h(1), clubYesById: "org1" }, effects: [] });
    const b = invitationStep(open({ origin: "organiser", clubYesAt: h(1) }), { kind: "player-yes", at: h(3) });
    expect(b).toEqual({ ok: true, patch: { playerYesAt: h(3), status: "accepted", closedAt: h(3) }, effects: ["send-link"] });
  });

  it("his no closes it quietly; nobody is told", () => {
    expect(invitationStep(open(), { kind: "player-no", at: h(1) })).toEqual({
      ok: true,
      patch: { status: "declined", declinedBy: "player", closedAt: h(1) },
      effects: [],
    });
  });

  it("the club's no after his yes closes it and tells him kindly; before his yes, quietly", () => {
    expect(invitationStep(open({ playerYesAt: h(1) }), { kind: "club-no", at: h(2), byUserId: "org1" })).toEqual({
      ok: true,
      patch: { status: "declined", declinedBy: "club", closedAt: h(2), clubYesById: "org1" },
      effects: ["tell-guest-closed"],
    });
    expect(invitationStep(open(), { kind: "club-no", at: h(2), byUserId: "org1" })).toMatchObject({ ok: true, effects: [] });
  });

  it("the club silent: withdrawn after the days the club has to answer, he is told once", () => {
    const waiting = open({ playerYesAt: h(1) });
    expect(invitationStep(waiting, { kind: "club-silent", at: new Date(h(1).getTime() + CLUB_INVITE_RULES.clubAnswerDays * 86_400_000 - 1) })).toEqual({ ok: false, reason: "not-due" });
    const at = new Date(h(1).getTime() + CLUB_INVITE_RULES.clubAnswerDays * 86_400_000);
    expect(invitationStep(waiting, { kind: "club-silent", at })).toEqual({ ok: true, patch: { status: "withdrawn", closedAt: at }, effects: ["tell-guest-closed"] });
    // Nobody waiting on the club: an invitation he has not answered stays open.
    expect(invitationStep(open(), { kind: "club-silent", at: d(365) })).toEqual({ ok: false, reason: "not-due" });
    expect(invitationStep(open({ clubYesAt: h(1) }), { kind: "club-silent", at: d(365) })).toEqual({ ok: false, reason: "not-due" });
  });

  it("a closed invitation takes nothing; a repeated yes changes nothing", () => {
    for (const status of ["accepted", "declined", "withdrawn"] as const) {
      const closed = open({ status, closedAt: h(1), clubYesAt: h(1), playerYesAt: h(1), declinedBy: status === "declined" ? "player" : null });
      for (const kind of ["player-yes", "player-no", "club-yes", "club-no", "club-silent"] as const) {
        expect(invitationStep(closed, { kind, at: h(2), byUserId: "x" }), `${status} ${kind}`).toEqual({ ok: false, reason: "closed" });
      }
    }
    expect(invitationStep(open({ playerYesAt: h(1) }), { kind: "player-yes", at: h(2) })).toEqual({ ok: false, reason: "already-answered" });
    expect(invitationStep(open({ clubYesAt: h(1) }), { kind: "club-yes", at: h(2), byUserId: "x" })).toEqual({ ok: false, reason: "already-answered" });
  });
});

describe("afterGameAskDue: who is asked after a game, and when", () => {
  const base = {
    match: { kickoff: T0, durationMins: 60, status: "COMPLETED" as const },
    result: "played" as const,
    inGroup: false,
    pool: "active" as const,
    hasPhone: true,
    askedBefore: false,
  };
  const end = h(1);
  const due = new Date(end.getTime() + CLUB_INVITE_RULES.afterGameDelayMins * 60_000);

  it("an hour after the game ends, a guest who played", () => {
    expect(afterGameAskDue({ ...base, now: new Date(due.getTime() - 1) })).toEqual({ due: false, why: "too-soon" });
    expect(afterGameAskDue({ ...base, now: due })).toEqual({ due: true });
    expect(afterGameAskDue({ ...base, match: { ...base.match, status: "UPCOMING" }, now: due })).toEqual({ due: true });
  });

  it("never late: a sweep that was down does not send a stale question", () => {
    const late = new Date(end.getTime() + CLUB_INVITE_RULES.afterGameWindowHours * 3600_000 + 1);
    expect(afterGameAskDue({ ...base, now: late })).toEqual({ due: false, why: "too-late" });
  });

  it("not for someone who did not play, is in the club's group, stopped, deleted, has no number, or was asked before", () => {
    const now = due;
    expect(afterGameAskDue({ ...base, now, result: "no-show" })).toEqual({ due: false, why: "not-played" });
    expect(afterGameAskDue({ ...base, now, result: "withdrawn" })).toEqual({ due: false, why: "not-played" });
    expect(afterGameAskDue({ ...base, now, result: null })).toEqual({ due: false, why: "not-played" });
    expect(afterGameAskDue({ ...base, now, inGroup: true })).toEqual({ due: false, why: "in-group" });
    expect(afterGameAskDue({ ...base, now, pool: "stopped" })).toEqual({ due: false, why: "stopped" });
    expect(afterGameAskDue({ ...base, now, pool: "deleted" })).toEqual({ due: false, why: "stopped" });
    expect(afterGameAskDue({ ...base, now, hasPhone: false })).toEqual({ due: false, why: "no-phone" });
    expect(afterGameAskDue({ ...base, now, askedBefore: true })).toEqual({ due: false, why: "asked-before" });
    // The club blocked him (slice L7): never asked to join it.
    expect(afterGameAskDue({ ...base, now, blocked: true })).toEqual({ due: false, why: "blocked" });
  });

  it("a partner club's guest (no pool profile) is asked too", () => {
    expect(afterGameAskDue({ ...base, pool: "none", now: due })).toEqual({ due: true });
  });

  // Liam, Sutton FC, 8 Dec 2026: a 21:30 game, 60 minutes, so it ended at
  // 22:30 London (GMT) and the question fell due at 23:30, inside the
  // default quiet hours (23:00 to 09:00).
  describe("the club's quiet hours: the question waits until they end", () => {
    const kickoff = new Date("2026-12-08T21:30:00Z");
    const liam = { ...base, match: { kickoff, durationMins: 60, status: "COMPLETED" as const } };
    const quiet = { enabled: true, from: "23:00", to: "09:00" };

    it("due at 23:30 but inside quiet hours: waits; at 09:00 it goes; with quiet hours off it goes at once", () => {
      expect(afterGameAskDue({ ...liam, quiet, now: new Date("2026-12-08T23:30:00Z") })).toEqual({ due: false, why: "quiet-hours" });
      expect(afterGameAskDue({ ...liam, quiet, now: new Date("2026-12-09T08:59:00Z") })).toEqual({ due: false, why: "quiet-hours" });
      expect(afterGameAskDue({ ...liam, quiet, now: new Date("2026-12-09T09:00:00Z") })).toEqual({ due: true });
      expect(afterGameAskDue({ ...liam, quiet: { ...quiet, enabled: false }, now: new Date("2026-12-08T23:30:00Z") })).toEqual({ due: true });
    });

    it("still never later than the window, quiet hours or not", () => {
      expect(afterGameAskDue({ ...liam, quiet, now: new Date("2026-12-10T10:31:00Z") })).toEqual({ due: false, why: "too-late" });
    });

    it("too soon stays too soon (not reported as quiet hours)", () => {
      expect(afterGameAskDue({ ...liam, quiet, now: new Date("2026-12-08T23:00:00Z") })).toEqual({ due: false, why: "too-soon" });
    });
  });
});

describe("inClubGroup: is he in the club's WhatsApp group (the after-game question's gate, Kemal 8 Dec 2026)", () => {
  it("only a live membership MatchTime has seen in the group", () => {
    expect(inClubGroup({ leftAt: null, lastSeenInGroupAt: T0 })).toBe(true);
  });

  it("a member never seen in the group, one who left it, or no membership at all: not in it", () => {
    // Liam: his guest marks cleared (an ordinary member now), never seen in the group.
    expect(inClubGroup({ leftAt: null, lastSeenInGroupAt: null })).toBe(false);
    expect(inClubGroup({ leftAt: h(1), lastSeenInGroupAt: T0 })).toBe(false);
    expect(inClubGroup(null)).toBe(false);
    expect(inClubGroup(undefined)).toBe(false);
  });
});

describe("invitationView: what the guest card shows", () => {
  it("an open invitation by who has said yes", () => {
    expect(invitationView([open()], T0)).toBe("asked");
    expect(invitationView([open({ clubYesAt: h(1) })], T0)).toBe("club-yes");
    expect(invitationView([open({ playerYesAt: h(1) })], T0)).toBe("player-yes");
  });

  it("his no thanks greys the button for a while, then it is back", () => {
    const declined = open({ status: "declined", declinedBy: "player", closedAt: T0 });
    expect(invitationView([declined], d(CLUB_INVITE_RULES.playerDeclineCooldownDays - 1))).toBe("declined");
    expect(invitationView([declined], d(CLUB_INVITE_RULES.playerDeclineCooldownDays))).toBe("none");
    expect(invitationView([open({ status: "declined", declinedBy: "club", closedAt: T0 })], d(1))).toBe("none");
    expect(invitationView([], T0)).toBe("none");
  });

  it("both said yes but no link has gone yet (no source): approved, waiting for the link, however long", () => {
    const waiting = open({ status: "accepted", clubYesAt: T0, playerYesAt: T0, closedAt: T0, linkSentAt: null });
    expect(invitationView([waiting], d(400))).toBe("approved");
  });

  it("both said yes: the link went, waiting for him to join (for a while)", () => {
    const accepted = open({ status: "accepted", clubYesAt: T0, playerYesAt: T0, closedAt: T0, linkSentAt: T0 });
    expect(invitationView([accepted], d(CLUB_INVITE_RULES.linkSentShownDays - 1))).toBe("accepted");
    expect(invitationView([accepted], d(CLUB_INVITE_RULES.linkSentShownDays))).toBe("none");
    // An open one wins over an older accepted one.
    expect(invitationView([accepted, open({ clubYesAt: d(1) })], d(2))).toBe("club-yes");
    // Counted from when the link went, not from the second yes.
    expect(invitationView([{ ...accepted, linkSentAt: d(10) }], d(CLUB_INVITE_RULES.linkSentShownDays + 5))).toBe("accepted");
  });
});

describe("review of #437, 6: an after-game question withdrawn because the game did not happen", () => {
  const inv = { orgId: "o1", userId: "u1", status: "withdrawn", origin: "after-game", matchId: "tue" };
  it("does not count as asked: the club may ask him after his next game", () => {
    expect(blocksAfterGameAsk(inv, new Set(["tue"]))).toBe(false);
  });
  it("any other invitation still does, withdrawn for another reason included", () => {
    expect(blocksAfterGameAsk(inv, new Set())).toBe(true);
    expect(blocksAfterGameAsk({ ...inv, status: "open" }, new Set(["tue"]))).toBe(true);
    expect(blocksAfterGameAsk({ ...inv, status: "declined" }, new Set(["tue"]))).toBe(true);
    expect(blocksAfterGameAsk({ ...inv, origin: "organiser" }, new Set(["tue"]))).toBe(true);
    expect(blocksAfterGameAsk({ ...inv, matchId: null }, new Set(["tue"]))).toBe(true);
  });
});

describe("review of 2c0fab5a: the guest's after-game question", () => {
  it("5: withdrawn because the game was marked as not played, it does not count as asked either", () => {
    const inv = { status: "withdrawn", origin: "guest-after-game", matchId: "tue" };
    expect(blocksAfterGameAsk(inv, new Set(["tue"]))).toBe(false);
    expect(blocksAfterGameAsk(inv, new Set())).toBe(true);
    expect(blocksAfterGameAsk({ ...inv, status: "declined" }, new Set(["tue"]))).toBe(true);
  });
  it("4: an approved row whose number went to the organisers is handed-over, not waiting for a link", () => {
    const at = new Date("2026-12-09T10:00:00Z");
    const row = { status: "accepted", origin: "guest-after-game", clubYesAt: at, playerYesAt: at, declinedBy: null, closedAt: at, createdAt: at, linkSentAt: null };
    expect(invitationView([row], at)).toBe("approved");
    expect(invitationView([{ ...row, handedOverAt: at }], at)).toBe("handed-over");
  });
});

// ── The reminder (T562, Kemal 9 Dec 2026) ──────────────────────────────

describe("inviteReminderDue: a reminder every 24 hours, at most 7, then nothing (T562)", () => {
  // Tue 8 Dec 2026, 12:00 London (GMT): the ask went at midday.
  const SENT = new Date("2026-12-08T12:00:00Z");
  const at = (hours: number) => new Date(SENT.getTime() + hours * 3600_000);
  const quiet = { enabled: true, from: "23:00", to: "09:00" };
  type Facts = Parameters<typeof inviteReminderDue>[0];
  const facts = (over: Partial<Facts> = {}): Facts => ({
    origin: "after-game",
    status: "open",
    playerYesAt: null,
    askSentAt: SENT,
    remindersSent: 0,
    lastRemindedAt: null,
    inGroup: false,
    pool: "active",
    blocked: false,
    hasPhone: true,
    quiet,
    now: at(24),
    ...over,
  });

  it("the rule's numbers: every 24 hours, 7 at most, at least 23 hours apart", () => {
    expect(INVITE_REMINDER_RULES).toEqual({ everyHours: 24, max: 7, minGapHours: 23 });
  });

  it("reminder 1 is due exactly 24 hours after the ask went, not a minute before", () => {
    expect(inviteReminderDue(facts({ now: new Date(at(24).getTime() - 60_000) }))).toEqual({ due: false, why: "too-soon" });
    expect(inviteReminderDue(facts({ now: at(24) }))).toEqual({ due: true, n: 1 });
  });

  it("reminder n is due at the ask's sent time + n x 24 hours", () => {
    const last = (n: number) => at(24 * n);
    expect(inviteReminderDue(facts({ remindersSent: 1, lastRemindedAt: last(1), now: new Date(at(48).getTime() - 60_000) }))).toEqual({ due: false, why: "too-soon" });
    expect(inviteReminderDue(facts({ remindersSent: 1, lastRemindedAt: last(1), now: at(48) }))).toEqual({ due: true, n: 2 });
    expect(inviteReminderDue(facts({ remindersSent: 6, lastRemindedAt: last(6), now: at(168) }))).toEqual({ due: true, n: 7 });
  });

  it("after 7 reminders: nothing more, ever", () => {
    expect(inviteReminderDue(facts({ remindersSent: 7, lastRemindedAt: at(168), now: at(24 * 30) }))).toEqual({ due: false, why: "max-sent" });
  });

  it("works for the organiser's Invite to club too", () => {
    expect(inviteReminderDue(facts({ origin: "organiser" }))).toEqual({ due: true, n: 1 });
  });

  it("never for a guest's invitation (it re-asks after his next game) or an unknown origin", () => {
    expect(inviteReminderDue(facts({ origin: "guest-after-game" }))).toEqual({ due: false, why: "origin" });
    expect(inviteReminderDue(facts({ origin: "something-new" }))).toEqual({ due: false, why: "origin" });
  });

  it("stops once it is no longer open (accepted, declined, withdrawn)", () => {
    for (const status of ["accepted", "declined", "withdrawn"]) expect(inviteReminderDue(facts({ status }))).toEqual({ due: false, why: "closed" });
  });

  it("stops once he said yes (waiting on the club)", () => {
    expect(inviteReminderDue(facts({ playerYesAt: at(2) }))).toEqual({ due: false, why: "answered" });
  });

  it("stops once he is in the club's group", () => {
    expect(inviteReminderDue(facts({ inGroup: true }))).toEqual({ due: false, why: "in-group" });
  });

  it("stops once his pool profile is stopped, deleted or paused; a partner guest with no profile is still reminded", () => {
    for (const pool of ["stopped", "deleted", "paused"]) expect(inviteReminderDue(facts({ pool }))).toEqual({ due: false, why: "stopped" });
    expect(inviteReminderDue(facts({ pool: "none" }))).toEqual({ due: true, n: 1 });
  });

  it("stops once the club blocked him, or he has no phone", () => {
    expect(inviteReminderDue(facts({ blocked: true }))).toEqual({ due: false, why: "blocked" });
    expect(inviteReminderDue(facts({ hasPhone: false }))).toEqual({ due: false, why: "no-phone" });
  });

  it("no reminder while the ask itself has not gone", () => {
    expect(inviteReminderDue(facts({ askSentAt: null, now: at(24 * 3) }))).toEqual({ due: false, why: "ask-not-sent" });
  });

  it("held through the club's quiet hours, sent when they end", () => {
    // The ask went at 22:30; reminder 1 is due 22:30 the next day, then quiet from 23:00.
    const f = { askSentAt: new Date("2026-12-08T22:30:00Z") };
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-09T22:29:00Z") }))).toEqual({ due: false, why: "too-soon" });
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-09T23:30:00Z") }))).toEqual({ due: false, why: "quiet-hours" });
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-10T09:00:00Z") }))).toEqual({ due: true, n: 1 });
    // Quiet hours off: due on the dot.
    expect(inviteReminderDue(facts({ ...f, quiet: { enabled: false, from: "23:00", to: "09:00" }, now: new Date("2026-12-09T23:30:00Z") }))).toEqual({ due: true, n: 1 });
  });

  it("a held or late reminder never brings the next one close behind it: 23 hours apart at least", () => {
    // Reminder 1 was held to 09:00 on the 10th; reminder 2 is due at
    // 22:30 that evening (ask + 48h) but only 13.5 hours after reminder 1.
    const f = { askSentAt: new Date("2026-12-08T22:30:00Z"), remindersSent: 1, lastRemindedAt: new Date("2026-12-10T09:00:00Z") };
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-10T22:30:00Z") }))).toEqual({ due: false, why: "too-soon" });
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-11T08:00:00Z") }))).toEqual({ due: false, why: "quiet-hours" });
    expect(inviteReminderDue(facts({ ...f, now: new Date("2026-12-11T09:00:00Z") }))).toEqual({ due: true, n: 2 });
  });

  it("the reminding week is over 8 days after the ask (a day's grace): an old ask is never chased afresh", () => {
    expect(inviteReminderDue(facts({ remindersSent: 3, lastRemindedAt: at(72), now: at(24 * 8) }))).toEqual({ due: true, n: 4 });
    expect(inviteReminderDue(facts({ remindersSent: 3, lastRemindedAt: at(72), now: at(24 * 8 + 1) }))).toEqual({ due: false, why: "too-late" });
    expect(inviteReminderDue(facts({ remindersSent: 0, now: at(24 * 30) }))).toEqual({ due: false, why: "too-late" });
  });

  it("the timing gate alone (read before anything about him, so a poll with nothing due stays cheap) agrees with the full rule", () => {
    const t = (over: Partial<Parameters<typeof inviteReminderTimingDue>[0]> = {}) =>
      inviteReminderTimingDue({ askSentAt: SENT, remindersSent: 0, lastRemindedAt: null, quiet, now: at(24), ...over });
    expect(t()).toEqual({ due: true, n: 1 });
    expect(t({ now: at(23) })).toEqual({ due: false, why: "too-soon" });
    expect(t({ askSentAt: null })).toEqual({ due: false, why: "ask-not-sent" });
    expect(t({ remindersSent: 7, lastRemindedAt: at(168), now: at(24 * 8) })).toEqual({ due: false, why: "max-sent" });
    expect(t({ now: at(24 * 9) })).toEqual({ due: false, why: "too-late" });
    expect(t({ remindersSent: 1, lastRemindedAt: at(30), now: at(48) })).toEqual({ due: false, why: "too-soon" });
    expect(t({ askSentAt: new Date("2026-12-08T22:30:00Z"), now: new Date("2026-12-09T23:30:00Z") })).toEqual({ due: false, why: "quiet-hours" });
  });

  it("a sweep that was down for days sends one reminder, the next one, not several", () => {
    expect(inviteReminderDue(facts({ remindersSent: 0, now: at(24 * 5) }))).toEqual({ due: true, n: 1 });
    expect(inviteReminderDue(facts({ remindersSent: 1, lastRemindedAt: at(24 * 5), now: at(24 * 5 + 1) }))).toEqual({ due: false, why: "too-soon" });
  });
});
