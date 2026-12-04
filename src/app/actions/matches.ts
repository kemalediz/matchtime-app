"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { matchScoreSchema } from "@/lib/validations";
import { requireOrgAdmin } from "@/lib/org";
import { revalidatePath } from "next/cache";
import { sendRatingEmails } from "@/lib/email";
import { formatLondon } from "@/lib/london-time";
import { normaliseLang } from "@/lib/i18n/lang";
import { t } from "@/lib/i18n/t";
import { MatchCancelledError, reconcileMatchElo, setMatchScore } from "@/lib/match-elo";
import { canEnterScore } from "@/lib/score-entry";
import { findCarryOverSource, seedRollingSquad } from "@/lib/rolling-squad";
import { switchMatchToActivity } from "@/lib/activity-format-switch";
import { isRefusal, refusal, refusalsReturned, type Refusal } from "@/lib/action-result";

/*
 * REFUSALS ARE RETURNED, NOT THROWN (2026-12-04). Next hides the message
 * of an error thrown by a server action in a production build, so a page
 * that toasted it showed "An error occurred in the Server Components
 * render". A refusal the organiser can act on (already completed, too
 * old, a size the game doesn't allow, no rolling squad) comes back as
 * `{ ok: false, error }` and the page shows it through `callAction`.
 * Not signed in, not an admin, a missing match and any internal failure
 * are still thrown (lib/action-result.ts).
 */

/**
 * Switch a match's format by swapping its `activityId` to another activity
 * in the same org with the same sport *family* (football ↔ football) but
 * a different playersPerTeam. Typical use: Tuesday 7-a-side → Tuesday
 * 5-a-side when numbers are short.
 *
 * Attendance is re-evaluated: the first `newMaxPlayers` confirmed stay
 * CONFIRMED, anything beyond moves to BENCH. DROPPED stays DROPPED.
 *
 * The KICKOFF moves too. Each format is its own Activity with its own
 * London wall-clock `time` (Sutton prod: 7-a-side 21:30, 5-a-side 21:15),
 * and until 2026-09-08 this action left `Match.date` on the old format's
 * time — so every downstream post stated the wrong kickoff until an admin
 * noticed. `planFormatSwitchSchedule` owns that arithmetic, including
 * when NOT to move (same-time formats, and a kickoff an admin set
 * deliberately). See src/lib/format-switch-time.ts.
 */
export async function switchMatchFormat(matchId: string, newActivityId: string): Promise<void | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const match = await db.match.findUnique({ where: { id: matchId }, select: { activity: { select: { orgId: true } } } });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);
  // The one core (2026-11-03): WhatsApp's "switch to 5 a side" uses it too.
  // Its refusal for the organiser (a different sport) is a UserFacingError,
  // thrown before any write; returned here.
  const actorUserId = session.user.id;
  const switched = await refusalsReturned(() => switchMatchToActivity({ matchId, newActivityId, actorUserId }));
  if (isRefusal(switched)) return switched;

  revalidatePath(`/matches/${matchId}`);
  revalidatePath(`/admin/matches/${matchId}/teams`);
}

/**
 * Switch one match to another size inside its game's range (2026-11-03, the
 * Vets play 6, 7 or 8 a side): the switch page's size buttons. The same core
 * WhatsApp uses (`format-resize.ts`): the match keeps its Activity, the bench
 * moves in or the squad above the new size goes to the bench, each told by
 * DM, and the new list is posted.
 */
export async function resizeMatchFormat(matchId: string, perSide: number): Promise<{ outcome: string; message: string } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const match = await db.match.findUnique({ where: { id: matchId }, select: { activity: { select: { orgId: true } } } });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);
  const { resizeMatch } = await import("@/lib/format-resize");
  const r = await resizeMatch({ matchId, perSide, actorUserId: session.user.id, via: "web" });
  // The core's refusals (too late, no range, a size not allowed) write nothing.
  if (r.outcome !== "format-switched" && r.outcome !== "format-unchanged") return refusal(r.replyText);
  revalidatePath(`/matches/${matchId}`);
  revalidatePath(`/admin/matches/${matchId}/teams`);
  return { outcome: r.outcome, message: r.replyText };
}

/** The switch page's preview for one size (counts only), the switch's own plan. */
export async function previewResizeFormat(matchId: string, perSide: number): Promise<{ promote: number; demote: number }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const match = await db.match.findUnique({ where: { id: matchId }, select: { activity: { select: { orgId: true } } } });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);
  const { previewResize } = await import("@/lib/format-resize");
  return previewResize(matchId, perSide);
}

/**
 * Cancel a match entirely. Sets status=CANCELLED; scheduler gates every
 * subsequent trigger on that, so no more reminders/polls fire. Queues a
 * group-message announcing the cancellation.
 *
 * A match that has KICKED OFF (2026-10-28, "This game didn't happen" on the
 * match page): inside the 7-day window and with no score, the same core
 * marks it as not played (no announcement, nothing after the game) and the
 * returned `message` is the organiser's reply, shown on the page.
 */
export async function cancelMatch(matchId: string): Promise<{ message: string | null } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { status: true, activity: { select: { orgId: true, org: { select: { language: true } } } } },
  });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);

  // Already cancelled: the core says so (and, for a game marked as not
  // played, finishes its after-game steps again, review of #437, 10).
  // The status, a monthly club's credits and the players' group
  // announcement: the ONE path HQ's cancel uses too (lib/match-cancel.ts).
  const { cancelMatchById, notPlayedGameLabel, notPlayedReply } = await import("@/lib/match-cancel");
  const { PAST_CANCEL_WINDOW_DAYS } = await import("@/lib/match-cancel-rules");
  const lang = normaliseLang(match.activity.org?.language);
  const s = t(lang);
  const r = await cancelMatchById(matchId);
  // The core returns these before it writes anything.
  if (r.kind === "completed") return refusal(s.not_played_already_completed);
  if (r.kind === "already" && r.activityName && r.date) return { message: s.not_played_already({ game: notPlayedGameLabel(lang, r.activityName, r.date) }) };
  if (r.kind === "too-old") return refusal(s.not_played_too_old({ days: PAST_CANCEL_WINDOW_DAYS }));
  if (r.kind === "scored") return refusal(s.not_played_scored({ game: notPlayedGameLabel(lang, r.activityName, r.date) }));
  let message: string | null = null;
  if (r.kind === "not-played") {
    const { buildCancelCreditLine } = await import("@/lib/month-close-copy");
    message = notPlayedReply(lang, r, r.creditedGames > 0 ? buildCancelCreditLine({ count: 1, lang }) : null);
  }

  revalidatePath(`/matches/${matchId}`);
  revalidatePath(`/admin/matches/${matchId}/teams`);
  revalidatePath("/matches");
  return { message };
}

/**
 * "It did happen" on the match page (2026-10-28): a game marked as not
 * played, inside the 7-day window, back on the record as played. The core
 * HQ uses (`restoreMatchById`): COMPLETED, nothing posted.
 */
export async function restorePlayedMatch(matchId: string): Promise<{ message: string } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { date: true, activity: { select: { orgId: true, org: { select: { language: true } } } } },
  });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);
  const { restoreMatchById, notPlayedGameLabel } = await import("@/lib/match-cancel");
  const { PAST_CANCEL_WINDOW_DAYS, isPastGame } = await import("@/lib/match-cancel-rules");
  const lang = normaliseLang(match.activity.org?.language);
  const s = t(lang);
  const now = new Date();
  // This button is for a game that kicked off; one still to come is put
  // back on from the matches list, which tells the players' group.
  if (!isPastGame(match.date, now)) return refusal(s.not_played_restore_none({ days: PAST_CANCEL_WINDOW_DAYS }));
  const r = await restoreMatchById(matchId, now);
  if (r.kind !== "restored") {
    return refusal(r.kind === "past" ? s.not_played_too_old({ days: PAST_CANCEL_WINDOW_DAYS }) : s.not_played_restore_none({ days: PAST_CANCEL_WINDOW_DAYS }));
  }
  revalidatePath(`/matches/${matchId}`);
  revalidatePath("/matches");
  return { message: s.not_played_restored({ game: notPlayedGameLabel(lang, r.activityName, r.date) }) };
}

export async function updateMatchScore(
  matchId: string,
  formData: { redScore: number; yellowScore: number },
): Promise<{ eloNote: string | null } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const match = await db.match.findUnique({
    where: { id: matchId },
    include: { activity: { include: { org: { select: { language: true } } } } },
  });
  if (!match) throw new Error("Match not found");

  await requireOrgAdmin(session.user.id, match.activity.orgId);

  // Only a PLAYED match takes a score (src/lib/score-entry.ts): the page
  // offers the box on the same rule, and a score marks the match
  // COMPLETED, which a cancelled match or one still to come must not be.
  if (!canEnterScore(match)) {
    return refusal(t(normaliseLang(match.activity.org?.language)).score_entry_err_not_played);
  }

  // A score the schema rejects (not a number, or below 0; the teams page's
  // empty box sends NaN): the score panel's own sentence, before any write.
  const checked = matchScoreSchema.safeParse(formData);
  if (!checked.success) return refusal(t(normaliseLang(match.activity.org?.language)).score_panel_err_invalid);
  const parsed = checked.data;
  /** Set when the score was saved and the Elo could NOT be recalculated
   *  (`match-elo.ts`, `legacy_left`). Returned so the page can show it:
   *  a console line is not something an admin ever reads. */
  let eloNote: string | null = null;

  // THE SCORE, THEN THE ELO IT IMPLIES (2026-10-07). Two steps on
  // purpose, both in `lib/match-elo.ts`: the score is the fact and must
  // land even if the Elo pass fails. `reconcileMatchElo` takes back the
  // points the previous result added before adding this one's, and does
  // nothing when the score has not changed. Until today this action
  // added the entered result's points on every save: a corrected score
  // left the ratings carrying both results, and saving twice added the
  // same result twice (`__tests__/update-match-score-elo.test.ts`).
  let previous: Awaited<ReturnType<typeof setMatchScore>>["previous"];
  try {
    ({ previous } = await setMatchScore({
      matchId,
      red: parsed.redScore,
      yellow: parsed.yellowScore,
    }));
  } catch (err) {
    // Marked as not played in between (review of #437, 4). The locked
    // transaction threw before writing the score.
    if (err instanceof MatchCancelledError) return refusal(t(normaliseLang(match.activity.org?.language)).score_not_played);
    throw err;
  }

  try {
    const elo = await reconcileMatchElo({ matchId });
    if (elo.status === "legacy_left") {
      console.warn(`[updateMatchScore] match ${matchId}: Elo not recalculated. ${elo.detail}`);
      eloNote = t(normaliseLang(match.activity.org?.language)).score_elo_left_note;
    } else if (elo.status === "no_teams") {
      eloNote = t(normaliseLang(match.activity.org?.language)).score_elo_no_teams_note;
    }
  } catch (err) {
    console.error("Elo update failed (match will still be COMPLETED):", err);
  }

  // The "rate the match" email goes out when the match first gets a
  // result. A correction is not a new match to rate.
  if (!previous) {
    const updated = await db.match.findUnique({
      where: { id: matchId },
      include: {
        activity: true,
        attendances: {
          where: { status: "CONFIRMED" },
          include: { user: { select: { email: true, name: true } } },
        },
      },
    });
    if (updated) {
      const players = updated.attendances.map((a) => ({
        email: a.user.email,
        name: a.user.name,
      }));
      sendRatingEmails(
        matchId,
        updated.activity.name,
        formatLondon(updated.date, "EEEE, d MMMM yyyy"),
        players
      ).catch((err) => console.error("Failed to send rating emails:", err));
    }
  }

  revalidatePath(`/matches/${matchId}`);
  revalidatePath("/matches");
  return { eloNote };
}

/**
 * "Carry over last squad" on the match page (2026-09-30, plan 1.9).
 *
 * For a rolling-squad club whose match has no rows yet: copies the last
 * PLAYED match of the fixture onto it, with no lookback limit (a club
 * back from a summer break). Same writer as the 08:00 cron
 * (`seedRollingSquad`), recorded as the admin, and it claims the same
 * `rollingSeededAt`, so the cron never seeds it again and the rolling
 * announcement follows next morning.
 */
export async function carryOverLastSquad(matchId: string): Promise<{ carried: number } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true, activity: { select: { orgId: true, org: { select: { rollingSquadEnabled: true } } } } },
  });
  if (!match) throw new Error("Match not found");
  await requireOrgAdmin(session.user.id, match.activity.orgId);
  if (!match.activity.org.rollingSquadEnabled) {
    return refusal("Turn on the rolling squad in Settings first");
  }

  const source = await findCarryOverSource(matchId);
  if (!source) return { carried: 0 };
  const res = await seedRollingSquad({
    targetId: matchId,
    sourceId: source.id,
    actor: { kind: "admin", userId: session.user.id },
  });
  revalidatePath(`/matches/${matchId}`);
  return { carried: res.carried };
}
