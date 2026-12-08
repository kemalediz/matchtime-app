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
 *   0. readers that take a DM before any guest reader, each checked here
 *      with one small count, for ANOTHER match than this one:
 *        - the bench confirmation (he is on a bench with a place on offer);
 *        - the maybe follow-up (an open TentativeAvailability, live match);
 *        - the roster check-in (an open RosterSurveyDM of the last 14 days,
 *          `ROSTER_SURVEY_DM_MAX_AGE_MS`; the guest readers run `if (!dm)`).
 *      Any of them: no OUT line. These are conservative (the bench one
 *      ignores the club-fee billing pause, which only makes it say no
 *      more often);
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
 *      Only when no organiser has placed him on any game: 1 runs first and
 *      would take his OUT there (review of 9a2d2a29).
 *
 * Known limit: the pool reader also needs the offer DM to have gone to his
 * current number; only the profile is checked here.
 *
 * Reads only. Logs nothing.
 */
import { db } from "./db";
import { GUEST_MEMBER_WHERE, ORDINARY_MEMBER_WHERE, partnerHomeClubOf } from "./guest-membership";
import { hasPoolProfile } from "./pool/friend-profile";

const LIVE: Array<"UPCOMING" | "TEAMS_GENERATED" | "TEAMS_PUBLISHED"> = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"];

/** How long an open roster check-in owns a player's DM replies (the stale
 *  survey guard in inbound-dm.ts reads this too). */
export const ROSTER_SURVEY_DM_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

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
    if (!match || !(LIVE as string[]).includes(match.status)) continue;
    out.push({ orgId: m.orgId, fromOrgId: home, matchId: match.id, date: match.date });
  }
  return out;
}

/** A reader that runs before every guest reader would take his DM OUT for
 *  another match (step 0 of the header). Three small counts. */
async function earlierReaderTakesOut(userId: string, matchId: string, now: Date): Promise<boolean> {
  const [bench, maybe, survey] = await Promise.all([
    db.attendance.count({ where: { userId, status: "BENCH", matchId: { not: matchId }, match: { benchSlotOffers: { some: { resolvedAt: null } } } } }),
    db.tentativeAvailability.count({ where: { userId, resolvedAt: null, matchId: { not: matchId }, match: { status: { in: LIVE } } } }),
    db.rosterSurveyDM.count({ where: { userId, survey: { status: "open", createdAt: { gte: new Date(now.getTime() - ROSTER_SURVEY_DM_MAX_AGE_MS) } } } }),
  ]);
  return bench + maybe + survey > 0;
}

/** True when his DM "OUT" would be taken to this match (see the header). */
export async function dmOutReachesGuestMatch(userId: string, matchId: string, now: Date): Promise<boolean> {
  // His live guest rows, by the one guest definition; this match's picked
  // out in code (a read: only partner-guest.ts names these columns with a
  // value, partner-guest-source-guard.test.ts).
  const rows = await db.membership.findMany({ where: { userId, leftAt: null, ...GUEST_MEMBER_WHERE }, select: { orgId: true, guestFromOrgId: true, guestMatchId: true } });
  const mem = rows.find((r) => r.guestMatchId === matchId);
  // Not a live guest of this match: a member of the club (a member of both
  // clubs volunteering) or a past guest. His OUT goes to his own soonest game.
  if (!mem) return false;
  if (await earlierReaderTakesOut(userId, matchId, now)) return false;
  if (partnerHomeClubOf(mem) !== null) {
    const places = await livePartnerGuestPlaces(userId);
    return places.length === 1 && places[0].matchId === matchId;
  }
  // A pool guest: any club of his own takes his DM first (3 above).
  if ((await db.membership.count({ where: { userId, leftAt: null, ...ORDINARY_MEMBER_WHERE } })) > 0) return false;
  const place = await db.guestPlace.findUnique({ where: { matchId_userId: { matchId, userId } }, select: { poolOfferId: true, friendLinkId: true } });
  if (!place) return false;
  // The guest-card reader (1) runs before the pool reader. Loaded late:
  // guest-card/guest-dm.ts reaches the guest writer, which reads this module.
  const { liveGuestGames } = await import("./guest-card/guest-dm");
  const byOrganiser = (await liveGuestGames(userId, now)).filter((g) => g.byOrganiser);
  // An organiser's guest: his soonest organiser-placed game.
  if (!place.poolOfferId && !place.friendLinkId) return byOrganiser[0]?.matchId === matchId;
  // A pool offer or a friend link: the pool reader, unless an organiser
  // placed him on any game (1 would take his OUT there).
  if (byOrganiser.length > 0) return false;
  return hasPoolProfile(userId);
}
