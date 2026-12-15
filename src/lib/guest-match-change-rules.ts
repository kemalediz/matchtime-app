/**
 * A GUEST'S GAME CHANGED (Kemal approved the wording, 14 Dec 2026 22:11,
 * T620). PURE: no database, no clock of its own. The I/O is
 * `guest-match-change.ts`.
 *
 * A guest is not in the club's group, so he never sees the group's post
 * that his game is now 5-a-side, or kicks off at 21:15. When a game's
 * FORMAT (players a side) or KICKOFF changes before kickoff, each guest
 * whose place did not move gets one DM:
 *
 *   still CONFIRMED   "You're still in ✅" and the booking confirmation's
 *                     arrive line;
 *   still on BENCH    "You're still on the bench ...".
 *
 * A guest the change moved (to the bench, out, or up from the bench) gets
 * nothing from here: the change's own path decides what he hears.
 *
 * The format is named by players a side ("5-a-side", "5'e 5", the
 * self-join size words `sj_per_side_option`), not the sport's full name
 * ("Football 5-a-side") the group's switch post uses.
 */
import { guestMatchChangeCopy } from "./i18n/guest-match-change";
import { bookingConfirmCopy } from "./i18n/booking-confirm";
import { dayLabel, timeLabel } from "./i18n/dates";
import type { Lang } from "./i18n/lang";
import { t } from "./i18n/t";
import { messageHoursSendAfter, type QuietHours } from "./message-hours";

/** What a guest sees of his game: when, and how many a side. */
export interface MatchShape {
  kickoff: Date;
  /** `Match.maxPlayers`: both sides together. */
  maxPlayers: number | null;
}

export interface GuestVisibleChange {
  format: boolean;
  time: boolean;
}

export type GuestChangeVariant = "in" | "bench";

/** The SentNotification kind of the claim, one per guest per change. */
export const GUEST_CHANGE_KIND = "guest-match-change";

const LIVE = new Set(["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"]);

/** Players a side, or null when the size is no whole number a side. */
function perSideOf(maxPlayers: number | null | undefined): number | null {
  if (typeof maxPlayers !== "number" || !Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers % 2 !== 0) return null;
  return maxPlayers / 2;
}

/** The change a guest can see, or null when there is none. A size with no
 *  whole number a side names no format, so only its time can count. */
export function guestVisibleChange(before: MatchShape, after: MatchShape): GuestVisibleChange | null {
  const a = perSideOf(before.maxPlayers);
  const b = perSideOf(after.maxPlayers);
  const format = a !== null && b !== null && a !== b;
  const time = before.kickoff.getTime() !== after.kickoff.getTime();
  return format || time ? { format, time } : null;
}

/** Only a guest whose place the change did not move hears from here. */
export function guestChangeVariant(before: string | null | undefined, after: string | null | undefined): GuestChangeVariant | null {
  if (before === "CONFIRMED" && after === "CONFIRMED") return "in";
  if (before === "BENCH" && after === "BENCH") return "bench";
  return null;
}

const shapeKey = (s: MatchShape): string => `${s.maxPlayers ?? "x"}@${s.kickoff.toISOString()}`;

/**
 * `<matchId>:guest-change:<userId>:<changeId>:<variant>:<before>><after>`.
 * ONE PER CHANGE EVENT (review of 2dd9f081, 2): `changeId` is the change's
 * own moment (ms), fixed once by the path that made it, so 7 to 6, 6 to 7,
 * 7 to 6 are three keys, and a retried call of the same change is the same
 * key. The variant and both shapes ride along so the send-time check
 * (`guestChangeJobVerdict`) and a later change (`was` from what he was last
 * told) can read them back (`parseGuestChangeKey`).
 */
export function guestChangeKey(matchId: string, userId: string, changeId: number, variant: GuestChangeVariant, before: MatchShape, after: MatchShape): string {
  return `${matchId}:guest-change:${userId}:${changeId}:${variant}:${shapeKey(before)}>${shapeKey(after)}`;
}

export interface ParsedGuestChangeKey {
  matchId: string;
  userId: string;
  changeId: number;
  variant: GuestChangeVariant;
  before: MatchShape;
  after: MatchShape;
}

const KEY_RE = /^([^:]+):guest-change:([^:]+):(\d+):(in|bench):(.+)>(.+)$/;
const SHAPE_RE = /^(\d+|x)@(.+)$/;

function parseShape(s: string): MatchShape | null {
  const m = SHAPE_RE.exec(s);
  if (!m) return null;
  const kickoff = new Date(m[2]);
  if (Number.isNaN(kickoff.getTime())) return null;
  return { kickoff, maxPlayers: m[1] === "x" ? null : Number(m[1]) };
}

/** The key's parts, or null for anything that is not a change key. */
export function parseGuestChangeKey(key: string | null | undefined): ParsedGuestChangeKey | null {
  const m = typeof key === "string" ? KEY_RE.exec(key) : null;
  if (!m) return null;
  const before = parseShape(m[5]);
  const after = parseShape(m[6]);
  if (!before || !after) return null;
  return { matchId: m[1], userId: m[2], changeId: Number(m[3]), variant: m[4] as GuestChangeVariant, before, after };
}

/**
 * THE SEND-TIME CHECK (review of 2dd9f081, 3). A DM held through quiet
 * hours goes only if it is still true when it goes: the game is still to
 * come (not cancelled, over or historical), he is still a live guest of it
 * with the place the DM names (still CONFIRMED for "still in", still BENCH
 * for "still on the bench"; an OUT meanwhile drops it), and no newer change
 * DM for him and this game exists (only the latest goes). Anything else is
 * dropped, never sent.
 */
export function guestChangeJobVerdict(p: {
  match: { status: string; isHistorical: boolean; date: Date } | null;
  now: Date;
  liveGuest: boolean;
  attendanceStatus: string | null | undefined;
  variant: GuestChangeVariant;
  latest: boolean;
}): "send" | "drop" {
  if (!p.match || !guestChangeDue({ status: p.match.status, isHistorical: p.match.isHistorical, kickoff: p.match.date, now: p.now })) return "drop";
  if (!p.liveGuest || !p.latest) return "drop";
  return guestChangeVariant(p.attendanceStatus, p.attendanceStatus) === p.variant ? "send" : "drop";
}

/** A live game still to come, not a historical record. */
export function guestChangeDue(p: { status: string; isHistorical: boolean; kickoff: Date; now: Date }): boolean {
  return LIVE.has(p.status) && !p.isHistorical && p.kickoff.getTime() > p.now.getTime();
}

/** Held through the club's quiet hours; not sent at all when the hold
 *  would end at or after kickoff. */
export function guestChangeSendAfter(now: Date, quiet: QuietHours, kickoff: Date): { send: true; sendAfter: Date | null } | { send: false } {
  const sendAfter = messageHoursSendAfter(now, quiet);
  if (sendAfter && sendAfter.getTime() >= kickoff.getTime()) return { send: false };
  return { send: true, sendAfter };
}

export interface GuestChangeFacts {
  club: string;
  before: MatchShape;
  after: MatchShape;
  venue: string | null;
  variant: GuestChangeVariant;
  /** His DM OUT reaches this match (`dmOutReachesGuestMatch`): only then
   *  is he told to reply OUT, as every guest DM. */
  out: boolean;
}

/** The DM. Empty when nothing a guest sees changed. */
export function guestMatchChangeText(lang: Lang, f: GuestChangeFacts): string {
  const change = guestVisibleChange(f.before, f.after);
  if (!change) return "";
  const c = guestMatchChangeCopy(lang);
  const format = (m: MatchShape) => t(lang).sj_per_side_option({ perSide: perSideOf(m.maxPlayers) as number });
  const venue = f.venue?.trim() ? f.venue.trim() : null;
  const day = dayLabel(lang, f.after.kickoff);
  const newTime = timeLabel(f.after.kickoff);
  // Moved to another day: the old kickoff says its day too.
  const oldTime = dayLabel(lang, f.before.kickoff) === day ? timeLabel(f.before.kickoff) : `${dayLabel(lang, f.before.kickoff)} ${timeLabel(f.before.kickoff)}`;
  const head = change.format
    ? change.time
      ? c.formatAndTime({ club: f.club, day, newFormat: format(f.after), newTime, oldFormat: format(f.before), oldTime, venue })
      : c.formatOnly({ club: f.club, day, newFormat: format(f.after), oldFormat: format(f.before), time: newTime, venue })
    : c.timeOnly({ club: f.club, day, newTime, oldTime, venue });
  const place = f.variant === "in" ? `${c.stillIn} ${bookingConfirmCopy(lang).arrive}` : c.stillBench;
  const out = f.out ? (change.time ? c.outNewTime : c.outFormat) : null;
  return [head, place, out].filter((x): x is string => !!x).join("\n");
}
