/**
 * WHO HEARS ABOUT A CANCELLED MATCH BY DM, AND BY WHICH ROUTE (incident of
 * 30 Nov 2026). Pure: no database, no clock.
 *
 * The players' group post is the notice for everyone in the group. A guest
 * holding a place (a CONFIRMED or BENCH row, with a booked `GuestPlace`) is
 * not in that group, so he is told by DM, by the route that told him he was
 * in:
 *
 *   partner guest   his home club's number (a BotJob dm from that club),
 *                   as his "you're in" and every partner guest DM go
 *   pool guest,     the platform channel, as `pool-placed`, `friend-booked`
 *   friend, or      and the organiser's removal notice go
 *   organiser's
 *   guest
 *
 * Not told: an ordinary member of the club (the group post is his), a row
 * no longer live, nobody with no number. One message per person.
 */
export type GameOffRoute = { kind: "home-club"; homeOrgId: string } | { kind: "platform" };

export interface GameOffCandidate {
  userId: string;
  /** `GuestPlace.source`: "partner" | "pool". */
  source: string;
  fromOrgId: string | null;
  /** His row on the match, or null when he has none. */
  attendanceStatus: string | null;
  /** A live, non-guest membership of the club: he is in its group. */
  ordinaryMember: boolean;
  hasPhone: boolean;
}

const HOLDS_A_PLACE = new Set(["CONFIRMED", "BENCH"]);

export function holdsAPlace(status: string | null | undefined): boolean {
  return !!status && HOLDS_A_PLACE.has(status);
}

export function gameOffRecipients(rows: readonly GameOffCandidate[]): Array<{ userId: string; route: GameOffRoute }> {
  const seen = new Set<string>();
  const out: Array<{ userId: string; route: GameOffRoute }> = [];
  for (const r of rows) {
    if (seen.has(r.userId)) continue;
    if (!holdsAPlace(r.attendanceStatus) || r.ordinaryMember || !r.hasPhone) continue;
    seen.add(r.userId);
    out.push({
      userId: r.userId,
      route: r.source === "partner" && r.fromOrgId ? { kind: "home-club", homeOrgId: r.fromOrgId } : { kind: "platform" },
    });
  }
  return out;
}
