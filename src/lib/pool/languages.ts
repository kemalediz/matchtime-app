/**
 * Pool languages for a list of people: the one read code outside the pool
 * asks for (a cancelled game's notice to its guests, match-cancel-guests.ts)
 * instead of naming the pool's tables itself (pool source-guard).
 */
import { db } from "../db";

/** Each person's pool profile language, keyed by user id. Someone with no
 *  pool profile has no entry, so the caller keeps its own fallback. */
export async function poolLanguagesOf(userIds: string[]): Promise<Map<string, string>> {
  const profiles = await db.poolProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, language: true } });
  return new Map(profiles.map((p) => [p.userId as string, p.language]));
}
