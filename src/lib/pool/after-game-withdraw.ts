/**
 * A GAME THAT TURNS OUT NOT TO HAVE BEEN PLAYED, AFTER THE QUESTION WENT
 * (review of e4fe30a8, 1). The after-game question now goes an hour after
 * the game (Kemal, 8 Dec 2026), before the organisers record no-shows. When
 * a no-show, a late cancel or a withdrawal is then recorded on his place,
 * the OPEN after-game invitation for that game (the pool's or a guest's) is
 * withdrawn silently, as a game marked not played withdraws it
 * (`match-cancel.ts`), and every invitation DM to him not handed to the Pi
 * yet is cancelled, as on joining (`closeInvitationsOnJoin`). Nothing is
 * sent to him or to the organisers.
 *
 * Called by every writer of those results: `no-shows.ts` (the organiser's
 * mark, the 24-hour finalisation), `partner-guest.ts`
 * (`markGuestPlaceDropped`, `withdrawGuestPlace`) and `removal.ts`.
 * Kept apart from `club-invitation.ts`, which imports `partner-guest.ts`.
 */
import { db } from "../db";
import { cancelQueuedPlatformDms } from "../platform-jobs";
import { AFTER_GAME_ORIGINS } from "./club-invitation-rules";

const UNPLAYED: ReadonlySet<string> = new Set(["no-show", "late-cancel", "withdrawn"]);

/** A recorded result that was not a game he played. (pure) */
export function isUnplayedGuestResult(result: string | null | undefined): boolean {
  return !!result && UNPLAYED.has(result);
}

/** The number withdrawn. Idempotent. Never throws: the result already
 *  recorded stands, and a failure here is logged (the caller's write is
 *  not undone). */
export async function withdrawAfterGameInvitations(a: { matchId: string; userId: string; now: Date }): Promise<number> {
  try {
    return await withdraw(a);
  } catch (err) {
    console.error(`[club-invite] match ${a.matchId}: withdrawing ${a.userId}'s after-game invitation failed:`, err instanceof Error ? err.message : "failed");
    return 0;
  }
}

async function withdraw(a: { matchId: string; userId: string; now: Date }): Promise<number> {
  const rows = await db.clubInvitation.findMany({
    where: { matchId: a.matchId, userId: a.userId, origin: { in: [...AFTER_GAME_ORIGINS] }, status: "open" },
    select: { id: true },
  });
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => r.id);
  await cancelQueuedPlatformDms({
    purposes: ["club-invite-ask", "club-invite-reminder", "club-invite-link", "club-invite-closed", "club-invite-reply"],
    refIds: ids,
    reason: "he did not play the game",
    now: a.now,
  });
  const { count } = await db.clubInvitation.updateMany({ where: { id: { in: ids }, status: "open" }, data: { status: "withdrawn", closedAt: a.now } });
  if (count > 0) console.log(`[club-invite] match ${a.matchId}: ${count} after-game invitation(s) of ${a.userId} withdrawn, he did not play`);
  return count;
}
