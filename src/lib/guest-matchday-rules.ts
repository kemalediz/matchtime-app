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
