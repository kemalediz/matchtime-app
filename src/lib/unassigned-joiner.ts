/**
 * A PLAYER WHO JOINS AFTER THE TEAMS, WITH NO SLOT TO INHERIT
 * (Sutton FC, 8 Dec 2026, match cmtbrqkyc0005009k0gn1opod).
 *
 * Teams were made at 12 (6 v 6). Liam then joined from the player pool
 * ("Liam ... has joined the squad") and Eren as a friend: 14 confirmed, 12
 * on the sheet, and nobody was told the two had no team. The group chat's
 * own INs are the pipeline's (`engine.ts`, `unassigned_joiners`); this is
 * the same line for the paths that post their own join notice (the pool,
 * a partner club's guest, a friend link). That notice is claimed once per
 * placement, so the line is said once per joiner too.
 *
 * WHERE IT GOES (review of 8238395b): the organisers' words always carry
 * it; the players' group's only when MatchTime announces the list there. A
 * club whose organisers announce the list (FNF) never reads it in the
 * players' group, and one with no HQ there simply goes without.
 *
 * WHEN: only before kick-off and never on a COMPLETED match. A guest who is
 * seated in a dropped player's slot (`partner-guest.ts` seats him before
 * the notice) HAS a slot and is never named. Never remakes the teams: that
 * needs an organiser's tag (Kemal, 2026-10-30).
 */
import { firstWord } from "./i18n/text";
import { t } from "./i18n/t";
import { organisersAnnounce } from "./list-announcer";
import { unassignedConfirmedIds } from "./pipeline/compose";

/** The join post, with the "not on a team yet" line when he has no slot. */
export function withUnassignedLine(post: string, lang: string | null | undefined, name: string, onNoTeam: boolean): string {
  if (!onNoTeam) return post;
  const s = t(lang);
  return `${post}\n\n${s.teams_unassigned_notice({ names: [firstWord(name) || s.fallback_player] })}`;
}

/** What the guest notice needs to know about him and the match. */
export interface JoinerVerdict {
  /** CONFIRMED, teams made, on neither side, before kick-off, not COMPLETED. */
  onNoTeam: boolean;
  /** The club's organisers announce the list: the players' group never hears it. */
  organisersAnnounce: boolean;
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
  match: {
    findUnique: (args: {
      where: { id: string };
      select: { date: true; status: true; activity: { select: { org: { select: { listAnnouncer: true } } } } };
    }) => Promise<{ date: Date; status: string; activity: { org: { listAnnouncer: string | null } | null } } | null>;
  };
}

const NO: JoinerVerdict = { onNoTeam: false, organisersAnnounce: false };

/**
 * Read after his place is written (and after any slot he inherited).
 * Never throws: a failed read is "no", and the join post goes out as before.
 */
export async function joinerVerdict(db: UnassignedJoinerDb, matchId: string, userId: string, now: Date): Promise<JoinerVerdict> {
  try {
    const [att, sheet, match] = await Promise.all([
      db.attendance.findUnique({ where: { matchId_userId: { matchId, userId } }, select: { status: true } }),
      db.teamAssignment.findMany({ where: { matchId }, select: { userId: true } }),
      db.match.findUnique({ where: { id: matchId }, select: { date: true, status: true, activity: { select: { org: { select: { listAnnouncer: true } } } } } }),
    ]);
    if (!match) return NO;
    const announce = organisersAnnounce(match.activity.org);
    const onNoTeam =
      att?.status === "CONFIRMED" &&
      sheet.length > 0 &&
      !sheet.some((r) => r.userId === userId) &&
      match.status !== "COMPLETED" &&
      match.date.getTime() > now.getTime();
    return { onNoTeam, organisersAnnounce: announce };
  } catch (err) {
    console.error(`[unassigned-joiner] ${matchId}/${userId}: sheet read failed:`, err instanceof Error ? err.message : "failed");
    return NO;
  }
}

/** Both notice texts: the organisers' always carries the line when he is on
 *  no team; the players' group's only when MatchTime announces the list. */
export function guestNoticeTexts(
  text: { hq: string; group: string },
  lang: string | null | undefined,
  name: string,
  v: JoinerVerdict,
): { hq: string; group: string } {
  return {
    hq: withUnassignedLine(text.hq, lang, name, v.onNoTeam),
    group: withUnassignedLine(text.group, lang, name, v.onNoTeam && !v.organisersAnnounce),
  };
}

/** The match page's "Not on a team yet" ids: the shared rule
 *  (`unassignedConfirmedIds`), and nobody on a COMPLETED match, whose teams
 *  nobody is going to remake (review of 8238395b). */
export function matchPageUnassignedIds(m: {
  status: string;
  attendances: Array<{ userId: string; status: string; position: number }>;
  teamAssignments: Array<{ userId: string; team: string }>;
}): string[] {
  if (m.status === "COMPLETED") return [];
  return unassignedConfirmedIds({
    rows: m.attendances.map((a) => ({ userId: a.userId, status: a.status as "CONFIRMED" | "BENCH" | "DROPPED", position: a.position })),
    teams: m.teamAssignments.map((a) => ({ userId: a.userId, team: a.team as "RED" | "YELLOW" })),
  });
}
