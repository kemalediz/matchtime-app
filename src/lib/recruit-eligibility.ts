/**
 * WHO A RECRUIT DM MAY GO TO (2026-12-15, Selim at Sutton).
 *
 * The recent-players blast (`inviteRecentPlayers`) draws its candidates
 * from PAST attendance. Past attendance outlives membership: Selim left
 * Sutton on 13 Dec, still had CONFIRMED rows on its completed games, and
 * was DM'd an invite on 15 Dec. His reply then got the stranger welcome,
 * because nothing on our side said he was in the club any more.
 *
 * So the rule, in one place for every recruit path that starts from past
 * attendance: a person is invited only with a CURRENT, ORDINARY
 * membership of this club that has not opted out of match invites.
 *
 *   - no membership of this club at all      -> not invited
 *   - left (leftAt set)                      -> not invited
 *   - removed by an organiser                -> not invited
 *   - a guest (partner or pool, current/past)-> not invited
 *   - opted out (subMatchInviteDm = false)   -> not invited
 *
 * Pure: no db import. The caller loads the rows with
 * `RECRUIT_MEMBERSHIP_SELECT`, scoped to this club and the candidates.
 */

export const RECRUIT_MEMBERSHIP_SELECT = {
  userId: true,
  subMatchInviteDm: true,
  leftAt: true,
  removedByOrganiserAt: true,
  guestMatchId: true,
} as const;

export type RecruitMembershipRow = {
  userId: string;
  subMatchInviteDm: boolean | null;
  leftAt: Date | null;
  removedByOrganiserAt: Date | null;
  guestMatchId: string | null;
};

/** The ids, among this club's membership rows, that a recruit DM may go to. */
export function recruitInvitableIds(rows: readonly RecruitMembershipRow[]): Set<string> {
  const ids = new Set<string>();
  for (const m of rows) {
    if (m.leftAt || m.removedByOrganiserAt) continue; // not in the club any more
    if (m.guestMatchId) continue; // a guest of this club, current or past
    if (m.subMatchInviteDm === false) continue; // asked not to be invited
    ids.add(m.userId);
  }
  return ids;
}
