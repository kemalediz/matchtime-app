/**
 * Has he withdrawn his consent to anything more about joining a club
 * (review of #406, M3; decision L8.14)? His pool profile is stopped, or he
 * came through the pool and deleted it. Then nothing more about joining
 * goes to him or about him: no link, no closing line, and (review of
 * 2c0fab5a, 7) his number is never handed to a club's organisers.
 *
 * Its own module so both the pool's joining flow (`club-invitation.ts`)
 * and the guest's hand-over (`guest-group-invite-notify.ts`) read the one
 * rule without importing each other.
 */
import { db } from "../db";

export async function consentWithdrawn(userId: string): Promise<boolean> {
  const profile = await db.poolProfile.findUnique({ where: { userId }, select: { status: true } });
  if (profile) return profile.status === "stopped";
  return !!(await db.guestPlace.findFirst({ where: { userId, source: "pool" }, select: { id: true } }));
}
