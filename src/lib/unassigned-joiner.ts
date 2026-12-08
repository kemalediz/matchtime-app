/**
 * A PLAYER WHO JOINS AFTER THE TEAMS, WITH NO SLOT TO INHERIT
 * (Sutton FC, 8 Dec 2026, match cmtbrqkyc0005009k0gn1opod).
 *
 * Teams were made at 12 (6 v 6). Liam then joined from the player pool
 * ("Liam ... has joined the squad") and Eren as a friend: 14 confirmed, 12
 * on the sheet, and nobody was told the two had no team. The group chat's
 * own INs are the pipeline's (`engine.ts`, `unassigned_joiners`); this is
 * the same line for the paths that post their own join notice (the pool,
 * a partner club's guest). That notice is claimed once per placement, so
 * the line is said once per joiner too.
 *
 * Never remakes the teams: that needs an organiser's tag (Kemal,
 * 2026-10-30). A replacement who inherited a dropped slot HAS a slot and is
 * never named here (`team-slot-fill.ts` seats him before this is read).
 */
import { firstWord } from "./i18n/text";
import { t } from "./i18n/t";

/** The join post, with the "not on a team yet" line when he has no slot. */
export function withUnassignedLine(post: string, lang: string | null | undefined, name: string, onNoTeam: boolean): string {
  if (!onNoTeam) return post;
  const s = t(lang);
  return `${post}\n\n${s.teams_unassigned_notice({ names: [firstWord(name) || s.fallback_player] })}`;
}

/** The slice of the Prisma client this reads (structural, for the tests). */
export interface UnassignedJoinerDb {
  attendance: {
    findUnique: (args: {
      where: { matchId_userId: { matchId: string; userId: string } };
      select: { status: true };
    }) => Promise<{ status: string } | null>;
  };
  teamAssignment: {
    findMany: (args: { where: { matchId: string }; select: { userId: true } }) => Promise<Array<{ userId: string }>>;
  };
}

/**
 * Is he CONFIRMED for a match whose teams exist, on neither side? Read
 * after his place is written (and after any slot he inherited). Never
 * throws: a failed read is "no", and the join post goes out as before.
 */
export async function confirmedOnNoTeam(db: UnassignedJoinerDb, matchId: string, userId: string): Promise<boolean> {
  try {
    const [att, sheet] = await Promise.all([
      db.attendance.findUnique({ where: { matchId_userId: { matchId, userId } }, select: { status: true } }),
      db.teamAssignment.findMany({ where: { matchId }, select: { userId: true } }),
    ]);
    if (att?.status !== "CONFIRMED" || sheet.length === 0) return false;
    return !sheet.some((r) => r.userId === userId);
  } catch (err) {
    console.error(`[unassigned-joiner] ${matchId}/${userId}: sheet read failed:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}
