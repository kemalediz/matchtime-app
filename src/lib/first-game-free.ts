/**
 * Which players on a match are on their first game at a club that gives it
 * free. The rule and the clubs are in first-game-free-rules.ts.
 *
 * Two reads, only for a club that gives it: the players among `userIds`
 * with a CONFIRMED place at an earlier, non-cancelled match of the same
 * club (played before), and the partner club guests on this match (not
 * local newcomers). Everyone else in `userIds` is on a first game.
 */
import { db } from "./db";
import { clubGivesFirstGameFree } from "./first-game-free-rules";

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
      select: { userId: true },
      distinct: ["userId"],
    }),
    db.guestPlace.findMany({
      where: { matchId: a.matchId, userId: { in: userIds }, source: "partner" },
      select: { userId: true },
    }),
  ]);
  const notFirst = new Set([...played, ...partner].map((r) => r.userId));
  return new Set(userIds.filter((u) => !notFirst.has(u)));
}
