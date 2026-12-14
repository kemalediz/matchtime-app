/**
 * The players booked (in or bench) on one match who are current members of
 * its club, as `placeholder-claim.ts` reads them. Takes the client so the
 * confirm can read inside its own transaction.
 */
import type { db as Db } from "../db";
import { isGuestMembership } from "../guest-membership";
import type { ClubPlayerForClaim, OneOffFacts } from "./placeholder-claim";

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

type OneOffClient = Pick<typeof Db, "membership" | "attendance" | "squadMonthMember" | "squadCredit" | "paymentCredit">;

/**
 * The claimed player's history with the link's club (`isOneOffPlaceholder`),
 * read with the confirm's client, inside its transaction. Null when he has
 * no membership there.
 */
export async function loadOneOffFacts(client: OneOffClient, a: { userId: string; orgId: string; matchId: string }): Promise<OneOffFacts | null> {
  const [mem, otherGamesHere, monthlyRows, squadCredits, venuePayments] = await Promise.all([
    client.membership.findUnique({
      where: { userId_orgId: { userId: a.userId, orgId: a.orgId } },
      select: { role: true, leftAt: true, removedByOrganiserAt: true, lastSeenInGroupAt: true, guestMatchId: true, guestFromOrgId: true, guestVia: true },
    }),
    client.attendance.count({ where: { userId: a.userId, matchId: { not: a.matchId }, match: { activity: { orgId: a.orgId } } } }),
    client.squadMonthMember.count({ where: { userId: a.userId, month: { orgId: a.orgId } } }),
    client.squadCredit.count({ where: { userId: a.userId, orgId: a.orgId } }),
    client.paymentCredit.count({ where: { payerUserId: a.userId, match: { activity: { orgId: a.orgId } } } }),
  ]);
  if (!mem) return null;
  return {
    role: String(mem.role),
    leftAt: mem.leftAt,
    removedByOrganiserAt: mem.removedByOrganiserAt,
    lastSeenInGroupAt: mem.lastSeenInGroupAt,
    guest: isGuestMembership(mem),
    otherGamesHere,
    monthlyRows,
    squadCredits,
    venuePayments,
  };
}
