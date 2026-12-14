/**
 * The players booked (in or bench) on one match who are current members of
 * its club, as `placeholder-claim.ts` reads them. Takes the client so the
 * confirm can read inside its own transaction.
 */
import type { db as Db } from "../db";
import { isGuestMembership } from "../guest-membership";
import type { ClubPlayerForClaim } from "./placeholder-claim";

type Client = Pick<typeof Db, "attendance" | "membership">;

export async function loadBookedPlayers(client: Client, a: { orgId: string; matchId: string }): Promise<ClubPlayerForClaim[]> {
  const rows = await client.attendance.findMany({
    where: { matchId: a.matchId, status: { in: ["CONFIRMED", "BENCH"] } },
    select: { userId: true },
  });
  const ids = [...new Set((rows ?? []).map((r) => r.userId))];
  if (ids.length === 0) return [];
  const mems = await client.membership.findMany({
    where: { orgId: a.orgId, leftAt: null, userId: { in: ids } },
    select: {
      provisionallyAddedAt: true,
      guestMatchId: true,
      guestFromOrgId: true,
      guestVia: true,
      user: { select: { id: true, name: true, phoneNumber: true, email: true, _count: { select: { memberships: true } } } },
    },
  });
  return (mems ?? []).map((m) => ({
    userId: m.user.id,
    name: m.user.name,
    phoneNumber: m.user.phoneNumber,
    email: m.user.email,
    provisionallyAddedAt: m.provisionallyAddedAt,
    guest: isGuestMembership(m),
    clubCount: m.user._count.memberships,
  }));
}
