/**
 * SWITCH A MATCH TO ANOTHER OF THE CLUB'S FORMATS (another Activity, with its
 * own players a side and kickoff): Sutton's Tuesday 7-a-side to 5-a-side.
 * Moved here from `app/actions/matches.ts` (2026-11-03, review of #517) so
 * an organiser can ask for it by tagging MatchTime too ("@Match Time switch
 * to 5 a side", `format-switch-words.ts`); the switch page's server action
 * calls it after its own admin check. The behaviour is the action's, byte
 * for byte.
 *
 * NO AUTHORISATION LIVES HERE: every caller checks the organiser first.
 *
 * Re-points `activityId`, re-cuts the squad (the first `newMaxPlayers`
 * confirmed stay, the rest go to the bench; DROPPED untouched), moves the
 * kickoff to the new Activity's time unless it was set by hand
 * (`format-switch-time.ts`), and posts the new lineup. Then the guests
 * whose place did not move hear of the change by DM
 * (`guest-match-change.ts`, T620). A moved kickoff takes the match's open
 * partner asks with it in the date write's transaction, so the partner
 * sweep does not tell the same guests the new time again; the guests of
 * those asks the change DM did not cover get the sweep's moved-game DM
 * here instead (`tellGuestsMoved`), as before T620.
 */
import { db } from "./db";
import { recordAttendanceEvent } from "./attendance-events";
import { buildFormatSwitchAnnouncement } from "./group-copy";
import { normaliseLang } from "./i18n/lang";
import { planFormatSwitchSchedule, renderKickoffMoveLine } from "./format-switch-time";
import { organisersAnnounce } from "./list-announcer";
import { buildOrganiserRelay } from "./organisers-list-copy";
import { sendAdminNotice } from "./admin-channel";
import { UserFacingError } from "./action-result";

export async function switchMatchToActivity(p: {
  matchId: string;
  newActivityId: string;
  actorUserId: string;
  /** False: no new list sent now (one part of a message with several
   *  instructions, 2026-11-16, or a switch before a batch's claims,
   *  2026-11-17): the players' list is the batch's one reply, and the
   *  organisers' copy is sent by the caller after the claims
   *  (`format-resize.ts` `relayListToOrganisers`). */
  groupList?: boolean;
}): Promise<{ maxPlayers: number; kickoff: Date }> {
  const { matchId, newActivityId } = p;

  const match = await db.match.findUnique({
    where: { id: matchId },
    include: { activity: { include: { sport: true, org: { select: { language: true, listAnnouncer: true } } } } },
  });
  if (!match) throw new Error("Match not found");

  // Optional chaining: the unit test mocks the match without its org.
  const lang = normaliseLang(match.activity.org?.language);

  const newActivity = await db.activity.findFirst({
    where: { id: newActivityId, orgId: match.activity.orgId },
    include: { sport: true },
  });
  if (!newActivity) throw new Error("Target activity not found or not in your org");

  // Same-sport check — we don't let admin turn a football match into a
  // basketball one by accident. A UserFacingError (still an Error, so the
  // bot's caller is unchanged): the switch page's action returns it as a
  // refusal, since Next hides a thrown action's message in production.
  if (newActivity.sport.name.split(" ")[0] !== match.activity.sport.name.split(" ")[0]) {
    throw new UserFacingError(
      `Can't switch from ${match.activity.sport.name} to ${newActivity.sport.name}: they are different sports`,
    );
  }

  const newMaxPlayers = newActivity.sport.playersPerTeam * 2;

  // Kickoff + deadline. When the plan says "don't move", the update must
  // carry NEITHER key — a no-op has to be a no-op, not a rewrite with
  // identical values.
  const schedule = planFormatSwitchSchedule({
    currentKickoff: match.date,
    currentActivityTime: match.activity.time,
    newActivityTime: newActivity.time,
    newDeadlineHours: newActivity.deadlineHours,
  });

  // The change's own moment: one guest DM per change (T620).
  const now = new Date();
  // The date write and the open partner asks following a moved kickoff in
  // ONE transaction (as activity-kickoff-move.ts does), so the partner
  // sweep can never see the moved game in between and send its own
  // "the game has moved" DM. The asks' ids are kept: their guests the
  // change DM does not cover still get that DM, below.
  const followedAskIds = await db.$transaction(async (tx) => {
    await tx.match.update({
      where: { id: matchId },
      data: {
        activityId: newActivity.id,
        maxPlayers: newMaxPlayers,
        ...(schedule.move
          ? {
              date: schedule.kickoff,
              attendanceDeadline: schedule.attendanceDeadline,
            }
          : {}),
      },
    });
    if (!schedule.move) return [] as string[];
    const { followMovedKickoffAsks } = await import("./partner-ask");
    return followMovedKickoffAsks(tx, { matchId, askerOrgId: match.activity.orgId, kickoff: schedule.kickoff });
  });

  // Recompute attendance statuses. Confirmed + bench players are sorted by
  // their original position (earliest IN first), the first newMaxPlayers
  // stay/become CONFIRMED, the rest become BENCH. DROPPED is untouched.
  const attendances = await db.attendance.findMany({
    where: { matchId, status: { in: ["CONFIRMED", "BENCH"] } },
    orderBy: { position: "asc" },
  });
  // Where each player stood before the recut, for the guests' DM.
  const statusesBefore = new Map(attendances.map((a) => [a.userId, a.status as string]));
  // ONE transaction for the whole recut, so the log carries a single
  // `txId` for it. A format switch is one decision that moves several
  // players at once, and reading it back as N unrelated moves would
  // misrepresent exactly the incident (2026-08-30, "Najib + Mojib +
  // Mustafa go on the bench") this history is being kept for.
  await db.$transaction(async (tx) => {
    for (let i = 0; i < attendances.length; i++) {
      const shouldBe = i < newMaxPlayers ? "CONFIRMED" : "BENCH";
      if (attendances[i].status !== shouldBe) {
        await tx.attendance.update({
          where: { id: attendances[i].id },
          data: { status: shouldBe as "CONFIRMED" | "BENCH" },
        });
        await recordAttendanceEvent(
          tx,
          {
            matchId,
            userId: attendances[i].userId,
            orgId: match.activity.orgId,
            fromStatus: attendances[i].status,
            toStatus: shouldBe,
            fromPosition: attendances[i].position,
            toPosition: attendances[i].position,
          },
          {
            cause: "format-switch",
            actorKind: "admin",
            actorUserId: p.actorUserId,
            sourceRef: `admin:switchMatchActivity:${newActivity.id}`,
            note: `squad recut to ${newMaxPlayers} places; ranked ${i + 1} by original position`,
          },
        );
      }
    }
  });

  // Queue a group announcement so the bot posts the new lineup. Server
  // creates a BotJob (text built with the updated roster); scheduler picks
  // it up on next tick.
  const fresh = await db.attendance.findMany({
    where: { matchId, status: "CONFIRMED" },
    include: { user: { select: { name: true } } },
    orderBy: { position: "asc" },
  });
  const benchList = await db.attendance.findMany({
    where: { matchId, status: "BENCH" },
    include: { user: { select: { name: true } } },
    orderBy: { position: "asc" },
  });

  // The incident was the group being told the wrong kickoff, so when the
  // switch moves it, say so in the same message. Empty when it didn't.
  const kickoffLine = renderKickoffMoveLine(schedule, lang);

  // The words live in `group-copy.ts` (pure, golden-pinned).
  const announcement = buildFormatSwitchAnnouncement({
    sportName: newActivity.sport.name,
    maxPlayers: newMaxPlayers,
    kickoffLine,
    playing: fresh.map((a) => a.user.name),
    bench: benchList.map((a) => a.user.name),
    lang,
  });
  // The club's organisers announce the list (2026-10-14, list-announcer.ts):
  // the post lists who is playing, so it goes to them, and they tell the
  // players. Same words, with a lead saying it was not posted in the group.
  if (p.groupList === false) {
    // Nothing now: see `groupList`.
  } else if (organisersAnnounce(match.activity.org)) {
    await sendAdminNotice({ orgId: match.activity.orgId, text: buildOrganiserRelay(announcement, lang) });
  } else {
    await db.botJob.create({
      data: {
        orgId: match.activity.orgId,
        kind: "group",
        text: announcement,
      },
    });
  }

  // The guests are not in the group: each one whose place did not move is
  // told by DM (T620). Never throws.
  const { tellGuestsMatchChanged } = await import("./guest-match-change");
  const told = await tellGuestsMatchChanged({
    matchId,
    before: { kickoff: match.date, maxPlayers: match.maxPlayers, statuses: statusesBefore },
    changedAt: now,
    now,
  });
  // The asks followed the moved kickoff above, so the sweep tells nobody.
  // Its moved-game DM still goes, exactly as before, to every guest of
  // those asks the change DM did not cover (moved by the recut, opted out,
  // a member of both clubs): review of 2dd9f081, 1. Never throws.
  if (followedAskIds.length > 0) {
    const { tellGuestsMoved } = await import("./partner-guest");
    for (const askId of followedAskIds) await tellGuestsMoved(askId, now, { skipUserIds: told.covered });
  }

  return { maxPlayers: newMaxPlayers, kickoff: schedule.move ? schedule.kickoff : match.date };
}
