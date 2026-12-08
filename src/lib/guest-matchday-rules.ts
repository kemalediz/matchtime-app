/**
 * THE GUEST'S MATCH-DAY DM: WHEN IT GOES (Kemal, 8 Dec 2026). Pure.
 *
 * A guest (a live guest membership for the match: partner, pool, friend
 * link or an organiser's guest) is not in the club's WhatsApp group, so he
 * never sees its match-day posts or the team sheet. On 8 Dec a guest had to
 * be sent the venue by hand. `guest-matchday.ts` sends each confirmed guest
 * one DM, keyed `<matchId>:guest-matchday:<userId>`.
 *
 * THE MOMENT: 17:00 London on match day, the club's own match-day post (the
 * daily 17:00 update, bot-scheduler.ts block 2, which on match day carries
 * the line-ups). A game kicking off before 18:00 London has no useful 17:00
 * on its own date: an afternoon game, or one just after midnight that is
 * really the night before's (the club's 17:00 post would come after it).
 * Its DM goes at 17:00 London the evening before. Then due until kickoff,
 * outside the club's quiet hours, for a game still live.
 */
import { createHash } from "node:crypto";
import { formatLondon, londonDateTimeToUtc } from "./london-time";
import { inMessageHours, type QuietHours } from "./message-hours";

/** The club's match-day post time (block 2 of the scheduler). */
export const GUEST_MATCHDAY_TIME = "17:00";
/** The send moment must be at least this long before kickoff. */
const MIN_LEAD_MS = 60 * 60_000;
const DAY_MS = 24 * 3600_000;
const LIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"];

export function guestMatchdayKey(matchId: string, userId: string): string {
  return `${matchId}:guest-matchday:${userId}`;
}

/** 17:00 London on the kickoff's London date, or the evening before when
 *  the game kicks off before 18:00 London. DST-safe: each date is turned
 *  into an instant on its own. */
export function guestMatchdaySendAt(kickoff: Date): Date {
  const day = formatLondon(kickoff, "yyyy-MM-dd");
  const sameDay = londonDateTimeToUtc(day, GUEST_MATCHDAY_TIME);
  if (kickoff.getTime() - sameDay.getTime() >= MIN_LEAD_MS) return sameDay;
  const [y, mo, d] = day.split("-").map(Number);
  const before = new Date(Date.UTC(y, mo - 1, d, 12) - DAY_MS).toISOString().slice(0, 10);
  return londonDateTimeToUtc(before, GUEST_MATCHDAY_TIME);
}

/** Due now: a live game, from the send moment until kickoff, outside the
 *  club's quiet hours (default when not given). */
export function guestMatchdayDue(a: { kickoff: Date; status: string; now: Date; quiet?: QuietHours }): boolean {
  if (!LIVE.includes(a.status)) return false;
  const now = a.now.getTime();
  if (now < guestMatchdaySendAt(a.kickoff).getTime() || now >= a.kickoff.getTime()) return false;
  return inMessageHours(a.now, a.quiet);
}

/**
 * THE GUEST'S TEAM SHEET BY DM (Kemal, 8 Dec 2026: guests must get the
 * updates the group gets). A guest sees exactly what the players' group
 * sees (`groupShownTeams`), in the same window as his match-day DM
 * (`guestMatchdayDue`: a live game, from the send moment until kickoff,
 * outside quiet hours).
 *
 *   - "fold": his match-day DM has not gone yet, so it carries the sheet
 *     and his team; its claim records this sheet's key, so no follow-up
 *     repeats it.
 *   - "follow-up": the match-day DM has gone and the sheet differs from the
 *     newest one he had (so A, then B, then A again sends A again), the
 *     sheet has not changed for 3 minutes (a burst of edits gives one DM,
 *     with the final sheet), and his last one is 15 minutes old.
 *   - "wait": not settled yet, or his last one is too recent; a later poll
 *     sends the sheet as it is then.
 *   - "none": the group has not been shown teams, or he has this sheet.
 *
 * Keys: `<matchId>:guest-teams:<userId>:<fingerprint>:<n>`, n his n-th
 * sheet for this match, so a sheet he had before can be sent again under a
 * fresh claim, and two polls that race build the same key.
 */
export const GUEST_TEAMS_MIN_GAP_MS = 15 * 60_000;
export const GUEST_TEAMS_SETTLE_MS = 3 * 60_000;

/**
 * The players' group has been shown these teams, by the group's own rule:
 * team assignments exist (block 2's `teamsOut`), they are not a proposal
 * still waiting for the organisers' YES in the admin group (team-proposal.ts:
 * the players' group gets the teams only on YES), and the club does not
 * have its organisers announce the teams (then MatchTime never shows the
 * players' group a team sheet: daily-update-rules.ts "teams-out").
 */
export function groupShownTeams(a: { assignments: number; proposalState: string | null | undefined; organisersAnnounce: boolean }): boolean {
  if (a.assignments === 0 || a.organisersAnnounce) return false;
  return a.proposalState == null || a.proposalState === "approved";
}

export function guestTeamsPrefix(matchId: string, userId: string): string {
  return `${matchId}:guest-teams:${userId}:`;
}

export function guestTeamsKey(matchId: string, userId: string, fingerprint: string, n: number): string {
  return `${guestTeamsPrefix(matchId, userId)}${fingerprint}:${n}`;
}

/** The fingerprint a guest-teams key carries, or null. */
export function fingerprintOfGuestTeamsKey(key: string, matchId: string, userId: string): string | null {
  const prefix = guestTeamsPrefix(matchId, userId);
  if (!key.startsWith(prefix)) return null;
  return key.slice(prefix.length).split(":")[0] || null;
}

/** His side, the whole sheet (who is on which side, order-free) and the
 *  team names he reads. */
export function guestTeamsFingerprint(
  userId: string,
  sheet: ReadonlyArray<{ userId: string; team: string }>,
  labels: readonly [string, string],
): string {
  const side = sheet.find((r) => r.userId === userId)?.team ?? "-";
  const rows = sheet.map((r) => `${r.userId}=${r.team}`).sort();
  return createHash("sha256").update(`${side}|${labels[0]}|${labels[1]}|${rows.join(",")}`).digest("hex").slice(0, 12);
}

export type GuestTeamsDecision = "fold" | "follow-up" | "wait" | "none";

export function decideGuestTeams(a: {
  groupShown: boolean;
  matchdaySent: boolean;
  matchId: string;
  userId: string;
  fingerprint: string;
  /** His guest-teams rows already claimed for this match (follow-ups and folds). */
  sent: ReadonlyArray<{ key: string; createdAt: Date }>;
  /** When the sheet last changed (Match.teamsChangedAt), null when unknown. */
  teamsChangedAt: Date | null;
  now: Date;
}): GuestTeamsDecision {
  if (!a.groupShown) return "none";
  if (!a.matchdaySent) return "fold";
  const newest = a.sent.reduce<{ key: string; createdAt: Date } | null>((b, r) => (!b || r.createdAt.getTime() > b.createdAt.getTime() ? r : b), null);
  if (newest && fingerprintOfGuestTeamsKey(newest.key, a.matchId, a.userId) === a.fingerprint) return "none";
  const now = a.now.getTime();
  if (newest && now - newest.createdAt.getTime() < GUEST_TEAMS_MIN_GAP_MS) return "wait";
  if (a.teamsChangedAt && now - a.teamsChangedAt.getTime() < GUEST_TEAMS_SETTLE_MS) return "wait";
  return "follow-up";
}

/** The SentNotification kind of the marker a folded match-day DM leaves. */
export const GUEST_TEAMS_SHOWN_KIND = "guest-teams-shown";

/** The marker a claimed instruction asks for (`teamsShown` on a guest's
 *  match-day DM that carries the sheet), or null. Read by
 *  /api/whatsapp/due-posts when it claims the DM. */
export function teamsShownMarkOf(instr: object): { key: string; matchId: string; targetUser: string | null } | null {
  const mark = (instr as { teamsShown?: { key?: unknown } }).teamsShown;
  const matchId = (instr as { matchId?: unknown }).matchId;
  const targetUser = (instr as { targetUser?: unknown }).targetUser;
  if (!mark || typeof mark.key !== "string" || typeof matchId !== "string") return null;
  if (!mark.key.startsWith(`${matchId}:guest-teams:`)) return null;
  return { key: mark.key, matchId, targetUser: typeof targetUser === "string" ? targetUser : null };
}
