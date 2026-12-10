/**
 * BRINGING A GUEST WHO PLAYED INTO THE CLUB'S GROUP: THE RULES (Kemal,
 * 8 Dec 2026). PURE.
 *
 * Kemal: "he needs to say yes, but then we need to ask the group as well
 * whether they want to invite him. Only if both parties agree, then an
 * invite needs to be sent to him."
 *
 * A guest (a guest membership for a match: a partner club's player, a pool
 * player, a friend or an organiser's guest) who PLAYED is not in the club's
 * WhatsApp group. The morning after, MatchTime asks him ONCE per club
 * whether he would like to join it. On his yes the organisers are asked; on
 * theirs he gets the group's invite link (or, when MatchTime cannot get the
 * link, the organisers are given his number to add him themselves).
 *
 * It is the pool's joining flow (L8, `club-invitation.ts`, one
 * `ClubInvitation` row per invitation) with its own origin,
 * `guest-after-game`, which differs from L8's after-game question in four
 * ways only:
 *   - every guest, not only pool guests, and any club with a WhatsApp
 *     group, not only pool clubs; switched by GUEST_GROUP_INVITE_ENABLED,
 *     not the pool's switches;
 *   - asked the morning after (10:00 to 21:00 London on the day after the
 *     kickoff's London date), not an hour after the game;
 *   - the guest is never told a no: no closing DM when the organisers say
 *     no or never answer (Kemal: "tell nobody anything hurtful");
 *   - no link to send: the organisers get his name and number to add him,
 *     and he is told it has been passed on.
 * Everything else is L8's: the order (his yes first), the state machine
 * (`club-invitation-rules.ts`), the HQ YES (`pool-ask-words.ts`), the link
 * (the Pi's `groupInviteCode` or a pasted link) and the adoption when he
 * joins (`adoptGuestWhoJoined`, group-join).
 */
import { formatLondon, londonDateTimeToUtc } from "../london-time";
import { blocksAfterGameAsk, REMINDED_ORIGINS } from "./club-invitation-rules";
import type { InviteToClubState } from "./club-invite";
import type { ClubInvitationOrigin } from "./vocab";

export const GUEST_INVITE_ORIGIN = "guest-after-game" as const satisfies ClubInvitationOrigin;

export function isGuestInviteOrigin(origin: string | null | undefined): boolean {
  return origin === GUEST_INVITE_ORIGIN;
}

/** The question's window, London time, on the day after the game. */
export const GUEST_INVITE_ASK_FROM = "10:00";
export const GUEST_INVITE_ASK_UNTIL = "21:00";

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/** The London date after `day` ("yyyy-MM-dd"), DST-safe (noon arithmetic). */
function nextLondonDay(day: string): string {
  const [y, mo, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d, 12) + DAY_MS).toISOString().slice(0, 10);
}

/** 10:00 to 21:00 London on the day after the kickoff's London date. */
export function guestInviteAskWindow(kickoff: Date): { from: Date; until: Date } {
  const day = nextLondonDay(formatLondon(kickoff, "yyyy-MM-dd"));
  return { from: londonDateTimeToUtc(day, GUEST_INVITE_ASK_FROM), until: londonDateTimeToUtc(day, GUEST_INVITE_ASK_UNTIL) };
}

/** Every kickoff whose window can be open at `now`: from 00:00 two London
 *  days back to late yesterday. Generous on both ends (the DST hour). */
export function guestInviteKickoffRange(now: Date): { from: Date; to: Date } {
  return { from: new Date(now.getTime() - 48 * HOUR_MS), to: new Date(now.getTime() - 8 * HOUR_MS) };
}

export type GuestInviteSkip =
  | "not-played"
  | "in-group"
  | "opted-out"
  | "stopped"
  | "blocked"
  | "no-phone"
  | "no-group"
  | "asked-before"
  | "too-soon"
  | "too-late";

export function guestInviteAskDue(c: {
  match: { kickoff: Date; durationMins: number; status: string };
  /** His result for the game as the joining questions read it
   *  (`guest-report.ts` `invitationResult`). */
  result: string | null;
  /** In the club's WhatsApp group already (`club-invitation-rules.ts`
   *  `inClubGroup`): the gate is the group, not membership (Kemal, 8 Dec 2026). */
  inGroup: boolean;
  /** "none" (no pool profile), "deleted", or his pool profile's status. */
  pool: string;
  hasPhone: boolean;
  /** This club asked him before (any invitation, any origin, any answer). */
  askedBefore: boolean;
  /** This club blocked him (pool slice L7). */
  blocked?: boolean;
  /** He switched off match DMs (on his guest row, or his home club's row). */
  optedOut: boolean;
  /** The club has a WhatsApp group to invite him to. */
  hasGroup: boolean;
  now: Date;
}): { due: true } | { due: false; why: GuestInviteSkip } {
  if (c.result !== "played") return { due: false, why: "not-played" };
  if (c.inGroup) return { due: false, why: "in-group" };
  if (c.optedOut) return { due: false, why: "opted-out" };
  if (c.pool === "stopped" || c.pool === "deleted") return { due: false, why: "stopped" };
  if (c.blocked) return { due: false, why: "blocked" };
  if (!c.hasPhone) return { due: false, why: "no-phone" };
  if (!c.hasGroup) return { due: false, why: "no-group" };
  if (c.askedBefore) return { due: false, why: "asked-before" };
  const w = guestInviteAskWindow(c.match.kickoff);
  const now = c.now.getTime();
  if (now < w.from.getTime()) return { due: false, why: "too-soon" };
  if (now >= w.until.getTime()) return { due: false, why: "too-late" };
  return { due: true };
}

/**
 * The guest card's invite button, per guest (review of 2c0fab5a, 6): never
 * a button that only fails.
 *
 *   his open invitation is a guest's own (`openOrigin` "guest"): answered on
 *     the guest switch (`answerAsClub`), in any club, and it needs no link
 *     (no link: his number goes to the organisers). With the switch off the
 *     tap is refused, so no button.
 *   anything else (Invite to club, a pool request): the pool's rule. With
 *     the pool off for the club, no button; on, greyed with the "set up the
 *     group link" note while the club has no link source.
 *
 * States with no button (invited, approved, handed-over, link-sent) and the
 * greyed ones (declined, unavailable) pass through.
 */
export function guestCardInvite(
  state: InviteToClubState,
  openOrigin: "guest" | "pool" | null,
  club: { poolInvites: boolean; poolLinkReady: boolean; guestInvites: boolean },
): { state: InviteToClubState; linkReady: boolean } {
  const actionable = state === "available" || state === "requested";
  if (!actionable) return { state, linkReady: true };
  if (openOrigin === "guest") return club.guestInvites ? { state, linkReady: true } : { state: "hidden", linkReady: true };
  if (!club.poolInvites) return { state: "hidden", linkReady: true };
  return { state, linkReady: club.poolLinkReady };
}

// ── The question answered in words (Kemal, 8 Dec 2026: "typed yes should
//    be allowed") ─────────────────────────────────────────────────────────

/** A reply in words is read for this long after the question went (the
 *  club's own answer window, `CLUB_INVITE_RULES.clubAnswerDays`). After it,
 *  his page and the card still take an answer. */
export const GUEST_INVITE_REPLY_WINDOW_DAYS = 7;

/**
 * The DM copies of the organisers' "wants to join" question carry this as
 * `BotJob.aboutKey` (as the pairing notice carries `pairing:`), so a reply,
 * a swipe-reply above all, finds its invitation by the message, never by
 * his words.
 */
export const GUEST_JOIN_ABOUT_PREFIX = "guest-join:";

export function guestJoinAboutKey(invitationId: string): string {
  return `${GUEST_JOIN_ABOUT_PREFIX}${invitationId}`;
}

export function parseGuestJoinAboutKey(key: string | null | undefined): string | null {
  if (!key || !key.startsWith(GUEST_JOIN_ABOUT_PREFIX)) return null;
  const id = key.slice(GUEST_JOIN_ABOUT_PREFIX.length);
  return id ? id : null;
}

/**
 * Which group invite question, if any, a DM may answer: a fact about the
 * conversation, never a reading of his words (`dm-answering.ts`'s rule,
 * widened to every MatchTime DM, the platform's included).
 *
 *   a swipe-reply: the question it quotes, else none (he is answering
 *     something else);
 *   a plain message: the newest question, only when nothing MatchTime sent
 *     him since (a game reminder, a bench offer, a pool offer) can be what
 *     he is answering.
 *
 * Each `asks` entry is one question that went to his number and is still
 * open, with `quoted` set when his DM swipe-replies to it. Questions older
 * than the reply window are never read. (pure)
 */
export function inviteQuestionAnswered(a: {
  asks: ReadonlyArray<{ key: string; sentAt: Date; quoted: boolean }>;
  /** His DM swipe-replies to some message (any). */
  quotedSomething: boolean;
  /** The newest DM MatchTime sent him that is not one of `asks`. */
  newestOtherDmAt: Date | null;
  now: Date;
}): { key: string; quoted: boolean } | null {
  const from = a.now.getTime() - GUEST_INVITE_REPLY_WINDOW_DAYS * DAY_MS;
  const live = a.asks.filter((x) => x.sentAt.getTime() >= from && x.sentAt.getTime() <= a.now.getTime());
  if (a.quotedSomething) {
    const hit = live.find((x) => x.quoted);
    return hit ? { key: hit.key, quoted: true } : null;
  }
  const newest = [...live].sort((x, y) => y.sentAt.getTime() - x.sentAt.getTime())[0];
  if (!newest) return null;
  if (a.newestOtherDmAt && a.newestOtherDmAt.getTime() > newest.sentAt.getTime()) return null;
  return { key: newest.key, quoted: false };
}

// ── The pool's own club invitation, answered in words too (10 Dec 2026:
//    Liam typed "Yes" to Sutton FC's after-game question and its reminder,
//    and nothing happened) ──────────────────────────────────────────────

/**
 * The questions a typed answer may answer, by the invitation's origin: the
 * pool's after-game question always (the DM itself says "answer here" and
 * his page takes the answer whatever the switches), the guest's question
 * only with its own flow on. NOT an organiser's Invite to club (review of
 * 40faf6e8): the club already said yes, so his yes sends the link at once,
 * and the reader's prompt (a guest who played; a wrong yes is cheap because
 * the other side must still agree) does not hold for it. (pure)
 */
export const POOL_TYPED_ORIGIN = "after-game" as const satisfies (typeof REMINDED_ORIGINS)[number];

export function typedReplyOrigins(guestFlowOn: boolean): readonly string[] {
  return guestFlowOn ? [GUEST_INVITE_ORIGIN, POOL_TYPED_ORIGIN] : [POOL_TYPED_ORIGIN];
}

/** The DMs that ARE the question: the first ask and the daily reminder
 *  (T562). MatchTime's own reply line (`club-invite-reply`) is not one. */
export const TYPED_QUESTION_PURPOSES = ["club-invite-ask", "club-invite-reminder"] as const;

/**
 * What a clear reading does: the tap it stands for on My invitations. Only
 * the guest's question has a Not now; the pool's questions have Join and
 * No thanks only, so a "not now" there is no tap at all (null: nothing
 * changes, the DM carries on, the question stays open). (pure)
 */
export function typedPlayerAnswer(origin: string, answer: "yes" | "no" | "later"): "join" | "no" | "later" | null {
  if (answer === "yes") return "join";
  if (answer === "no") return "no";
  return isGuestInviteOrigin(origin) ? "later" : null;
}

export type TypedAnswerLineKey = "reply_yes_waiting" | "reply_no" | "reply_no_firm" | "reply_later" | "reply_later_last";

/**
 * His one line back (`guest-group-invite` copy), the same for the guest's
 * question and the pool's after-game question (he played, and on his yes
 * the organisers are asked), or null when the link (or "passed on") is
 * already on its way. (pure)
 */
export function typedAnswerLine(a: { origin: string; result: string; firmNo: boolean }): TypedAnswerLineKey | null {
  if (a.result === "waiting-club") return "reply_yes_waiting";
  if (a.result === "declined") return a.firmNo ? "reply_no_firm" : "reply_no";
  if (a.result === "later") return "reply_later";
  if (a.result === "later-last") return "reply_later_last";
  return null;
}

// ── "Not now" (Kemal, 8 Dec 2026: a guest who says "not now" should be
//    asked again after his next game; a firm no stays never-again) ───────

/**
 * His "not now" closes the invitation as a decline (`declinedBy` "player",
 * so the organisers' card and every other reader see exactly what a no
 * shows) and leaves this marker, a `SentNotification` key, written in the
 * same transaction as the decline. The marker is what tells "not now" from
 * a firm no; no column changes.
 */
export const GUEST_INVITE_LATER_PREFIX = "guest-invite-later:";
export const GUEST_INVITE_LATER_KIND = "guest-invite-later";

export function guestInviteLaterKey(invitationId: string): string {
  return `${GUEST_INVITE_LATER_PREFIX}${invitationId}`;
}

/** At most this many asks per person per club, whatever he answered: after
 *  two "not now" answers the third ask is the last. */
export const GUEST_INVITE_MAX_ASKS = 3;

/** One earlier invitation of this club for him, with its "not now" marker. */
export interface PastGuestInvitation {
  status: string;
  origin: string;
  matchId: string | null;
  declinedBy: string | null;
  closedAt: Date | null;
  /** His answer was "not now" (`guestInviteLaterKey` exists). */
  later: boolean;
}

/** The asks that count: every invitation that stops an after-game ask
 *  (`blocksAfterGameAsk`: all but one withdrawn for a game not played). (pure) */
export function guestAsksSoFar(past: ReadonlyArray<{ status: string; origin: string; matchId: string | null }>, notPlayedMatchIds: ReadonlySet<string>): number {
  return past.filter((i) => blocksAfterGameAsk(i, notPlayedMatchIds)).length;
}

/** A guest's own "not now", which a game played after he said it reopens. */
function reopenedBy(i: PastGuestInvitation, kickoff: Date): boolean {
  return (
    i.later &&
    i.status === "declined" &&
    i.declinedBy === "player" &&
    isGuestInviteOrigin(i.origin) &&
    !!i.closedAt &&
    kickoff.getTime() > i.closedAt.getTime()
  );
}

/**
 * Does the club's history with him stop the guest question after a game
 * kicking off at `kickoff`? Never asked again after a firm no, an open or
 * answered question, or anything else; a "not now" stops it only for games
 * up to the moment he said it (so the next game he plays after that asks
 * again, a later game than the one the question was about); and never more
 * than `GUEST_INVITE_MAX_ASKS` asks in all. (pure)
 */
export function guestAskBlocked(past: readonly PastGuestInvitation[], notPlayedMatchIds: ReadonlySet<string>, kickoff: Date): boolean {
  const counted = past.filter((i) => blocksAfterGameAsk(i, notPlayedMatchIds));
  if (counted.length >= GUEST_INVITE_MAX_ASKS) return true;
  return counted.some((i) => !reopenedBy(i, kickoff));
}

// ── Taking back a "not now" (Kemal, 8 Dec 2026: "actually no" or "actually
//    yes" within 24 hours) ────────────────────────────────────────────────

/** For this long after his "not now" a reply in words may take it back: a
 *  no makes it a firm no (the marker removed), a yes reopens it as his yes. */
export const GUEST_INVITE_TAKE_BACK_HOURS = 24;

/**
 * May his "not now" on this invitation still be taken back at `now`? Only
 * his own "not now" on a guest's question (declined by him, the marker
 * still there), up to `GUEST_INVITE_TAKE_BACK_HOURS` after he said it.
 * (pure)
 */
export function laterTakeBackOpen(
  i: { status: string; declinedBy: string | null; origin: string | null; closedAt: Date | null; later: boolean },
  now: Date,
): boolean {
  if (!i.later || i.status !== "declined" || i.declinedBy !== "player" || !isGuestInviteOrigin(i.origin) || !i.closedAt) return false;
  const since = now.getTime() - i.closedAt.getTime();
  return since >= 0 && since <= GUEST_INVITE_TAKE_BACK_HOURS * HOUR_MS;
}
