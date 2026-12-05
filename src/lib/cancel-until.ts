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
  pickFixture,
  resumeKickoff,
  type Fixture,
  type FixturePick,
} from "./cancel-until-rules";
import { londonDateTimeToUtc } from "./london-time";
import { cancelUntilCopy } from "./i18n/cancel-until";
import { dayLabel, dayTimeLabel } from "./i18n/dates";
import { normaliseLang } from "./i18n/lang";
import { normaliseSquadMode } from "./squad-month-rules";

/** The record of a game a range called off: only those come back when the
 *  pause is lifted early. */
export const pauseCancelKey = (matchId: string): string => `cancel-until:${matchId}`;
const PAUSE_CANCEL_KIND = "cancel-until";

export type CancelUntilResult =
  | { kind: "ask-date" }
  | { kind: "bad-date"; error: "bad" | "past" | "too-far" }
  | { kind: "which"; options: string[] }
  | { kind: "none" }
  | { kind: "unchanged"; activityName: string; untilKey: string; resumes: Date | null }
  | { kind: "done"; activityName: string; untilKey: string; cancelled: Date[]; resumes: Date | null; creditedGames: number };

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

  const pauseChanged = f.pausedUntil !== until;
  if (pauseChanged) await db.activity.updateMany({ where: { id: { in: f.activityIds } }, data: { pausedUntil: dateFromKey(until) } });

  const inWindow = await fixtureMatches(orgId, f, now, londonDateTimeToUtc(addDaysKey(until, 1), "00:00"));
  const cancelled: Date[] = [];
  let creditedGames = 0;
  // The single cancel's own core, one game at a time (imported here:
  // match-cancel.ts imports this module for its doors).
  const { cancelMatchById } = await import("./match-cancel");
  for (const m of matchesInRange(inWindow, now, until)) {
    const r = await cancelMatchById(m.id, { now, announce: false });
    console.log(`[cancel-until] ${m.id}: ${r.kind} (until ${until})`);
    if (r.kind !== "cancelled") continue;
    cancelled.push(r.date);
    creditedGames += r.creditedGames ?? 0;
    await db.sentNotification.create({ data: { key: pauseCancelKey(m.id), kind: PAUSE_CANCEL_KIND, matchId: m.id } }).catch(() => undefined);
  }
  const resumes = resumeKickoff(until, f.dayOfWeek, f.time);
  if (!pauseChanged && cancelled.length === 0) return { kind: "unchanged", activityName: f.name, untilKey: until, resumes };

  const org = await orgOf(orgId);
  const lang = normaliseLang(org?.language);
  let creditLine = "";
  if (creditedGames > 0) {
    const { buildCancelCreditLine } = await import("./month-close-copy");
    creditLine = `\n${buildCancelCreditLine({ count: creditedGames, lang })}`;
  }
  await db.botJob.create({
    data: {
      orgId,
      kind: "group",
      text:
        cancelUntilCopy(lang).groupPost({
          activityName: f.name,
          until: untilLabel(lang, until),
          dates: cancelled.map((d) => dayLabel(lang, d)),
          resume: resumes ? dayTimeLabel(lang, resumes) : null,
        }) + creditLine,
    },
  });
  console.log(`[cancel-until] org ${orgId} "${f.name}": no games until ${until}, ${cancelled.length} cancelled`);
  return { kind: "done", activityName: f.name, untilKey: until, cancelled, resumes, creditedGames };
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

  await db.activity.updateMany({ where: { id: { in: f.activityIds } }, data: { pausedUntil: plan.next ? dateFromKey(plan.next) : null } });

  // Back on: the games this range called off after the new pause.
  const firstBack = plan.next ? addDaysKey(plan.next, 1) : today;
  const off = (await fixtureMatches(orgId, f, now, londonDateTimeToUtc(addDaysKey(f.pausedUntil!, 1), "00:00"))).filter(
    (m) => m.status === "CANCELLED" && londonDayKey(m.date) >= firstBack,
  );
  const marked = new Set(
    off.length === 0
      ? []
      : (await db.sentNotification.findMany({ where: { key: { in: off.map((m) => pauseCancelKey(m.id)) } }, select: { key: true } })).map((r) => r.key),
  );
  const { restoreMatchById } = await import("./match-cancel");
  const restored: Date[] = [];
  const restoredKeys: string[] = [];
  for (const m of off.filter((x) => marked.has(pauseCancelKey(x.id)))) {
    const r = await restoreMatchById(m.id, now, { announce: false });
    console.log(`[cancel-until] ${m.id}: restore on lifting the pause: ${r.kind}`);
    if (r.kind !== "restored") continue;
    restored.push(r.date);
    restoredKeys.push(pauseCancelKey(m.id));
  }
  if (restoredKeys.length > 0) await db.sentNotification.deleteMany({ where: { key: { in: restoredKeys } } });

  const resumes = plan.next
    ? resumeKickoff(plan.next, f.dayOfWeek, f.time)
    : (restored[0] ?? [resumeKickoff(addDaysKey(today, -1), f.dayOfWeek, f.time), resumeKickoff(today, f.dayOfWeek, f.time)].find((k) => k && k.getTime() > now.getTime()) ?? null);

  const org = await orgOf(orgId);
  const lang = normaliseLang(org?.language);
  await db.botJob.create({
    data: {
      orgId,
      kind: "group",
      text: cancelUntilCopy(lang).liftGroupPost({
        activityName: f.name,
        resume: resumes ? dayTimeLabel(lang, resumes) : null,
        restored: restored.map((d) => dayLabel(lang, d)),
      }),
    },
  });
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
  const say = (outcome: string, replyText: string, posted = false, changed = posted): CancelUntilReply => ({ outcome, replyText, posted, changed });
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
          c.done({ activityName: r.activityName, until: untilLabel(lang, r.untilKey), dates: r.cancelled.map((d) => dayLabel(lang, d)), resume: resume(r.resumes) }),
          true,
        );
    }
  }

  const r = await liftPause({ orgId: p.orgId, backFrom: p.backFrom, dayPhrase: p.dayPhrase, activityId: p.activityId ?? null, now: p.now });
  if (r.kind === "bad-date") return say("cancel-until-bad-date", c.badDate("bad"));
  if (r.kind === "which") return say("cancel-until-which", c.which({ options: r.options }));
  // A monthly club's season break months from the day back on are lifted
  // too ("we're back mid January" lifted January before 2026-12-05), by the
  // months page's own writer. Not from the web's activity page, whose
  // control is this pause only (the months page has its own).
  const org = await orgOf(p.orgId);
  let breakReply: { outcome: string; replyText: string } | null = null;
  if (!p.activityId && normaliseSquadMode(org?.squadMode) === "monthly") {
    const from = (p.backFrom && /^\d{4}-\d{2}-\d{2}$/.test(p.backFrom.trim()) ? p.backFrom.trim() : londonDayKey(p.now)).slice(0, 7);
    const months = (org?.seasonBreakMonths ?? []).filter((m) => m >= from).sort();
    if (months.length > 0) {
      const { applySeasonBreakWords } = await import("./season-break-words");
      breakReply = await applySeasonBreakWords({ orgId: p.orgId, breakMonths: [], playMonths: months, lang, now: p.now });
    }
  }
  const withBreak = (text: string) => (breakReply ? `${text}\n${breakReply.replyText}` : text);
  if (r.kind === "lifted") {
    return say("cancel-until-lifted", withBreak(c.lifted({ activityName: r.activityName, resume: resume(r.resumes), restored: r.restored.map((d) => dayLabel(lang, d)) })), true);
  }
  if (r.kind === "unchanged") return say("cancel-until-lift-unchanged", withBreak(c.liftUnchanged({ activityName: r.activityName, resume: resume(r.resumes) })));
  if (breakReply) return say(breakReply.outcome, breakReply.replyText, false, breakReply.outcome === "season-break-set");
  return say("cancel-until-no-pause", c.noPause);
}
