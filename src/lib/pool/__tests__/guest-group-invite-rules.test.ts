/**
 * The guest group invite's pure rules (Kemal, 8 Dec 2026): when the one
 * question to a guest who played goes, who is skipped, and how the club's
 * guest card shows it.
 */
import { describe, expect, it } from "vitest";
import {
  GUEST_INVITE_ORIGIN,
  guestInviteAskDue,
  guestInviteAskWindow,
  guestCardInvite,
  guestInviteKickoffRange,
  GUEST_INVITE_REPLY_WINDOW_DAYS,
  GUEST_JOIN_ABOUT_PREFIX,
  guestJoinAboutKey,
  inviteQuestionAnswered,
  isGuestInviteOrigin,
  parseGuestJoinAboutKey,
  laterTakeBackOpen,
  GUEST_INVITE_TAKE_BACK_HOURS,
  TYPED_QUESTION_PURPOSES,
  typedReplyOrigins,
  typedPlayerAnswer,
  typedAnswerLine,
} from "../guest-group-invite-rules";
import { isGuestGroupInviteEnabled } from "../../guest-group-invite-flag";

// Tue 8 Dec 2026, 20:00 London (GMT): a Tuesday evening game.
const KICKOFF = new Date("2026-12-08T20:00:00Z");

const base = {
  match: { kickoff: KICKOFF, durationMins: 60, status: "COMPLETED" },
  result: "played" as string | null,
  inGroup: false,
  pool: "none",
  hasPhone: true,
  askedBefore: false,
  blocked: false,
  optedOut: false,
  hasGroup: true,
  now: new Date("2026-12-09T10:30:00Z"),
};

describe("the flag", () => {
  it("is off unless explicitly on", () => {
    expect(isGuestGroupInviteEnabled({})).toBe(false);
    expect(isGuestGroupInviteEnabled({ GUEST_GROUP_INVITE_ENABLED: "0" })).toBe(false);
    expect(isGuestGroupInviteEnabled({ GUEST_GROUP_INVITE_ENABLED: "maybe" })).toBe(false);
    expect(isGuestGroupInviteEnabled({ GUEST_GROUP_INVITE_ENABLED: "1" })).toBe(true);
    expect(isGuestGroupInviteEnabled({ GUEST_GROUP_INVITE_ENABLED: " on " })).toBe(true);
  });
});

describe("the origin", () => {
  it("is its own value, told apart from the pool's two", () => {
    expect(GUEST_INVITE_ORIGIN).toBe("guest-after-game");
    expect(isGuestInviteOrigin("guest-after-game")).toBe(true);
    expect(isGuestInviteOrigin("after-game")).toBe(false);
    expect(isGuestInviteOrigin("organiser")).toBe(false);
    expect(isGuestInviteOrigin(null)).toBe(false);
  });
});

describe("when the question goes: the morning after, 10:00 to 21:00 London", () => {
  it("winter (GMT): the day after the kickoff's London date", () => {
    const w = guestInviteAskWindow(KICKOFF);
    expect(w.from.toISOString()).toBe("2026-12-09T10:00:00.000Z");
    expect(w.until.toISOString()).toBe("2026-12-09T21:00:00.000Z");
  });

  it("summer (BST): 10:00 London is 09:00 UTC", () => {
    const w = guestInviteAskWindow(new Date("2026-07-14T19:00:00Z"));
    expect(w.from.toISOString()).toBe("2026-07-15T09:00:00.000Z");
    expect(w.until.toISOString()).toBe("2026-07-15T20:00:00.000Z");
  });

  it("a game just before midnight London still counts from its own date", () => {
    const w = guestInviteAskWindow(new Date("2026-12-08T23:30:00Z"));
    expect(w.from.toISOString()).toBe("2026-12-09T10:00:00.000Z");
  });

  it("across the clock change (Sat 24 Oct BST game, asked Sun 25 Oct in GMT)", () => {
    const w = guestInviteAskWindow(new Date("2026-10-24T18:00:00Z"));
    expect(w.from.toISOString()).toBe("2026-10-25T10:00:00.000Z");
  });

  it("the kickoff range read covers every window that can be open now", () => {
    const now = new Date("2026-12-09T10:30:00Z");
    const r = guestInviteKickoffRange(now);
    expect(r.from.getTime()).toBeLessThanOrEqual(new Date("2026-12-08T00:00:00Z").getTime());
    expect(r.to.getTime()).toBeGreaterThanOrEqual(new Date("2026-12-08T23:59:00Z").getTime());
    expect(r.to.getTime()).toBeLessThan(now.getTime());
  });
});

describe("who is asked", () => {
  it("a guest who played, the morning after, is due", () => {
    expect(guestInviteAskDue(base)).toEqual({ due: true });
  });

  it("before 10:00 the morning after: too soon; after 21:00: too late (never a stale question)", () => {
    expect(guestInviteAskDue({ ...base, now: new Date("2026-12-09T09:59:00Z") })).toEqual({ due: false, why: "too-soon" });
    expect(guestInviteAskDue({ ...base, now: new Date("2026-12-08T21:30:00Z") })).toEqual({ due: false, why: "too-soon" });
    expect(guestInviteAskDue({ ...base, now: new Date("2026-12-09T21:00:00Z") })).toEqual({ due: false, why: "too-late" });
  });

  it("skips anyone who did not play (bench never called up, dropped, cancelled)", () => {
    expect(guestInviteAskDue({ ...base, result: null })).toEqual({ due: false, why: "not-played" });
    expect(guestInviteAskDue({ ...base, result: "withdrawn" })).toEqual({ due: false, why: "not-played" });
    expect(guestInviteAskDue({ ...base, result: "booked" })).toEqual({ due: false, why: "not-played" });
  });

  it("skips a guest in the club's group already", () => {
    expect(guestInviteAskDue({ ...base, inGroup: true })).toEqual({ due: false, why: "in-group" });
  });

  it("skips a guest who opted out of match DMs", () => {
    expect(guestInviteAskDue({ ...base, optedOut: true })).toEqual({ due: false, why: "opted-out" });
  });

  it("never asks again for the same club, whatever he answered", () => {
    expect(guestInviteAskDue({ ...base, askedBefore: true })).toEqual({ due: false, why: "asked-before" });
  });

  it("skips a stopped or deleted pool profile, a blocked guest, no phone, a club with no group", () => {
    expect(guestInviteAskDue({ ...base, pool: "stopped" })).toEqual({ due: false, why: "stopped" });
    expect(guestInviteAskDue({ ...base, pool: "deleted" })).toEqual({ due: false, why: "stopped" });
    expect(guestInviteAskDue({ ...base, blocked: true })).toEqual({ due: false, why: "blocked" });
    expect(guestInviteAskDue({ ...base, hasPhone: false })).toEqual({ due: false, why: "no-phone" });
    expect(guestInviteAskDue({ ...base, hasGroup: false })).toEqual({ due: false, why: "no-group" });
  });
});

describe("the guest card's button: never one that only fails (review of 2c0fab5a, 6)", () => {
  const POOL_LINK = { poolInvites: true, poolLinkReady: true, guestInvites: true };

  it("a guest's own open invitation (guest flag on): works with no link at all, in any club", () => {
    for (const club of [POOL_LINK, { poolInvites: false, poolLinkReady: false, guestInvites: true }, { poolInvites: true, poolLinkReady: false, guestInvites: true }]) {
      expect(guestCardInvite("requested", "guest", club)).toEqual({ state: "requested", linkReady: true });
      expect(guestCardInvite("available", "guest", club)).toEqual({ state: "available", linkReady: true });
    }
  });

  it("a guest's own open invitation with the guest flag off: no button (the tap would be refused)", () => {
    expect(guestCardInvite("requested", "guest", { ...POOL_LINK, guestInvites: false }).state).toBe("hidden");
    expect(guestCardInvite("available", "guest", { ...POOL_LINK, guestInvites: false }).state).toBe("hidden");
  });

  it("anything else follows the pool: greyed with the 'set up the link' note when the pool club has no link", () => {
    expect(guestCardInvite("available", null, POOL_LINK)).toEqual({ state: "available", linkReady: true });
    expect(guestCardInvite("requested", "pool", { ...POOL_LINK, poolLinkReady: false })).toEqual({ state: "requested", linkReady: false });
  });

  it("the pool's invitations with the pool switch off: no button (Invite to club, a pool request)", () => {
    const off = { poolInvites: false, poolLinkReady: false, guestInvites: true };
    expect(guestCardInvite("available", null, off).state).toBe("hidden");
    expect(guestCardInvite("requested", "pool", off).state).toBe("hidden");
  });

  it("states with no button pass through untouched", () => {
    const off = { poolInvites: false, poolLinkReady: false, guestInvites: false };
    for (const st of ["hidden", "invited", "approved", "handed-over", "link-sent", "declined", "unavailable"] as const) {
      expect(guestCardInvite(st, null, off).state).toBe(st);
    }
  });
});

describe("inviteQuestionAnswered: is his DM an answer to the group invite question? (typed reply, Kemal 8 Dec)", () => {
  const NOW = new Date("2026-12-09T12:00:00Z");
  const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000);
  const ask = (key: string, hoursAgo: number, quoted = false) => ({ key, sentAt: ago(hoursAgo), quoted });

  it("a plain reply answers the question when it is the newest message MatchTime sent him", () => {
    expect(inviteQuestionAnswered({ asks: [ask("a", 2)], quotedSomething: false, newestOtherDmAt: ago(5), now: NOW })).toEqual({ key: "a", quoted: false });
    expect(inviteQuestionAnswered({ asks: [ask("a", 2)], quotedSomething: false, newestOtherDmAt: null, now: NOW })).toEqual({ key: "a", quoted: false });
  });

  it("not when MatchTime sent him anything since (a game DM, a bench offer): that is what he may be answering", () => {
    expect(inviteQuestionAnswered({ asks: [ask("a", 5)], quotedSomething: false, newestOtherDmAt: ago(1), now: NOW })).toBeNull();
  });

  it("a swipe-reply to the question answers it, whatever came since", () => {
    expect(inviteQuestionAnswered({ asks: [ask("a", 30, true)], quotedSomething: true, newestOtherDmAt: ago(1), now: NOW })).toEqual({ key: "a", quoted: true });
  });

  it("a swipe-reply to anything else is never an answer", () => {
    expect(inviteQuestionAnswered({ asks: [ask("a", 2)], quotedSomething: true, newestOtherDmAt: null, now: NOW })).toBeNull();
  });

  it("two questions out (two clubs): a plain reply is for the newest one only", () => {
    expect(inviteQuestionAnswered({ asks: [ask("old", 20), ask("new", 3)], quotedSomething: false, newestOtherDmAt: ago(30), now: NOW })).toEqual({ key: "new", quoted: false });
    expect(inviteQuestionAnswered({ asks: [ask("old", 20, true), ask("new", 3)], quotedSomething: true, newestOtherDmAt: null, now: NOW })).toEqual({ key: "old", quoted: true });
  });

  it("a question older than the reply window is not read from a plain reply, or from a swipe-reply", () => {
    const days = GUEST_INVITE_REPLY_WINDOW_DAYS * 24;
    expect(inviteQuestionAnswered({ asks: [ask("a", days + 1)], quotedSomething: false, newestOtherDmAt: null, now: NOW })).toBeNull();
    expect(inviteQuestionAnswered({ asks: [ask("a", days + 1, true)], quotedSomething: true, newestOtherDmAt: null, now: NOW })).toBeNull();
    expect(inviteQuestionAnswered({ asks: [ask("a", days - 1)], quotedSomething: false, newestOtherDmAt: null, now: NOW })).toEqual({ key: "a", quoted: false });
  });

  it("no question out: nothing", () => {
    expect(inviteQuestionAnswered({ asks: [], quotedSomething: false, newestOtherDmAt: null, now: NOW })).toBeNull();
  });
});

describe("guestJoinAboutKey: the organisers' DM copy names its invitation", () => {
  it("round-trips, and nothing else parses", () => {
    expect(parseGuestJoinAboutKey(guestJoinAboutKey("inv_1"))).toBe("inv_1");
    expect(parseGuestJoinAboutKey("pairing:x:y")).toBeNull();
    expect(parseGuestJoinAboutKey(null)).toBeNull();
    expect(parseGuestJoinAboutKey(GUEST_JOIN_ABOUT_PREFIX)).toBeNull();
  });
});

// ── "Not now" (Kemal, 8 Dec 2026): asked again after his next game ──────
import { GUEST_INVITE_MAX_ASKS, guestAskBlocked, guestInviteLaterKey, guestAsksSoFar, type PastGuestInvitation } from "../guest-group-invite-rules";

describe("not now: asked again after his next game, at most three asks per club", () => {
  const SAID_LATER = new Date("2026-12-09T11:00:00Z");
  const later = (over: Partial<PastGuestInvitation> = {}): PastGuestInvitation => ({
    status: "declined",
    origin: "guest-after-game",
    matchId: "m1",
    declinedBy: "player",
    closedAt: SAID_LATER,
    later: true,
    ...over,
  });
  const NEXT = new Date("2026-12-15T20:00:00Z");
  const none = new Set<string>();

  it("the marker key names the invitation", () => {
    expect(guestInviteLaterKey("inv1")).toBe("guest-invite-later:inv1");
  });

  it("three asks at most", () => {
    expect(GUEST_INVITE_MAX_ASKS).toBe(3);
  });

  it("nothing before: not blocked", () => {
    expect(guestAskBlocked([], none, NEXT)).toBe(false);
  });

  it("a not now does not block a game played after he said it", () => {
    expect(guestAskBlocked([later()], none, NEXT)).toBe(false);
  });

  it("a not now still blocks the game it was about, and any game before he said it", () => {
    expect(guestAskBlocked([later()], none, new Date("2026-12-08T20:00:00Z"))).toBe(true);
    expect(guestAskBlocked([later()], none, new Date("2026-12-09T10:30:00Z"))).toBe(true);
  });

  it("a firm no, an open question, an accepted or withdrawn one: never again", () => {
    expect(guestAskBlocked([later({ later: false })], none, NEXT)).toBe(true);
    expect(guestAskBlocked([later({ status: "open", declinedBy: null, closedAt: null, later: false })], none, NEXT)).toBe(true);
    expect(guestAskBlocked([later({ status: "accepted", declinedBy: null })], none, NEXT)).toBe(true);
    expect(guestAskBlocked([later({ status: "withdrawn", declinedBy: null })], none, NEXT)).toBe(true);
  });

  it("a club's no, or a not now on another origin's question, never reopens", () => {
    expect(guestAskBlocked([later({ declinedBy: "club" })], none, NEXT)).toBe(true);
    expect(guestAskBlocked([later({ origin: "after-game" })], none, NEXT)).toBe(true);
  });

  it("two not nows: the third ask goes, and it is the last", () => {
    const two = [later({ matchId: "m1", closedAt: new Date("2026-12-02T11:00:00Z") }), later({ matchId: "m2" })];
    expect(guestAskBlocked(two, none, NEXT)).toBe(false);
    expect(guestAsksSoFar(two, none)).toBe(2);
    const three = [...two, later({ matchId: "m3", closedAt: new Date("2026-12-16T11:00:00Z") })];
    expect(guestAskBlocked(three, none, new Date("2026-12-22T20:00:00Z"))).toBe(true);
  });

  it("a question withdrawn because its game was not played is not counted", () => {
    const withdrawn = { status: "withdrawn", origin: "guest-after-game", matchId: "mx", declinedBy: null, closedAt: SAID_LATER, later: false };
    const two = [later({ matchId: "m1", closedAt: new Date("2026-12-02T11:00:00Z") }), later({ matchId: "m2" })];
    expect(guestAsksSoFar([...two, withdrawn], new Set(["mx"]))).toBe(2);
    expect(guestAskBlocked([...two, withdrawn], new Set(["mx"]), NEXT)).toBe(false);
  });
});

describe("taking back a not now (Kemal, 8 Dec 2026: within 24 hours)", () => {
  const SAID = new Date("2026-12-09T10:30:00Z");
  const row = (over: Record<string, unknown> = {}) => ({ status: "declined", declinedBy: "player", origin: GUEST_INVITE_ORIGIN, closedAt: SAID, later: true, ...over });
  const at = (h: number) => new Date(SAID.getTime() + h * 3600_000);

  it("is 24 hours", () => expect(GUEST_INVITE_TAKE_BACK_HOURS).toBe(24));
  it("open for his own not now, up to 24 hours after he said it", () => {
    expect(laterTakeBackOpen(row(), at(0.1))).toBe(true);
    expect(laterTakeBackOpen(row(), at(24))).toBe(true);
    expect(laterTakeBackOpen(row(), at(24.01))).toBe(false);
  });
  it("never for a firm no, a club's no, another origin, an open question or a closing time in the future", () => {
    expect(laterTakeBackOpen(row({ later: false }), at(1))).toBe(false);
    expect(laterTakeBackOpen(row({ declinedBy: "club" }), at(1))).toBe(false);
    expect(laterTakeBackOpen(row({ origin: "after-game" }), at(1))).toBe(false);
    expect(laterTakeBackOpen(row({ status: "open" }), at(1))).toBe(false);
    expect(laterTakeBackOpen(row({ closedAt: null }), at(1))).toBe(false);
    expect(laterTakeBackOpen(row(), at(-1))).toBe(false);
  });
});

// ── The pool's own club invitation answered in words (T-typed-yes, 10 Dec
//    2026: Liam typed "Yes" to the after-game question and nothing happened) ──

describe("which club invitation questions a typed answer may answer", () => {
  it("the pool's after-game and organiser questions always; the guest's only with its flow on", () => {
    expect([...typedReplyOrigins(true)].sort()).toEqual(["after-game", "guest-after-game", "organiser"]);
    expect([...typedReplyOrigins(false)].sort()).toEqual(["after-game", "organiser"]);
  });
  it("the question and the daily reminder are both the question; MatchTime's own reply line is not", () => {
    expect([...TYPED_QUESTION_PURPOSES].sort()).toEqual(["club-invite-ask", "club-invite-reminder"]);
  });
});

describe("what a typed reading does, by the invitation's origin", () => {
  it("yes is Join and no is No thanks on every question", () => {
    for (const origin of ["guest-after-game", "after-game", "organiser"]) {
      expect(typedPlayerAnswer(origin, "yes")).toBe("join");
      expect(typedPlayerAnswer(origin, "no")).toBe("no");
    }
  });
  it("'not now' is the guest's Not now; the pool's questions have no Not now, so it changes nothing there", () => {
    expect(typedPlayerAnswer("guest-after-game", "later")).toBe("later");
    expect(typedPlayerAnswer("after-game", "later")).toBeNull();
    expect(typedPlayerAnswer("organiser", "later")).toBeNull();
  });
});

describe("the one line back after a typed answer", () => {
  it("the guest's lines as before", () => {
    expect(typedAnswerLine({ origin: "guest-after-game", result: "waiting-club", firmNo: false })).toBe("reply_yes_waiting");
    expect(typedAnswerLine({ origin: "guest-after-game", result: "declined", firmNo: false })).toBe("reply_no");
    expect(typedAnswerLine({ origin: "guest-after-game", result: "declined", firmNo: true })).toBe("reply_no_firm");
    expect(typedAnswerLine({ origin: "guest-after-game", result: "later", firmNo: false })).toBe("reply_later");
    expect(typedAnswerLine({ origin: "guest-after-game", result: "later-last", firmNo: false })).toBe("reply_later_last");
    expect(typedAnswerLine({ origin: "guest-after-game", result: "link-sent", firmNo: false })).toBeNull();
    expect(typedAnswerLine({ origin: "guest-after-game", result: "passed-on", firmNo: false })).toBeNull();
  });
  it("the pool's after-game question: he played, the organisers are asked on his yes", () => {
    expect(typedAnswerLine({ origin: "after-game", result: "waiting-club", firmNo: false })).toBe("reply_yes_waiting");
    expect(typedAnswerLine({ origin: "after-game", result: "declined", firmNo: false })).toBe("reply_no");
    expect(typedAnswerLine({ origin: "after-game", result: "link-sent", firmNo: false })).toBeNull();
  });
  it("an organiser's Invite to club: the club already said yes, and he may never have played", () => {
    expect(typedAnswerLine({ origin: "organiser", result: "link-sent", firmNo: false })).toBeNull();
    expect(typedAnswerLine({ origin: "organiser", result: "waiting-club", firmNo: false })).toBe("reply_yes_link_soon");
    expect(typedAnswerLine({ origin: "organiser", result: "declined", firmNo: false })).toBe("reply_no_invited");
  });
});
