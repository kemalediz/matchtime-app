/**
 * NO GAMES UNTIL A DECLARED DATE (2026-12-05, Kemal: "create a
 * functionality to cancel all the matches until a certain declared date").
 *
 * Monday night vets agreed a winter break on 30 Nov; on 5 Dec Kemal had to
 * say "@Match Time cancel the match" and then "cancel this match as well"
 * for 7 and 14 Dec, with 21 and 28 Dec still on and January not made yet.
 * Now one request does it, for every club (weekly or monthly, any
 * language), from every door:
 *
 *   - WhatsApp, through the one shared pipeline: the admin extractor reads
 *     `cancel_match` with `everyGame` and `untilDate` ("cancel all games
 *     until 11 January"), or `restore_match` with `everyGame` and
 *     `backFrom` ("we're back from 4 January"). HQ and the players' group
 *     reach this through `match-cancel.ts`'s own doors (the same organiser
 *     gates as a single cancel), a DM through `season-break-dm.ts`;
 *   - the activities page's "No games until" box (`setActivityPause`).
 *
 * WHAT A RANGE DOES. Every game of the weekly fixture still to come, not
 * played and not off, on or before the declared London day (included) is
 * cancelled by `cancelMatchById`, the single cancel's own core: its status,
 * a monthly club's cancelled-week credits and its guests' DMs are exactly N
 * single cancels'. Only its own "match cancelled" post is held back
 * (`announce: false`), and ONE post lists the dates and when games resume.
 * The day is written on the fixture's activities (`Activity.pausedUntil`):
 * the nightly generator makes no match for a kickoff on or before it, and
 * neither does a monthly club's list opening (`month-signup.ts`).
 *
 * LIFTING IT EARLY. The pause ends the day before the day back (or is
 * cleared), and the games the range itself called off from then on (each
 * marked with `pauseCancelKey`) come back through `restoreMatchById`, the
 * single restore's own core; one post says games are back. A game called
 * off by hand stays off. A monthly club's season break months from then
 * on are lifted too, by the months page's own writer.
 */
import { db } from "./db";
import {
  activePause,
  addDaysKey,
  checkUntilDate,
  dateFromKey,
  dateKeyOf,
  fixturesOf,
  liftPlan,
  londonDayKey,
  matchesInRange,
  pauseCancelKey,
  pauseUncountedKey,
  PAUSE_CANCEL_KIND,
  pickFixture,
  resumeKickoff,
  type Fixture,
  type FixturePick,
} from "./cancel-until-rules";
import { londonDateTimeToUtc } from "./london-time";
import { cancelUntilCopy } from "./i18n/cancel-until";
import { dayLabel, dayTimeLabel } from "./i18n/dates";
import { normaliseLang } from "./i18n/lang";
import { londonMonthStart, monthStartToDate, normaliseSquadMode } from "./squad-month-rules";

export { pauseCancelKey, pauseUncountedKey } from "./cancel-until-rules";

export type CancelUntilResult =
  | { kind: "ask-date" }
  | { kind: "bad-date"; error: "bad" | "past" | "too-far" }
  | { kind: "which"; options: string[] }
  | { kind: "none" }
  | { kind: "unchanged"; activityName: string; untilKey: string; resumes: Date | null }
  /** `cancelled`: EVERY game the range has off up to the day (a retry
   *  after a failure part way lists them all); `restored`: games it had off
   *  after a shortened day, back on. */
  | { kind: "done"; activityName: string; untilKey: string; cancelled: Date[]; restored: Date[]; resumes: Date | null; creditedGames: number };

export type LiftResult =
  | { kind: "bad-date" }
  | { kind: "which"; options: string[] }
  | { kind: "no-pause" }
  | { kind: "unchanged"; activityName: string; resumes: Date | null }
  | { kind: "lifted"; activityName: string; resumes: Date | null; restored: Date[] };

async function loadFixtures(orgId: string): Promise<Fixture[]> {
  const rows = await db.activity.findMany({
    where: { orgId, isActive: true },
    select: { id: true, name: true, dayOfWeek: true, time: true, venue: true, pausedUntil: true },
    orderBy: { createdAt: "asc" },
  });
  return fixturesOf(rows.map((r) => ({ ...r, pausedUntil: dateKeyOf(r.pausedUntil) })));
}

function choose(fixtures: Fixture[], activityId: string | null | undefined, dayPhrase: string | null | undefined): FixturePick {
  if (activityId) {
    const f = fixtures.find((x) => x.activityIds.includes(activityId));
    return f ? { kind: "one", fixture: f } : { kind: "none" };
  }
  return pickFixture(fixtures, dayPhrase);
}

/** The fixture's games in a window: every Activity of that weekly game
 *  (a format switch can move a match to another of its activities). */
function fixtureMatches(orgId: string, f: Fixture, from: Date, to: Date) {
  return db.match.findMany({
    where: { isHistorical: false, activity: { orgId, dayOfWeek: f.dayOfWeek, venue: f.venue }, date: { gt: from, lt: to } },
    select: { id: true, date: true, status: true },
    orderBy: { date: "asc" },
  });
}

/** Of these games, the ones a range called off (its marks). */
async function markedIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.sentNotification.findMany({ where: { key: { in: ids.map(pauseCancelKey) } }, select: { key: true } });
  const keys = new Set(rows.map((r) => r.key));
  return new Set(ids.filter((id) => keys.has(pauseCancelKey(id))));
}

/** Put games a range had off back on, quietly, through the single
 *  restore's own core (which clears their marks and counts a monthly list's
 *  paused game in its month: `afterPauseGameRestored`). */
async function restorePauseGames(games: ReadonlyArray<{ id: string; date: Date }>, now: Date): Promise<Date[]> {
  if (games.length === 0) return [];
  const { restoreMatchById } = await import("./match-cancel");
  const restored: Date[] = [];
  for (const m of [...games].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const r = await restoreMatchById(m.id, now, { announce: false });
    console.log(`[cancel-until] ${m.id}: back on: ${r.kind}`);
    if (r.kind === "restored") restored.push(r.date);
  }
  return restored;
}

/**
 * A game back on, by ANY door (`restoreMatchById` calls this): a range's
 * mark goes, so cancelling it by hand later is never undone by lifting a
 * break (review of 2026-12-05, item 6).
 *
 * A monthly list's paused kickoff (made CANCELLED when its month opened, so
 * not one of the month's games, `pauseUncountedKey`) is counted in now, as
 * if it had always been on (item 1): the month's `gamesScheduled` goes up
 * by one, and every regular who covered the whole month covers the new
 * whole month through the coverage writer (`setMonthMemberCoverage`), which
 * prices it with the existing rules: not paid, priced again; paid or says
 * so, the amount due follows the games and the page shows the difference; a
 * confirmed payment keeps what was paid. A regular covering only some games,
 * a pay-as-you-go player, and a closed or not yet opened month are left as
 * they are.
 */
export async function afterPauseGameRestored(matchId: string, now: Date): Promise<void> {
  const uncounted = await db.sentNotification.findUnique({ where: { key: pauseUncountedKey(matchId) }, select: { id: true } });
  if (!uncounted) {
    await db.sentNotification.deleteMany({ where: { key: { in: [pauseCancelKey(matchId)] } } });
    return;
  }
  const keys = [pauseCancelKey(matchId), pauseUncountedKey(matchId)];
  const match = await db.match.findUnique({ where: { id: matchId }, select: { date: true, activity: { select: { orgId: true, venue: true, dayOfWeek: true } } } });
  const month = match
    ? (
        await db.squadMonth.findMany({
          where: { orgId: match.activity.orgId, monthStart: monthStartToDate(londonMonthStart(match.date)), status: { not: "closed" } },
          select: { id: true, status: true, activity: { select: { venue: true, dayOfWeek: true } } },
        })
      ).find((m) => m.activity.venue === match.activity.venue && m.activity.dayOfWeek === match.activity.dayOfWeek)
    : undefined;
  if (!match || !month) {
    await db.sentNotification.deleteMany({ where: { key: { in: keys } } });
    return;
  }
  // Counted once: the count and the marks go together, under the month's lock.
  const { lockMonth } = await import("./month-signup");
  const whole = await db.$transaction(async (tx) => {
    await lockMonth(tx, month.id);
    const row = await tx.squadMonth.findUnique({ where: { id: month.id }, select: { status: true, gamesScheduled: true } });
    if (!row || row.status === "closed") {
      await tx.sentNotification.deleteMany({ where: { key: { in: keys } } });
      return [] as string[];
    }
    const members = await tx.squadMonthMember.findMany({
      where: { monthId: month.id, kind: "regular", leftAt: null },
      select: { userId: true, gamesCovered: true },
    });
    await tx.squadMonth.update({ where: { id: month.id }, data: { gamesScheduled: row.gamesScheduled + 1 } });
    await tx.sentNotification.deleteMany({ where: { key: { in: keys } } });
    return members.filter((m) => m.gamesCovered >= row.gamesScheduled).map((m) => m.userId);
  });
  if (whole.length === 0) return;
  const { setMonthMemberCoverage } = await import("./month-member-coverage");
  for (const userId of whole) {
    const r = await setMonthMemberCoverage({ squadMonthId: month.id, userId, coverage: "whole", now });
    if (!r.ok) console.error(`[cancel-until] ${matchId}: ${userId} not moved to the whole month on ${month.id}: ${r.error}`);
  }
  console.log(`[cancel-until] ${matchId}: counted in month ${month.id}, ${whole.length} whole-month regular(s) moved`);
}

const orgOf = (orgId: string) =>
  db.organisation.findUnique({ where: { id: orgId }, select: { language: true, squadMode: true, seasonBreakMonths: true } });

const untilLabel = (lang: string | null, key: string) => dayLabel(lang, new Date(`${key}T12:00:00.000Z`));

/**
 * Call off every game of one weekly fixture up to and including the
 * declared London day, and make none on or before it. `activityId` (the
 * web) names the fixture; otherwise the day named picks it, and with
 * several and none named MatchTime asks. The caller has checked the sender
 * is an owner or admin.
 */
export async function cancelUntil(input: {
  orgId: string;
  untilDate: string | null;
  dayPhrase?: string | null;
  activityId?: string | null;
  now: Date;
}): Promise<CancelUntilResult> {
  const { orgId, now } = input;
  const checked = checkUntilDate(input.untilDate, now);
  if (!checked.ok) return checked.error === "missing" ? { kind: "ask-date" } : { kind: "bad-date", error: checked.error };
  const until = checked.key;
  const picked = choose(await loadFixtures(orgId), input.activityId, input.dayPhrase);
  if (picked.kind === "none") return { kind: "none" };
  if (picked.kind === "which") return { kind: "which", options: picked.options.map((f) => f.name) };
  const f = picked.fixture;

  const previous = activePause(f.pausedUntil, now);
  const pauseChanged = f.pausedUntil !== until;
  // Every game the pause could touch: up to the later of the new day and
  // the day it replaces (a shortened pause gives back what it had off).
  const lastDay = previous && previous > until ? previous : until;
  const inWindow = await fixtureMatches(orgId, f, now, londonDateTimeToUtc(addDaysKey(lastDay, 1), "00:00"));
  const marked = await markedIds(inWindow.filter((m) => m.status === "CANCELLED").map((m) => m.id));

  // Shortened: the games this range called off after the new day come back,
  // through the single restore's own core (which also clears their marks).
  const restored = await restorePauseGames(
    inWindow.filter((m) => m.status === "CANCELLED" && marked.has(m.id) && londonDayKey(m.date) > until),
    now,
  );

  // The single cancel's own core, one game at a time, each mark written in
  // the cancel's own transaction (imported here: match-cancel.ts imports
  // this module for its doors). A throw stops here, BEFORE the post and the
  // pause: said again, every game the range has off is listed.
  const offBefore = inWindow.filter((m) => m.status === "CANCELLED" && marked.has(m.id) && londonDayKey(m.date) <= until);
  const cancelledNow: Array<{ id: string; date: Date }> = [];
  let creditedGames = 0;
  const { cancelMatchById } = await import("./match-cancel");
  for (const m of matchesInRange(inWindow, now, until)) {
    const r = await cancelMatchById(m.id, { now, announce: false, mark: { key: pauseCancelKey(m.id), kind: PAUSE_CANCEL_KIND } });
    console.log(`[cancel-until] ${m.id}: ${r.kind} (until ${until})`);
    if (r.kind !== "cancelled") continue;
    cancelledNow.push({ id: m.id, date: r.date });
    creditedGames += r.creditedGames ?? 0;
  }
  const resumes = resumeKickoff(until, f.dayOfWeek, f.time);
  if (!pauseChanged && cancelledNow.length === 0 && restored.length === 0) return { kind: "unchanged", activityName: f.name, untilKey: until, resumes };
  const cancelled = [...offBefore, ...cancelledNow].sort((a, b) => a.date.getTime() - b.date.getTime()).map((m) => m.date);

  const org = await orgOf(orgId);
  const lang = normaliseLang(org?.language);
  let creditLine = "";
  if (creditedGames > 0) {
    const { buildCancelCreditLine } = await import("./month-close-copy");
    creditLine = `\n${buildCancelCreditLine({ count: creditedGames, lang })}`;
  }
  // The one post and the pause together: both or neither.
  const post = db.botJob.create({
    data: {
      orgId,
      kind: "group",
      text:
        cancelUntilCopy(lang).groupPost({
          activityName: f.name,
          until: untilLabel(lang, until),
          dates: cancelled.map((d) => dayLabel(lang, d)),
          restored: restored.map((d) => dayLabel(lang, d)),
          resume: resumes ? dayTimeLabel(lang, resumes) : null,
        }) + creditLine,
    },
  });
  if (pauseChanged) await db.$transaction([post, db.activity.updateMany({ where: { id: { in: f.activityIds } }, data: { pausedUntil: dateFromKey(until) } })]);
  else await post;
  console.log(`[cancel-until] org ${orgId} "${f.name}": no games until ${until}, ${cancelled.length} off, ${restored.length} back on`);
  return { kind: "done", activityName: f.name, untilKey: until, cancelled, restored, resumes, creditedGames };
}

/**
 * Lift a pause early: games are back from `backFrom` (a London day, null:
 * now). The games the range called off from then on come back through the
 * single restore's own core; one post tells the players' group.
 */
export async function liftPause(input: {
  orgId: string;
  backFrom: string | null;
  dayPhrase?: string | null;
  activityId?: string | null;
  now: Date;
}): Promise<LiftResult> {
  const { orgId, now } = input;
  const today = londonDayKey(now);
  let backFrom: string | null = null;
  if (input.backFrom && input.backFrom.trim()) {
    const raw = input.backFrom.trim();
    // A day back already gone (or today) is "now".
    const c = checkUntilDate(raw, now);
    if (!c.ok && c.error !== "past") return { kind: "bad-date" };
    backFrom = c.ok && c.key > today ? c.key : null;
  }
  const fixtures = await loadFixtures(orgId);
  const paused = fixtures.filter((f) => activePause(f.pausedUntil, now) !== null);
  let f: Fixture;
  if (input.activityId) {
    const own = fixtures.find((x) => x.activityIds.includes(input.activityId!));
    if (!own || !paused.includes(own)) return { kind: "no-pause" };
    f = own;
  } else {
    const picked = pickFixture(paused, input.dayPhrase);
    if (picked.kind === "none") return { kind: "no-pause" };
    if (picked.kind === "which") return { kind: "which", options: picked.options.map((x) => x.name) };
    f = picked.fixture;
  }
  const plan = liftPlan(f.pausedUntil, backFrom, now);
  if (plan.kind === "no-pause") return { kind: "no-pause" };
  if (plan.kind === "unchanged") return { kind: "unchanged", activityName: f.name, resumes: resumeKickoff(plan.current, f.dayOfWeek, f.time) };

  // Back on: the games this range called off after the new pause. The new
  // pause is written with the post, after them, so a failure part way
  // leaves the old pause and saying it again finishes the job.
  const firstBack = plan.next ? addDaysKey(plan.next, 1) : today;
  const off = (await fixtureMatches(orgId, f, now, londonDateTimeToUtc(addDaysKey(f.pausedUntil!, 1), "00:00"))).filter(
    (m) => m.status === "CANCELLED" && londonDayKey(m.date) >= firstBack,
  );
  const marked = await markedIds(off.map((m) => m.id));
  const restored = await restorePauseGames(
    off.filter((m) => marked.has(m.id)),
    now,
  );

  const resumes = plan.next
    ? resumeKickoff(plan.next, f.dayOfWeek, f.time)
    : (restored[0] ?? [resumeKickoff(addDaysKey(today, -1), f.dayOfWeek, f.time), resumeKickoff(today, f.dayOfWeek, f.time)].find((k) => k && k.getTime() > now.getTime()) ?? null);

  const org = await orgOf(orgId);
  const lang = normaliseLang(org?.language);
  await db.$transaction([
    db.botJob.create({
      data: {
        orgId,
        kind: "group",
        text: cancelUntilCopy(lang).liftGroupPost({
          activityName: f.name,
          resume: resumes ? dayTimeLabel(lang, resumes) : null,
          restored: restored.map((d) => dayLabel(lang, d)),
        }),
      },
    }),
    db.activity.updateMany({ where: { id: { in: f.activityIds } }, data: { pausedUntil: plan.next ? dateFromKey(plan.next) : null } }),
  ]);
  console.log(`[cancel-until] org ${orgId} "${f.name}": pause lifted (now ${plan.next ?? "none"}), ${restored.length} back on`);
  return { kind: "lifted", activityName: f.name, resumes, restored };
}

export interface CancelUntilReply {
  outcome: string;
  replyText: string;
  /** A players' group post was queued (it is the announcement there). */
  posted: boolean;
  /** Something was changed (a tick in HQ). */
  changed: boolean;
  /** A line for the organiser beyond what the post says (a monthly club's
   *  break months lifted with the pause): a door whose post is the reply
   *  (the players' group) says this instead of nothing. */
  note: string | null;
}

/** "2027-01" to "2027-02". */
const nextYm = (ym: string): string => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/**
 * The season break months a "we're back" lifts (review of 2026-12-05, item
 * 5): the month of the day back and the break months running on from it,
 * never a later break apart from it ("back mid January" lifts January and a
 * February next to it, never July) nor one before it (December stays off).
 * Back now: from this month, or the next when this one is not a break.
 */
export function breakMonthsLifted(breakMonths: readonly string[], backFromKey: string | null, todayKey: string): string[] {
  const set = new Set(breakMonths);
  let m = (backFromKey ?? todayKey).slice(0, 7);
  if (backFromKey === null && !set.has(m)) m = nextYm(m);
  const out: string[] = [];
  while (set.has(m) && out.length < 24) {
    out.push(m);
    m = nextYm(m);
  }
  return out;
}

/**
 * A range said in WhatsApp, done and answered in the club's language.
 * `mode` "cancel": every game up to `untilDate`; "restore": the break is
 * over, from `backFrom` (null: now). The callers have checked the sender is
 * an owner or admin, as for a single cancel.
 */
export async function applyCancelUntilWords(p: {
  orgId: string;
  mode: "cancel" | "restore";
  untilDate: string | null;
  backFrom: string | null;
  dayPhrase: string | null;
  /** The web's activity page names the game; WhatsApp names a day, or none. */
  activityId?: string | null;
  lang: string | null;
  now: Date;
}): Promise<CancelUntilReply> {
  const lang = normaliseLang(p.lang);
  const c = cancelUntilCopy(lang);
  const say = (outcome: string, replyText: string, posted = false, changed = posted, note: string | null = null): CancelUntilReply => ({ outcome, replyText, posted, changed, note });
  const resume = (d: Date | null) => (d ? dayTimeLabel(lang, d) : null);

  if (p.mode === "cancel") {
    const r = await cancelUntil({ orgId: p.orgId, untilDate: p.untilDate, dayPhrase: p.dayPhrase, activityId: p.activityId ?? null, now: p.now });
    switch (r.kind) {
      case "ask-date":
        return say("cancel-until-ask-date", c.askDate);
      case "bad-date":
        return say("cancel-until-bad-date", c.badDate(r.error));
      case "which":
        return say("cancel-until-which", c.which({ options: r.options }));
      case "none":
        return say("cancel-until-none", c.noGames);
      case "unchanged":
        return say("cancel-until-unchanged", c.unchanged({ activityName: r.activityName, until: untilLabel(lang, r.untilKey), resume: resume(r.resumes) }));
      case "done":
        return say(
          "cancel-until-done",
          c.done({
            activityName: r.activityName,
            until: untilLabel(lang, r.untilKey),
            dates: r.cancelled.map((d) => dayLabel(lang, d)),
            restored: r.restored.map((d) => dayLabel(lang, d)),
            resume: resume(r.resumes),
          }),
          true,
        );
    }
  }

  const r = await liftPause({ orgId: p.orgId, backFrom: p.backFrom, dayPhrase: p.dayPhrase, activityId: p.activityId ?? null, now: p.now });
  if (r.kind === "bad-date") return say("cancel-until-bad-date", c.badDate("bad"));
  if (r.kind === "which") return say("cancel-until-which", c.which({ options: r.options }));
  // A monthly club's season break months the day back reaches are lifted
  // too ("we're back mid January" lifted January before 2026-12-05), by the
  // months page's own writer. Not from the web's activity page, whose
  // control is this pause only (the months page has its own).
  const org = await orgOf(p.orgId);
  let breakReply: { outcome: string; replyText: string } | null = null;
  if (!p.activityId && normaliseSquadMode(org?.squadMode) === "monthly") {
    const back = p.backFrom && /^\d{4}-\d{2}-\d{2}$/.test(p.backFrom.trim()) ? p.backFrom.trim() : null;
    const months = breakMonthsLifted(org?.seasonBreakMonths ?? [], back, londonDayKey(p.now));
    if (months.length > 0) {
      const { applySeasonBreakWords } = await import("./season-break-words");
      breakReply = await applySeasonBreakWords({ orgId: p.orgId, breakMonths: [], playMonths: months, lang, now: p.now });
    }
  }
  const withBreak = (text: string) => (breakReply ? `${text}\n${breakReply.replyText}` : text);
  if (r.kind === "lifted") {
    return say(
      "cancel-until-lifted",
      withBreak(c.lifted({ activityName: r.activityName, resume: resume(r.resumes), restored: r.restored.map((d) => dayLabel(lang, d)) })),
      true,
      true,
      breakReply?.replyText ?? null,
    );
  }
  if (r.kind === "unchanged") return say("cancel-until-lift-unchanged", withBreak(c.liftUnchanged({ activityName: r.activityName, resume: resume(r.resumes) })));
  if (breakReply) return say(breakReply.outcome, breakReply.replyText, false, breakReply.outcome === "season-break-set");
  return say("cancel-until-no-pause", c.noPause);
}
