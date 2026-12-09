/**
 * A CLUB INVITATION'S LIFE (local player pool L8, 2026-10-24). PURE.
 *
 * Approved spec, "Joining the group" and "Guest players in the app": after
 * a game both sides are asked; only on BOTH yeses does the guest get the
 * group's invite link. An organiser's "Invite to club" tap counts as the
 * club's yes. One row per invitation (`ClubInvitation`, L1 decision #9),
 * one open per club and person (partial unique index).
 *
 * THE ORDER (decision L8.1). After a game the GUEST is asked first, and the
 * organisers only once he said yes: they are never asked about someone who
 * does not want to join, and he never learns of a "no" to a question he
 * did not ask. Either order ends the same way: whichever yes comes second
 * sends the link (`send-link`).
 *
 * Effects are what the I/O half (`club-invitation.ts`) does after writing
 * the patch:
 *   send-link             the link goes to him (both said yes)
 *   tell-club-wants-join  the organisers hear he wants to join (his yes
 *                         came first)
 *   tell-guest-closed     he said yes and the club said no or never
 *                         answered: one kind line, no reason given
 */
import type { ClubInvitationOrigin } from "./vocab";
import { inQuietHours, type QuietHours } from "../message-hours";

export const CLUB_INVITE_RULES = Object.freeze({
  /** The after-game question goes this long after the game ends. */
  afterGameDelayMins: 60,
  /** No after-game question once this long has passed since the game
   *  ended (a sweep that was down never sends a stale one). */
  afterGameWindowHours: 36,
  /** Once he said yes, the club has this long to answer; then the
   *  invitation is withdrawn and he is told once. */
  clubAnswerDays: 7,
  /** After his "No thanks", the club's Invite button is greyed this long. */
  playerDeclineCooldownDays: 30,
  /** Once both said yes, the card says "invite link sent" this long (or
   *  until he joins). */
  linkSentShownDays: 30,
});

const DAY_MS = 86_400_000;

export interface InvitationFacts {
  status: string;
  origin: string;
  clubYesAt: Date | null;
  playerYesAt: Date | null;
  declinedBy: string | null;
  closedAt: Date | null;
  createdAt: Date;
  /** When the link DM was queued; null while none has gone (no source yet). */
  linkSentAt?: Date | null;
  /** A guest's invitation: when his number went to the organisers instead
   *  of a link (review of 2c0fab5a, 4). Absent: never. */
  handedOverAt?: Date | null;
}

export type InvitationEvent =
  | { kind: "player-yes"; at: Date }
  | { kind: "player-no"; at: Date }
  | { kind: "club-yes"; at: Date; byUserId: string }
  | { kind: "club-no"; at: Date; byUserId: string }
  | { kind: "club-silent"; at: Date; byUserId?: string };

export type InvitationEffect = "send-link" | "tell-club-wants-join" | "tell-guest-closed";

export interface InvitationPatch {
  status?: "accepted" | "declined" | "withdrawn";
  clubYesAt?: Date;
  clubYesById?: string;
  playerYesAt?: Date;
  declinedBy?: "club" | "player";
  closedAt?: Date;
}

export type InvitationStep =
  | { ok: true; patch: InvitationPatch; effects: InvitationEffect[] }
  | { ok: false; reason: "closed" | "already-answered" | "not-due" };

export function invitationStep(inv: InvitationFacts, ev: InvitationEvent): InvitationStep {
  if (inv.status !== "open") return { ok: false, reason: "closed" };
  switch (ev.kind) {
    case "player-yes":
      if (inv.playerYesAt) return { ok: false, reason: "already-answered" };
      return inv.clubYesAt
        ? { ok: true, patch: { playerYesAt: ev.at, status: "accepted", closedAt: ev.at }, effects: ["send-link"] }
        : { ok: true, patch: { playerYesAt: ev.at }, effects: ["tell-club-wants-join"] };
    case "player-no":
      return { ok: true, patch: { status: "declined", declinedBy: "player", closedAt: ev.at }, effects: [] };
    case "club-yes":
      if (inv.clubYesAt) return { ok: false, reason: "already-answered" };
      return inv.playerYesAt
        ? { ok: true, patch: { clubYesAt: ev.at, clubYesById: ev.byUserId, status: "accepted", closedAt: ev.at }, effects: ["send-link"] }
        : { ok: true, patch: { clubYesAt: ev.at, clubYesById: ev.byUserId }, effects: [] };
    case "club-no":
      return {
        ok: true,
        patch: { status: "declined", declinedBy: "club", closedAt: ev.at, clubYesById: ev.byUserId },
        effects: inv.playerYesAt ? ["tell-guest-closed"] : [],
      };
    case "club-silent": {
      // Only an invitation waiting on the CLUB expires: his own answer is
      // never chased and never times out (spec: it stays until answered).
      if (!inv.playerYesAt || inv.clubYesAt) return { ok: false, reason: "not-due" };
      if (ev.at.getTime() - inv.playerYesAt.getTime() < CLUB_INVITE_RULES.clubAnswerDays * DAY_MS) return { ok: false, reason: "not-due" };
      return { ok: true, patch: { status: "withdrawn", closedAt: ev.at }, effects: ["tell-guest-closed"] };
    }
  }
}

/** The moment an invitation waiting on the club is withdrawn. */
export function clubSilentBefore(now: Date): Date {
  return new Date(now.getTime() - CLUB_INVITE_RULES.clubAnswerDays * DAY_MS);
}

// ── After the game ─────────────────────────────────────────────────────

export type AfterGameSkip =
  | "too-soon"
  | "too-late"
  | "quiet-hours"
  | "not-played"
  | "in-group"
  | "stopped"
  | "blocked"
  | "no-phone"
  | "asked-before";

/**
 * Is he in the club's WhatsApp group? THE GATE of the joining questions
 * (Kemal, 8 Dec 2026: a player who played is asked whether he wants to join
 * the club's WhatsApp group), not whether he is a member: an organiser's
 * "Add to club" can make a guest an ordinary member who was never added to
 * the group (Liam, Sutton FC, 8 Dec 2026), and he must still be asked.
 *
 * In the group: a live membership (`leftAt` null) that MatchTime has seen
 * in the group (`lastSeenInGroupAt`, the participant sweep or his own group
 * message, `group-membership-gate.ts`). Never seen, or left: not in it.
 * (pure)
 */
export function inClubGroup(m: { leftAt: Date | null; lastSeenInGroupAt: Date | null } | null | undefined): boolean {
  return !!m && m.leftAt === null && m.lastSeenInGroupAt !== null;
}

export function afterGameAskDue(c: {
  match: { kickoff: Date; durationMins: number; status: string };
  /** His result for the game as the joining questions read it
   *  (`guest-report.ts` `invitationResult`). */
  result: string | null;
  /** In the club's WhatsApp group already (`inClubGroup`). */
  inGroup: boolean;
  /** "none" (a partner guest), "deleted", or his pool profile's status. */
  pool: string;
  hasPhone: boolean;
  /** This club asked him after a game before (any invitation, any status). */
  askedBefore: boolean;
  /** This club blocked him (slice L7). */
  blocked?: boolean;
  /** The club's quiet hours (`message-hours.ts`): a question due inside
   *  them waits until they end. Absent: none. */
  quiet?: QuietHours;
  now: Date;
}): { due: true } | { due: false; why: AfterGameSkip } {
  if (c.result !== "played") return { due: false, why: "not-played" };
  if (c.inGroup) return { due: false, why: "in-group" };
  if (c.pool === "stopped" || c.pool === "deleted") return { due: false, why: "stopped" };
  if (c.blocked) return { due: false, why: "blocked" };
  if (!c.hasPhone) return { due: false, why: "no-phone" };
  if (c.askedBefore) return { due: false, why: "asked-before" };
  const end = c.match.kickoff.getTime() + c.match.durationMins * 60_000;
  const now = c.now.getTime();
  if (now < end + CLUB_INVITE_RULES.afterGameDelayMins * 60_000) return { due: false, why: "too-soon" };
  if (now > end + CLUB_INVITE_RULES.afterGameWindowHours * 3600_000) return { due: false, why: "too-late" };
  if (c.quiet && inQuietHours(c.now, c.quiet)) return { due: false, why: "quiet-hours" };
  return { due: true };
}

// ── The reminder (T562, Kemal 9 Dec 2026) ──────────────────────────────

/**
 * A player asked to join a club's group who has not answered gets a
 * reminder DM every 24 hours, at most 7, then nothing more. Only the pool's
 * after-game question and the organiser's Invite to club: a guest's
 * question (`guest-after-game`) is asked again after his next game instead.
 */
export const INVITE_REMINDER_RULES = Object.freeze({
  /** Reminder n is due at the ask's sent time + n times this. */
  everyHours: 24,
  /** Then nothing more. */
  max: 7,
  /** A held or late reminder never brings the next one closer than this. */
  minGapHours: 23,
});

/** The origins that are reminded. */
export const REMINDED_ORIGINS = ["after-game", "organiser"] as const satisfies readonly ClubInvitationOrigin[];

export type InviteReminderSkip =
  | "origin"
  | "closed"
  | "answered"
  | "max-sent"
  | "in-group"
  | "stopped"
  | "blocked"
  | "no-phone"
  | "ask-not-sent"
  | "too-soon"
  | "too-late"
  | "quiet-hours";

/** His pool states that stop the reminders: consent withdrawn (stopped,
 *  deleted) or a break he is on (paused). */
const REMINDER_STOPPING_POOL: ReadonlySet<string> = new Set(["stopped", "deleted", "paused"]);

/**
 * Is a reminder due now, and which one? At most one per call: a sweep that
 * was down sends the next reminder only, and the one after waits its 24
 * hours from the ask and 23 from this one. (pure)
 */
export function inviteReminderDue(c: {
  origin: string;
  status: string;
  playerYesAt: Date | null;
  /** When the ask DM went (its PlatformJob's `sentAt`); null while it has not. */
  askSentAt: Date | null;
  remindersSent: number;
  lastRemindedAt: Date | null;
  /** In the club's WhatsApp group already (`inClubGroup`). */
  inGroup: boolean;
  /** "none" (no profile, a partner guest), "deleted", or his pool profile's status. */
  pool: string;
  blocked?: boolean;
  hasPhone: boolean;
  quiet?: QuietHours;
  now: Date;
}): { due: true; n: number } | { due: false; why: InviteReminderSkip } {
  if (!(REMINDED_ORIGINS as readonly string[]).includes(c.origin)) return { due: false, why: "origin" };
  if (c.status !== "open") return { due: false, why: "closed" };
  if (c.playerYesAt) return { due: false, why: "answered" };
  if (c.remindersSent >= INVITE_REMINDER_RULES.max) return { due: false, why: "max-sent" };
  if (c.inGroup) return { due: false, why: "in-group" };
  if (REMINDER_STOPPING_POOL.has(c.pool)) return { due: false, why: "stopped" };
  if (c.blocked) return { due: false, why: "blocked" };
  if (!c.hasPhone) return { due: false, why: "no-phone" };
  return inviteReminderTimingDue(c);
}

/**
 * The timing half of `inviteReminderDue`, on the invitation's own facts
 * only: the sweep runs it first and reads nothing about the player unless
 * it passes, so a poll with nothing due stays cheap. (pure)
 */
export function inviteReminderTimingDue(c: {
  askSentAt: Date | null;
  remindersSent: number;
  lastRemindedAt: Date | null;
  quiet?: QuietHours;
  now: Date;
}): { due: true; n: number } | { due: false; why: InviteReminderSkip } {
  if (c.remindersSent >= INVITE_REMINDER_RULES.max) return { due: false, why: "max-sent" };
  if (!c.askSentAt) return { due: false, why: "ask-not-sent" };
  const n = c.remindersSent + 1;
  const now = c.now.getTime();
  if (now < c.askSentAt.getTime() + n * INVITE_REMINDER_RULES.everyHours * 3600_000) return { due: false, why: "too-soon" };
  // The reminding week is over (a day's grace for a held or late one): an
  // ask from long ago is never chased with a fresh week of reminders.
  if (now > c.askSentAt.getTime() + (INVITE_REMINDER_RULES.max + 1) * INVITE_REMINDER_RULES.everyHours * 3600_000) return { due: false, why: "too-late" };
  if (c.lastRemindedAt && now < c.lastRemindedAt.getTime() + INVITE_REMINDER_RULES.minGapHours * 3600_000) return { due: false, why: "too-soon" };
  if (c.quiet && inQuietHours(c.now, c.quiet)) return { due: false, why: "quiet-hours" };
  return { due: true, n };
}

/** The oldest ask a reminder can still be due for: the last reminder is due
 *  7 days after it, plus room for quiet hours and a sweep that was down. */
export function inviteReminderAskedSince(now: Date): Date {
  return new Date(now.getTime() - (INVITE_REMINDER_RULES.max + 2) * DAY_MS);
}

/** The widest kickoff range a due after-game question can come from. */
export function afterGameKickoffRange(now: Date, maxDurationMins = 24 * 60): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - CLUB_INVITE_RULES.afterGameWindowHours * 3600_000 - maxDurationMins * 60_000),
    to: new Date(now.getTime() - CLUB_INVITE_RULES.afterGameDelayMins * 60_000),
  };
}

// ── The card ───────────────────────────────────────────────────────────

/**
 *   none       nothing open (and no recent no thanks)
 *   asked      asked after the game, nobody answered yet
 *   club-yes   the club said yes, waiting for him
 *   player-yes he wants to join, waiting for the club
 *   approved   both said yes, no link has gone yet (no link source):
 *              waiting for the group link, however long (review M1)
 *   accepted   both said yes, the link went; he has not joined yet
 *   declined   he said no thanks lately
 */
export type InvitationView = "none" | "asked" | "club-yes" | "player-yes" | "approved" | "handed-over" | "accepted" | "declined";

export function invitationView(rows: readonly InvitationFacts[], now: Date): InvitationView {
  const openRow = rows.find((r) => r.status === "open");
  if (openRow) return openRow.clubYesAt ? "club-yes" : openRow.playerYesAt ? "player-yes" : "asked";
  // Both yeses, no link: his number went to the organisers (they add him),
  // or he is waiting for the group's link.
  if (rows.some((r) => r.status === "accepted" && !r.linkSentAt && r.handedOverAt)) return "handed-over";
  if (rows.some((r) => r.status === "accepted" && !r.linkSentAt)) return "approved";
  const sentWithin = (r: InvitationFacts) => !!r.linkSentAt && now.getTime() - r.linkSentAt.getTime() < CLUB_INVITE_RULES.linkSentShownDays * DAY_MS;
  if (rows.some((r) => r.status === "accepted" && sentWithin(r))) return "accepted";
  const cooldown = CLUB_INVITE_RULES.playerDeclineCooldownDays * DAY_MS;
  const recentNo = rows.some((r) => r.status === "declined" && r.declinedBy === "player" && r.closedAt && now.getTime() - r.closedAt.getTime() < cooldown);
  return recentNo ? "declined" : "none";
}

/**
 * Does an existing invitation stop the after-game question to the same
 * player from the same club? Every one does, except an after-game question
 * (the pool's, or a guest's, review of 2c0fab5a, 5)
 * WITHDRAWN because its game was marked as not played (review of #437, 6):
 * the player never had a game to be asked after, so his next one may ask.
 * `notPlayedMatchIds` are the matches with the not-played record
 * (`match-cancel.ts` `notPlayedKey`), which is what tells that withdrawal
 * from any other.
 */
export function blocksAfterGameAsk(
  inv: { status: string; origin: string; matchId: string | null },
  notPlayedMatchIds: ReadonlySet<string>,
): boolean {
  return !(inv.status === "withdrawn" && isAfterGameOrigin(inv.origin) && inv.matchId !== null && notPlayedMatchIds.has(inv.matchId));
}

/** The origins asked after a game, withdrawn when it is marked as not
 *  played (`match-cancel.ts`): the pool's question and the guest's. */
export const AFTER_GAME_ORIGINS = ["after-game", "guest-after-game"] as const satisfies readonly ClubInvitationOrigin[];

function isAfterGameOrigin(origin: string): boolean {
  return (AFTER_GAME_ORIGINS as readonly string[]).includes(origin);
}
