/**
 * Which players on a match are on their first game at a club that gives it
 * free. The rule and the clubs are in first-game-free-rules.ts.
 *
 * Reads only for a club that gives it: the players among `userIds` with a
 * CONFIRMED place at an earlier, non-cancelled match of the same club
 * (played before, unless his guest record there says he never played it),
 * and the partner club guests on this match (not local newcomers).
 * Everyone else in `userIds` is on a first game.
 */
import { db } from "./db";
import { clubGivesFirstGameFree } from "./first-game-free-rules";
import { owesMatchFee } from "./fee-waiver-rules";
import { UNPLAYED_GUEST_RESULTS } from "./first-game-free-rules";

export async function firstGameFreeUserIds(a: {
  orgId: string | null | undefined;
  matchId: string;
  matchDate: Date;
  userIds: readonly string[];
}): Promise<Set<string>> {
  if (!clubGivesFirstGameFree(a.orgId) || a.userIds.length === 0) return new Set();
  const userIds = [...new Set(a.userIds)];
  const [played, partner] = await Promise.all([
    db.attendance.findMany({
      where: {
        userId: { in: userIds },
        status: "CONFIRMED",
        matchId: { not: a.matchId },
        match: { activity: { orgId: a.orgId! }, date: { lt: a.matchDate }, status: { not: "CANCELLED" } },
      },
      select: { userId: true, matchId: true },
    }),
    db.guestPlace.findMany({
      where: { matchId: a.matchId, userId: { in: userIds }, source: "partner" },
      select: { userId: true },
    }),
  ]);
  // A guest's earlier game he never played (`GuestPlace.result`, pool/
  // no-shows.ts: no-show, late-cancel, withdrawn) is not a game played.
  const unplayed = played.length
    ? await db.guestPlace.findMany({
        where: { orgId: a.orgId!, userId: { in: [...new Set(played.map((p) => p.userId))] }, result: { in: [...UNPLAYED_GUEST_RESULTS] } },
        select: { userId: true, matchId: true },
      })
    : [];
  const skip = new Set(unplayed.map((g) => `${g.matchId}:${g.userId}`));
  const notFirst = new Set([...played.filter((p) => !skip.has(`${p.matchId}:${p.userId}`)), ...partner].map((r) => r.userId));
  return new Set(userIds.filter((u) => !notFirst.has(u)));
}

/** The first games among a match's rows: only a CONFIRMED player who
 *  would owe (`owesMatchFee`: not the collector, not a monthly regular,
 *  not paid, not already free) is a candidate. */
export async function firstGameFreeAmong(a: {
  orgId: string | null | undefined;
  matchId: string;
  matchDate: Date;
  collectorId: string | null;
  rows: ReadonlyArray<{ userId: string; status?: string; paidAt?: Date | null; feeWaivedAt: Date | null; paymentMethod?: string | null }>;
}): Promise<Set<string>> {
  if (!clubGivesFirstGameFree(a.orgId)) return new Set();
  const userIds = a.rows
    .filter((r) => (r.status === undefined || String(r.status) === "CONFIRMED") && owesMatchFee(r, a.collectorId))
    .map((r) => r.userId);
  return firstGameFreeUserIds({ orgId: a.orgId, matchId: a.matchId, matchDate: a.matchDate, userIds });
}

/** The same, read from the database for one match: what the fee split
 *  leaves out before the free places are stamped at release (Kemal, 8 Dec
 *  2026). Nothing is read past the match for a club that does not give it. */
export async function firstGameFreeOnMatch(matchId: string, collectorId: string | null): Promise<Set<string>> {
  const m = await db.match.findUnique({ where: { id: matchId }, select: { date: true, activity: { select: { orgId: true } } } });
  if (!m || !clubGivesFirstGameFree(m.activity.orgId)) return new Set();
  const rows = await db.attendance.findMany({
    where: { matchId, status: "CONFIRMED" },
    select: { userId: true, paidAt: true, feeWaivedAt: true, paymentMethod: true },
  });
  return firstGameFreeAmong({ orgId: m.activity.orgId, matchId, matchDate: m.date, collectorId, rows });
}
