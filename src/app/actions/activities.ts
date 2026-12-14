"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { activitySchema } from "@/lib/validations";
import { requireOrgAdmin } from "@/lib/org";
import { revalidatePath } from "next/cache";
import { londonWallClockToUtc, nextLondonKickoff } from "@/lib/london-time";
import { activityUpdateData, activityVenueReset } from "@/lib/activity-update";
import { moveGamesWithActivity } from "@/lib/activity-kickoff-move";
import { tellGuestsGamesMoved } from "@/lib/guest-match-change";
import { dropOrphanPin } from "@/lib/venue-location";
import { scheduleVenuePickResolve, scheduleVenueResolve } from "@/lib/venue-location-schedule";
import { CLEARED_VENUE_LINK } from "@/lib/venue-location-rules";
import { parseVenuePick } from "@/lib/venue-suggest-rules";
import { assertSportOfferedForGame } from "@/lib/club-sport-offer";
import { savePlayerRange } from "@/lib/player-range-save";
import { appUrl } from "@/lib/app-url";
import { weekdayLabel } from "@/lib/i18n/dates";
import { normaliseLang } from "@/lib/i18n/lang";
import { flexFormatCopy } from "@/lib/i18n/flex-format";
import { isRefusal, refusal, refusalsReturned, type Refusal } from "@/lib/action-result";

// The activities page's refusals an organiser can meet (a box filled in
// wrong, a sport not offered, a range the game cannot take, next week's
// game already made) are RETURNED as `{ ok: false, error }` and the page
// toasts them: Next hides the message of a thrown server action error in a
// production build (lib/action-result.ts). Not signed in, not an admin, a
// missing activity and another club's sport are still thrown. Every
// refusal comes before the first write.

/** What a form sends for a picked place. Anything else on it is dropped. */
type VenuePickInput = { placeId: string; sessionToken?: string | null };

export async function createActivity(formData: {
  orgId: string;
  sportId: string;
  name: string;
  dayOfWeek: number;
  time: string;
  venue: string;
  deadlineHours?: number;
  matchDurationMins?: number;
  ratingWindowHours?: number;
  /** A place picked from the suggestions under the venue box: Google's
   *  place id and the suggestions' session token, nothing else. The
   *  server asks Google what the place is; see `parseVenuePick`. */
  venuePick?: VenuePickInput | null;
}): Promise<{ ok: true } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  await requireOrgAdmin(session.user.id, formData.orgId);

  const { orgId, venuePick, ...rest } = formData;
  const pick = parseVenuePick(venuePick);
  // A box filled in wrong is refused in the words an edit uses
  // (activity-update.ts), never as the schema's raw list of issues.
  const checked = activityUpdateData(rest, { feeSplitTotal: false, venue: null });
  if (!checked.ok) return refusal(checked.error);
  const parsed = activitySchema.parse(rest);

  // The sport is this org's (stops cross-org writes) and offered: live
  // (`LIVE_SPORTS`), or one the club already plays.
  const offered = await refusalsReturned(() => assertSportOfferedForGame(orgId, parsed.sportId));
  if (isRefusal(offered)) return offered;

  const created = await db.activity.create({ data: { ...parsed, orgId }, select: { id: true } });
  // Venue location: looked up after the response, never part of the save.
  // A picked place is looked up by its id (and, if Google does not resolve
  // it, the text is looked up after all); free text is looked up as text.
  if (pick) await scheduleVenuePickResolve(created.id, session.user.id, pick);
  else await scheduleVenueResolve(created.id);

  revalidatePath("/admin/activities");
  return { ok: true };
}

export async function updateActivity(
  activityId: string,
  formData: {
    name?: string;
    sportId?: string;
    dayOfWeek?: number;
    time?: string;
    venue?: string;
    deadlineHours?: number;
    ratingWindowHours?: number;
    matchDurationMins?: number;
    isActive?: boolean;
    /** The fee per player in pounds as typed ("6", "6.50"), "" or null for
     *  none. Left out, or undefined: the fee is not touched. */
    feePerPlayer?: string | number | null;
    /** A place picked from the suggestions for the `venue` sent with it.
     *  Ignored unless `venue` is sent in the same request. */
    venuePick?: VenuePickInput | null;
  }
): Promise<{ ok: true } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const activity = await db.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw new Error("Activity not found");

  await requireOrgAdmin(session.user.id, activity.orgId);

  // Only named, checked fields are written, whatever the request carried
  // (src/lib/activity-update.ts). A field left out is left alone.
  const update = activityUpdateData(formData, { feeSplitTotal: activity.feeSplitTotal, venue: activity.venue });
  if (!update.ok) return refusal(update.error);
  const data = update.data;

  if (data.sportId) {
    const sportId = data.sportId;
    const offered = await refusalsReturned(() => assertSportOfferedForGame(activity.orgId, sportId));
    if (isRefusal(offered)) return offered;
  }

  // New venue words: the place linked to the old words is cleared in the
  // SAME write, so a stale location never stays attached to new text, and
  // the new words are looked up after the response. A change of case or
  // punctuation only is not a new venue. The venue-location columns are
  // written from here only: none is ever accepted from the request.
  //
  // A PICK (a place chosen from the suggestions for the venue sent with
  // it) always resets, even for the same words: the organiser chose this
  // exact place, so whatever was linked gives way to it. Only Google's
  // place id and the session token are kept from the request; the server
  // asks Google what the place is after the response.
  const pick = typeof data.venue === "string" ? parseVenuePick(formData?.venuePick) : null;
  const reset = pick ? CLEARED_VENUE_LINK : activityVenueReset(data, { venue: activity.venue });

  // A new day or time moves the games still to be played with it, quietly
  // and in the same transaction, so a game never says the old kickoff
  // while the activity says the new one (Kemal, 2026-11-09:
  // activity-kickoff-move.ts). A save that changes neither moves nothing.
  const games = await db.$transaction(async (tx) => {
    await tx.activity.update({ where: { id: activityId }, data: reset ? { ...data, ...reset } : data });
    return moveGamesWithActivity(tx, {
      activityId,
      orgId: activity.orgId,
      before: { dayOfWeek: activity.dayOfWeek, time: activity.time },
      after: { dayOfWeek: data.dayOfWeek ?? activity.dayOfWeek, time: data.time ?? activity.time },
      now: new Date(),
    });
  });
  // Committed: the moved games' guests hear the new kickoff by DM (T620).
  await tellGuestsGamesMoved(games?.moved ?? [], new Date());
  if (reset) {
    await dropOrphanPin(activity.venueId);
    if (pick) await scheduleVenuePickResolve(activityId, session.user.id, pick);
    else await scheduleVenueResolve(activityId);
  }

  revalidatePath("/admin/activities");
  // The matches pages read each game's kickoff.
  revalidatePath("/matches");
  revalidatePath("/");
  return { ok: true };
}

/**
 * The fewest and the most players this game is played with (2026-11-03),
 * from the edit form's two boxes: even numbers, the minimum from 2 to the
 * places and the maximum from the places up, or empty for the game's own
 * format. A box not changed is not sent (`undefined`). The same save core
 * WhatsApp uses (`player-range-save.ts`).
 */
export async function setActivityPlayerRange(
  activityId: string,
  range: { min?: number | null; max?: number | null },
): Promise<{ ok: true; minPlayers: number | null; maxPlayers: number | null } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const activity = await db.activity.findUnique({ where: { id: activityId }, select: { orgId: true, minPlayers: true, maxPlayers: true, org: { select: { language: true, openSquad: true } } } });
  if (!activity) throw new Error("Activity not found");
  await requireOrgAdmin(session.user.id, activity.orgId);
  // An open squad (2026-11-17, open-squad.ts): the minimum is the only
  // number, any whole number from 2, with no format to check it against.
  // The most box is not read (there is none while the squad has no limit).
  if (activity.org?.openSquad === true) {
    if (range.min === undefined) return { ok: true, minPlayers: activity.minPlayers, maxPlayers: activity.maxPlayers };
    const { saveOpenSquadMinimum } = await import("@/lib/open-squad-save");
    const o = await saveOpenSquadMinimum({ activityId, min: range.min, lang: activity.org.language });
    if (o.outcome === "player-range-refused") return refusal(o.replyText);
    revalidatePath("/admin/activities");
    return { ok: true, minPlayers: range.min, maxPlayers: activity.maxPlayers };
  }
  const r = await savePlayerRange({ activityId, ...range });
  if (!r.ok && r.error === "switched-match") {
    const lang = normaliseLang(activity.org?.language);
    return refusal(flexFormatCopy(lang).rangeBlocked({ activityName: r.activityName, day: weekdayLabel(lang, r.matchDate), perSide: r.perSide, backTo: r.backTo }));
  }
  if (!r.ok) {
    return refusal(
      flexFormatCopy(activity.org?.language).rangeRefused({
        error: r.error === "not-found" ? "not-a-number" : r.error,
        field: r.field,
        activityName: r.activityName,
        places: r.places,
        ceiling: r.ceiling,
        url: appUrl("/admin/activities"),
      }),
    );
  }
  revalidatePath("/admin/activities");
  return { ok: true, minPlayers: r.minPlayers, maxPlayers: r.maxPlayers };
}

/**
 * No games until a date (2026-12-05), from the activity page: `untilDate`
 * (YYYY-MM-DD, the last day off) cancels every game of this weekly game up
 * to and including it and makes none until after it; null lifts the break
 * now. The same core WhatsApp uses (`cancel-until.ts`), so the players'
 * group is told the same way. Returns the line to show.
 */
export async function setActivityPause(activityId: string, untilDate: string | null): Promise<{ ok: true; message: string } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const activity = await db.activity.findUnique({ where: { id: activityId }, select: { orgId: true, org: { select: { language: true } } } });
  if (!activity) throw new Error("Activity not found");
  await requireOrgAdmin(session.user.id, activity.orgId);
  const { applyCancelUntilWords } = await import("@/lib/cancel-until");
  const r = await applyCancelUntilWords({
    orgId: activity.orgId,
    mode: untilDate ? "cancel" : "restore",
    untilDate,
    backFrom: null,
    dayPhrase: null,
    activityId,
    lang: activity.org?.language ?? null,
    now: new Date(),
  });
  const done = r.outcome === "cancel-until-done" || r.outcome === "cancel-until-unchanged" || r.outcome === "cancel-until-lifted" || r.outcome === "cancel-until-lift-unchanged" || r.outcome === "cancel-until-no-pause";
  if (!done) return refusal(r.replyText.replace(/\*/g, ""));
  revalidatePath("/admin/activities");
  revalidatePath("/matches");
  revalidatePath("/");
  // WhatsApp bold (*...*) is not markup on the page.
  return { ok: true, message: r.replyText.replace(/\*/g, "") };
}

export async function deleteActivity(activityId: string) {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const activity = await db.activity.findUnique({ where: { id: activityId } });
  if (!activity) throw new Error("Activity not found");

  await requireOrgAdmin(session.user.id, activity.orgId);

  await db.activity.update({
    where: { id: activityId },
    data: { isActive: false },
  });

  revalidatePath("/admin/activities");
}

export async function generateMatchesForActivity(activityId: string): Promise<{ ok: true } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");

  const activity = await db.activity.findUnique({
    where: { id: activityId },
    include: { sport: true },
  });
  if (!activity) throw new Error("Activity not found");

  await requireOrgAdmin(session.user.id, activity.orgId);

  // `activity.time` is a London wall clock. The same helper as the
  // nightly cron: `setHours()` on the server clock (UTC on Vercel) put
  // every British Summer Time match an hour late.
  const matchDate = nextLondonKickoff(new Date(), activity.dayOfWeek, activity.time);

  // One match per activity per London day.
  const startOfDay = londonWallClockToUtc(matchDate, "00:00");
  const endOfDay = londonWallClockToUtc(new Date(matchDate.getTime() + 24 * 60 * 60 * 1000), "00:00");

  const existing = await db.match.findFirst({
    where: { activityId, date: { gte: startOfDay, lt: endOfDay } },
  });
  if (existing) return refusal("Match already exists for this date");

  const deadline = new Date(matchDate.getTime() - activity.deadlineHours * 60 * 60 * 1000);

  await db.match.create({
    data: {
      activityId,
      date: matchDate,
      maxPlayers: activity.sport.playersPerTeam * 2,
      attendanceDeadline: deadline,
    },
  });

  revalidatePath("/matches");
  revalidatePath("/admin/activities");
  revalidatePath("/");
  return { ok: true };
}
