/**
 * DOES A GUEST'S DM "OUT" REACH THIS MATCH? (review of af4b312f, 8 Dec 2026)
 *
 * A guest's DMs (the first-come "you're in", the organiser-pick DM, the
 * match-day reminder) end with "Can't make it after all? Reply OUT here."
 * only when the DM path would really take that OUT to THIS match. Promising
 * it otherwise can drop him from the wrong game: a member of both clubs who
 * says OUT by DM falls through to `findDmRegistrationTarget`, which takes
 * the soonest match across his own clubs.
 *
 * What inbound-dm.ts does with a DM OUT, in order (traced):
 *   1. an organiser's guest with no club of his own: `handleGuestCardDms`
 *      (guest-card/guest-dm.ts), his soonest live game an organiser placed
 *      him on;
 *   2. a partner guest: `handleGuestDmOut` (partner-guest-dm.ts), his live
 *      partner guest place (`livePartnerGuestPlaces`). With two of them the
 *      one it takes is not fixed, so only a single place counts;
 *   3. a member of any club: `findDmRegistrationTarget`, his own clubs'
 *      soonest game. Never a guest match;
 *   4. a pool guest with no club (a pool offer or a friend link): the pool
 *      reply reader (`answerPoolOfferReply`), which needs his pool profile.
 *
 * Reads only. Logs nothing.
 */
import { db } from "./db";
import { ORDINARY_MEMBER_WHERE, partnerHomeClubOf } from "./guest-membership";

const LIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"];

export interface LivePartnerGuestPlace {
  /** The club he guests for (the asking club). */
  orgId: string;
  /** His home club. */
  fromOrgId: string;
  matchId: string;
  date: Date;
}

/** His live places as a PARTNER guest: a live guest membership from a home
 *  club, for a match still to play, where he is CONFIRMED or on the bench.
 *  The places `handleGuestDmOut` acts on. */
export async function livePartnerGuestPlaces(userId: string): Promise<LivePartnerGuestPlace[]> {
  const mems = await db.membership.findMany({
    where: { userId, leftAt: null, guestFromOrgId: { not: null } },
    select: { orgId: true, guestFromOrgId: true, guestMatchId: true },
  });
  const out: LivePartnerGuestPlace[] = [];
  for (const m of mems) {
    const home = partnerHomeClubOf(m);
    if (!m.guestMatchId || home === null) continue;
    const [row, match] = await Promise.all([
      db.attendance.findUnique({ where: { matchId_userId: { matchId: m.guestMatchId, userId } }, select: { status: true } }),
      db.match.findUnique({ where: { id: m.guestMatchId }, select: { id: true, date: true, status: true } }),
    ]);
    if (!row || (row.status !== "CONFIRMED" && row.status !== "BENCH")) continue;
    if (!match || !LIVE.includes(match.status)) continue;
    out.push({ orgId: m.orgId, fromOrgId: home, matchId: match.id, date: match.date });
  }
  return out;
}

/** True when his DM "OUT" would be taken to this match (see the header). */
export async function dmOutReachesGuestMatch(userId: string, matchId: string, now: Date): Promise<boolean> {
  const mem = await db.membership.findFirst({ where: { userId, leftAt: null, guestMatchId: matchId }, select: { orgId: true, guestFromOrgId: true } });
  // Not a live guest of this match: a member of the club (a member of both
  // clubs volunteering) or a past guest. His OUT goes to his own soonest game.
  if (!mem) return false;
  if (partnerHomeClubOf(mem) !== null) {
    const places = await livePartnerGuestPlaces(userId);
    return places.length === 1 && places[0].matchId === matchId;
  }
  // A pool guest: any club of his own takes his DM first (3 above).
  if ((await db.membership.count({ where: { userId, leftAt: null, ...ORDINARY_MEMBER_WHERE } })) > 0) return false;
  const place = await db.guestPlace.findUnique({ where: { matchId_userId: { matchId, userId } }, select: { poolOfferId: true, friendLinkId: true } });
  if (!place) return false;
  if (!place.poolOfferId && !place.friendLinkId) {
    // An organiser's guest. Loaded late: guest-card/guest-dm.ts reaches the
    // guest writer, which reads this module.
    const { liveGuestGames } = await import("./guest-card/guest-dm");
    return (await liveGuestGames(userId, now)).find((g) => g.byOrganiser)?.matchId === matchId;
  }
  return (await db.poolProfile.count({ where: { userId } })) > 0;
}
