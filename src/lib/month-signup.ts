/**
 * Monthly squad, slice 3: the month opens and people sign up, the
 * database side (2026-10-06).
 * Plan: MDs/monthly-squad-plan-2026-10-05.md, sections 4.1 and 6.2.
 *
 * For a club on `squadMode = "monthly"` ONLY. Every entry point reads the
 * club's mode first and returns before any other query or write for a
 * club on "weekly" (Sutton FC and every club before this).
 *
 *   openDueMonthLists(orgId)   N days before a month's first game, 10:00
 *                              London: the month's matches exist, the
 *                              month is created "open" and this month's
 *                              regulars are carried onto it. Called by the
 *                              due-posts poll. Once per club-month.
 *   advanceSignupMonths(orgId) a day later sign-up ends: the month goes
 *                              "running" and the weekly flow (slice 5)
 *                              takes it from there.
 *   applySignup()              ONE person's choice (in, PAYG, out), from
 *                              any door, under the club-month's lock.
 *   handleSignupPaste()        door 1: a pasted list. Only the sender's
 *                              own line; never creates a player.
 *   handleSignupMessage()      door 2: "IN FOR NOVEMBER", or the bare
 *                              word as a reply to the list.
 *   signupListPosts()          the list post, for `computeDuePosts`.
 *
 * The rules are pure and live in `month-signup-rules.ts`. Nothing here
 * calls a model. A month a club started part-way through (plan 4.5) has
 * no sign-up: it is "running" from the start and never read as "open".
 */
import { PAYMENT_FLAGS_SELECT, paymentMessagesOn } from "./payment-messages";
import { db } from "./db";
import { ORDINARY_MEMBER_WHERE } from "@/lib/guest-membership";
import { sendAdminNotice } from "./admin-channel";
import { appUrl } from "./app-url";
import { isClubOperational } from "./club-approval-state";
import { SETUP_STAGE_SELECT, isClubSettingUp } from "./club-setup-rules";
import { formatLondon, londonDateTimeToUtc } from "./london-time";
import { PAUSE_CANCEL_KIND, PAUSE_UNCOUNTED_KIND, dateKeyOf, isPausedKickoff, monthFullyPaused, pauseCancelKey, pauseUncountedKey } from "./cancel-until-rules";
import { hasMatchForSlot, isSameRecurringFixture, type RecurringFixtureKey } from "./match-slot";
import type { MonthlyReading } from "./monthly-reader-prompt";
import { weekListHash } from "./monthly-week-rules";
import { adminNoticeSendAfter } from "./rolling-squad-rules";
import { loadClubQuietHours } from "./club-quiet-hours";
import { QUIET_HOURS_SELECT, quietHoursOf, type QuietHours } from "./message-hours";
import {
  buildSignupListPost,
  buildSignupLockedDm,
  buildSignupPasteOthersDm,
  buildSignupPaygDm,
  buildSignupUnknownDaysDm,
  buildSignupWaitingAdminNotice,
  buildSignupWaitingDm,
} from "./month-signup-copy";
import {
  WAITING_NOTE,
  pastedLineOf,
  joinAskGames,
  benchCountOnPlace,
  buildSignupList,
  decideSignup,
  decideSignupListPost,
  firstKickoffOf,
  heldNudgeDue,
  isDaytime,
  monthGames,
  monthStarted,
  listOpenDue,
  listOpensAt,
  mayJoinStartedMonth,
  monthKickoffs,
  nextMonthStart,
  planCarryOver,
  previousMonthStart,
  reconcileSignupPaste,
  signupEndsAt,
  signupPasteShowsSameList,
  type MonthMatchDay,
  type SignupChoice,
  type SignupMember,
  type SignupNotAdded,
  type SignupOutcome,
  type SignupPaidClaim,
  type SignupRosterMember,
} from "./month-signup-rules";
import { carryFromMonthStart, fitGamesCount, isBreakMonth, londonMonthStart, monthStartToDate, normaliseSquadMode } from "./squad-month-rules";
import { monthSetupCopy } from "./i18n/month-setup";
import { dayLabel, monthNameLabel } from "./i18n/dates";
import { t } from "./i18n/t";
import { monthRegularCap, monthSignupCap } from "./open-squad";

const LIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] as const;
const HOUR_MS = 60 * 60 * 1000;

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

/** Every once-only key of the sign-up starts with this, so one sweep can
 *  clear the old ones. Slice 5's list keys are `<matchId>:month-list:`. */
export function signupKeyPrefix(orgId: string): string {
  return `org-${orgId}:msu:`;
}

/** The key prefix of every "the group has seen this sign-up list" row. */
export function signupListKeyPrefix(orgId: string, monthId: string): string {
  return `${signupKeyPrefix(orgId)}list:${monthId}:`;
}

/** Claim a once-only key. False when it was already claimed. */
async function claimOnce(key: string, kind: string): Promise<boolean> {
  try {
    await db.sentNotification.create({ data: { key, kind } });
    return true;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

/** One writer at a time per club-month: members, slots, money. Slice 4's
 *  pricing and payment writes take this same lock. */
export async function lockMonth(tx: Tx, monthId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`squad-month:${monthId}`}))`;
}

// ── Loading ────────────────────────────────────────────────────────────

export interface SignupMonth {
  id: string;
  orgId: string;
  activityId: string;
  activityName: string;
  /** "2026-11-01". */
  monthStart: string;
  /** 1 to 12. */
  monthNumber: number;
  status: string;
  /** Sign-up is open: the month's status is "open". */
  open: boolean;
  listOpenedAt: Date | null;
  /** The month's games: the fixture's calendar minus the cancelled weeks. */
  kickoffs: Date[];
  /** An organiser started this month part-way through (plan 4.5). */
  startedMidMonth: boolean;
  firstKickoff: Date;
  /** When sign-up ends. Null for a month with no sign-up (started part-way). */
  endsAt: Date | null;
  /** The regular places: the format's squad size. */
  maxRegulars: number;
  fixture: RecurringFixtureKey;
  /** The month's matches that exist and are not cancelled, by London day. */
  matches: Array<MonthMatchDay & { date: Date; status: string }>;
  /** Everybody on the month who is still in the club, OUT ones included. */
  members: Array<SignupMember & SignupMemberMoney>;
  /** Slice 4. Null until the organiser sets a price. */
  sharePerGamePence: number | null;
  concessionPerGamePence: number | null;
  venueCostPence: number | null;
  payByAt: Date | null;
  pricedAt: Date | null;
  summarySentAt: Date | null;
  /** A day in the month the regulars were carried over from, or null. */
  carriedFrom: Date | null;
  language: string | null;
}

/** What a member's row knows of money (slice 4). Read only here. */
export interface SignupMemberMoney {
  tier: string;
  gamesCovered: number;
  /** "4 only" (2026-10-29): NULL is every game. */
  gamesCommitted: number | null;
  creditsApplied: number;
  amountDuePence: number | null;
  paidClaimedAt: Date | null;
  /** What was confirmed, else what was claimed, else null. */
  paidPence: number | null;
}

const MONTH_SELECT = {
  id: true,
  orgId: true,
  activityId: true,
  monthStart: true,
  status: true,
  listOpenedAt: true,
  startedMidMonthAt: true,
  sharePerGamePence: true,
  concessionPerGamePence: true,
  venueCostPence: true,
  payByAt: true,
  pricedAt: true,
  summarySentAt: true,
  regularCapFloor: true,
  activity: {
    select: { name: true, venue: true, dayOfWeek: true, time: true, sport: { select: { playersPerTeam: true } } },
  },
  org: { select: { language: true, openSquad: true } },
  members: {
    orderBy: { createdAt: "asc" },
    select: {
      userId: true,
      kind: true,
      tier: true,
      slot: true,
      note: true,
      leftAt: true,
      source: true,
      paidAt: true,
      paidClaimedAt: true,
      paidAmountPence: true,
      paidClaimedAmountPence: true,
      gamesCovered: true,
      gamesCommitted: true,
      creditsApplied: true,
      amountDuePence: true,
      paygMatchIds: true,
      user: { select: { name: true } },
    },
  },
} as const;

/** The matches of one fixture in one London month, cancelled ones flagged. */
async function loadAllMonthMatches(
  client: Pick<Tx, "match">,
  fixture: RecurringFixtureKey,
  monthStart: string,
): Promise<Array<MonthMatchDay & { date: Date; status: string }>> {
  const from = londonDateTimeToUtc(monthStart, "00:00");
  const to = londonDateTimeToUtc(nextMonthStart(monthStart), "00:00");
  const rows = await client.match.findMany({
    where: { activity: { orgId: fixture.orgId }, isHistorical: false, date: { gte: from, lt: to } },
    select: { id: true, date: true, status: true, activity: { select: { orgId: true, venue: true, dayOfWeek: true } } },
    orderBy: { date: "asc" },
  });
  return rows
    .filter((m) => isSameRecurringFixture(m.activity, fixture))
    .map((m) => ({ matchId: m.id, day: Number(formatLondon(m.date, "d")), date: m.date, status: m.status }));
}

/** The same, cancelled ones left out. */
async function loadMonthMatches(client: Pick<Tx, "match">, fixture: RecurringFixtureKey, monthStart: string) {
  return (await loadAllMonthMatches(client, fixture, monthStart)).filter((m) => m.status !== "CANCELLED");
}

type MonthRow = NonNullable<Awaited<ReturnType<typeof loadMonthRow>>>;
function loadMonthRow(monthId: string) {
  return db.squadMonth.findUnique({ where: { id: monthId }, select: MONTH_SELECT });
}

async function toSignupMonth(row: MonthRow): Promise<SignupMonth | null> {
  const monthStart = row.monthStart.toISOString().slice(0, 10);
  const calendar = monthKickoffs(monthStart, row.activity.dayOfWeek, row.activity.time);
  const fixture = { orgId: row.orgId, venue: row.activity.venue, dayOfWeek: row.activity.dayOfWeek };
  const ids = row.members.map((m) => m.userId);
  const [allMatches, here] = await Promise.all([
    loadAllMonthMatches(db, fixture, monthStart),
    ids.length === 0
      ? Promise.resolve([])
      : db.membership.findMany({ where: { orgId: row.orgId, userId: { in: ids }, leftAt: null, user: { isActive: true } }, select: { userId: true } }),
  ]);
  const inClub = new Set(here.map((h) => h.userId));
  const matches = allMatches.filter((m) => m.status !== "CANCELLED");
  // THE MONTH'S GAMES: the fixture's calendar minus the cancelled weeks
  // (`monthGames`), never the Match rows that happen to exist. A month
  // started part-way has one row; it is still a four-game month.
  const kickoffs = monthGames({ calendar, matches: allMatches.map((m) => ({ date: m.date, cancelled: m.status === "CANCELLED" })) });
  if (kickoffs.length === 0) return null;
  return {
    id: row.id,
    orgId: row.orgId,
    activityId: row.activityId,
    activityName: row.activity.name,
    monthStart,
    monthNumber: Number(monthStart.slice(5, 7)),
    status: row.status,
    open: row.status === "open",
    listOpenedAt: row.listOpenedAt,
    startedMidMonth: row.startedMidMonthAt !== null,
    kickoffs,
    firstKickoff: kickoffs[0],
    endsAt: row.listOpenedAt ? signupEndsAt(row.listOpenedAt, kickoffs[0]) : null,
    // An open squad (open-squad.ts) has no cap on its regulars; switched
    // off part-way through this month, room for those already signed.
    maxRegulars: monthSignupCap({ playersPerTeam: row.activity.sport.playersPerTeam, openSquad: row.org?.openSquad, capFloor: row.regularCapFloor }),
    fixture,
    matches,
    // Somebody who has left the group is not on the list. Their row stays
    // (it may know of money); it is simply not read here.
    members: row.members
      .filter((m) => inClub.has(m.userId))
      .map((m) => ({
        userId: m.userId,
        name: m.user.name ?? "",
        kind: m.kind === "payg" ? "payg" : "regular",
        tier: m.tier,
        slot: m.slot,
        waiting: m.kind === "payg" && m.note === WAITING_NOTE,
        out: m.leftAt !== null,
        paid: m.paidAt ? "confirmed" : m.paidClaimedAt ? "claimed" : "none",
        paygMatchIds: m.paygMatchIds,
        gamesCovered: m.gamesCovered,
        gamesCommitted: m.gamesCommitted,
        creditsApplied: m.creditsApplied,
        amountDuePence: m.amountDuePence,
        paidClaimedAt: m.paidClaimedAt,
        paidPence: m.paidAt ? m.paidAmountPence : m.paidClaimedAt ? m.paidClaimedAmountPence : null,
      })),
    sharePerGamePence: row.sharePerGamePence,
    concessionPerGamePence: row.concessionPerGamePence,
    venueCostPence: row.venueCostPence,
    payByAt: row.payByAt,
    pricedAt: row.pricedAt,
    summarySentAt: row.summarySentAt,
    carriedFrom: row.members.some((m) => m.source === "carry-over") ? monthStartToDate(previousMonthStart(monthStart)) : null,
    language: row.org.language,
  };
}

/** One month, as the sign-up sees it. Null for a club on "weekly". */
export async function loadSignupMonth(monthId: string): Promise<SignupMonth | null> {
  const row = await loadMonthRow(monthId);
  if (!row) return null;
  const org = await db.organisation.findUnique({ where: { id: row.orgId }, select: { squadMode: true } });
  if (!org || normaliseSquadMode(org.squadMode) !== "monthly") return null;
  return toSignupMonth(row);
}

/** Has this month started (`monthStarted`)? Then no sign-up door joins it. */
export function hasStarted(m: Pick<SignupMonth, "firstKickoff" | "startedMidMonth">, now: Date): boolean {
  return monthStarted({ firstKickoff: m.firstKickoff, startedMidMonthAt: m.startedMidMonth ? m.firstKickoff : null, now });
}

/**
 * The months of a club that somebody can still JOIN: not closed, and its
 * first game not kicked off yet. The caller has checked the club is monthly.
 */
export async function loadJoinableMonths(orgId: string, now: Date = new Date()): Promise<SignupMonth[]> {
  return (await loadLiveMonths(orgId, now)).filter((m) => !hasStarted(m, now));
}

/**
 * This London month's and the next's months of a club that are not closed.
 * ONE read per poll: the sweep loads them and hands them to the posts
 * (`computeDuePosts`), so an open month costs the poll no second read.
 */
export async function loadLiveMonths(orgId: string, now: Date = new Date()): Promise<SignupMonth[]> {
  const current = londonMonthStart(now);
  const rows = await db.squadMonth.findMany({
    where: {
      orgId,
      status: { in: ["open", "priced", "running"] },
      monthStart: { in: [monthStartToDate(current), monthStartToDate(nextMonthStart(current))] },
    },
    select: MONTH_SELECT,
    orderBy: { monthStart: "asc" },
  });
  const out: SignupMonth[] = [];
  for (const row of rows) {
    const m = await toSignupMonth(row);
    if (m) out.push(m);
  }
  return out;
}

// ── The list opens (plan 4.1) ──────────────────────────────────────────

/**
 * Open every month list of a club that is due: N days before the month's
 * first game, from 10:00 London, in waking hours. For this London month
 * (a club that switched to monthly before its first game) and the next.
 *
 * One month per recurring FIXTURE, not per Activity: a club with two
 * formats of the same weekly game has one list. The Activity is the one
 * the month before used, else the fixture's oldest active one.
 *
 * Idempotent under retries and concurrent polls: the unique key (club,
 * fixture, month) decides, and the loser writes nothing.
 */
export async function openDueMonthLists(orgId: string, now: Date = new Date()): Promise<string[]> {
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: {
      squadMode: true,
      monthListOpensDaysBefore: true,
      seasonBreakMonths: true,
      language: true,
      approvalStatus: true,
      dormantAt: true,
      billingStatus: true,
      ...QUIET_HOURS_SELECT,
    },
  });
  if (!org || normaliseSquadMode(org.squadMode) !== "monthly" || !isClubOperational(org)) return [];
  const quiet = quietHoursOf(org);
  if (!isDaytime(now, quiet)) return [];

  const opened: string[] = [];
  for (const { monthStart, activity, prior, first } of await comingMonthPlans(orgId, org.seasonBreakMonths, now)) {
    if (!listOpenDue({ now, opensAt: listOpensAt(first, org.monthListOpensDaysBefore), firstKickoff: first, quiet })) continue;
    // THE FIRST MONTH IS THE ORGANISER'S (A1, 2026-10-29). With no month
    // before it to carry regulars from, MatchTime has no list of its own:
    // the group may well have one going already (Vets MNF joined with 11
    // names pasted). It posts nothing for this month and tells the
    // organisers, once, to start it from their list or open it empty.
    if (!prior) {
      await tellMonthHeld({ orgId, activityId: activity.id, monthStart, firstKickoff: first, lang: org.language, now });
      continue;
    }
    try {
      const id = await openMonthList({ orgId, activity, monthStart, previousMonthId: prior.id, now });
      if (id) opened.push(id);
    } catch (err) {
      // One fixture's failure must not stop the others; the transaction
      // rolled back, so the next poll retries.
      console.error(`[month-signup] opening ${monthStart} for activity ${activity.id} failed:`, err);
    }
  }
  return opened;
}

/**
 * A club's FIRST month that will be held for its organiser (A1) but is not
 * held yet: no month before it to carry regulars from, its first game
 * still to come. The hold itself (`tellMonthHeld`, the organiser's notice)
 * waits for the list to be due, 10:00 N days before that game, but the
 * group announcement of the game is due from 09:00 (Vets sandbox A2, 14
 * Dec 2026: Mon 4 Jan was announced at 09:00 on 28 Dec, an hour before
 * January was held). The scheduler counts these months as held from the
 * start (`bot-scheduler.ts`), so the group hears nothing of a month before
 * its hold. The same plan as `openDueMonthLists`, so the two never differ.
 * Read only; writes nothing and sends nothing.
 */
export async function firstMonthsAwaitingHold(
  orgId: string,
  now: Date = new Date(),
): Promise<Array<{ monthStart: string; fixture: { orgId: string; venue: string; dayOfWeek: number } }>> {
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { seasonBreakMonths: true, approvalStatus: true, dormantAt: true, billingStatus: true },
  });
  // A club MatchTime does not act for is never held (`openDueMonthLists`).
  if (!org || !isClubOperational(org)) return [];
  return (await comingMonthPlans(orgId, org.seasonBreakMonths, now))
    .filter((p) => !p.prior && now.getTime() < p.first.getTime())
    .map((p) => ({ monthStart: p.monthStart, fixture: { orgId, venue: p.activity.venue, dayOfWeek: p.activity.dayOfWeek } }));
}

type PlanActivity = {
  id: string;
  venue: string;
  dayOfWeek: number;
  time: string;
  deadlineHours: number;
  pausedUntil: Date | null;
  sport: { playersPerTeam: number };
};

/**
 * PLAN, read only: this London month's and the next's months a club does
 * not have yet, one per recurring fixture, each with the Activity it runs
 * on, the month it carries its regulars from (null: the club's first, held
 * for its organiser) and its first game. Break months and months a pause
 * covers whole are left out. `openDueMonthLists` acts on these when the
 * list is due; `firstMonthsAwaitingHold` reads the first months from them.
 */
async function comingMonthPlans(
  orgId: string,
  seasonBreakMonths: string[] | null | undefined,
  now: Date,
): Promise<Array<{ monthStart: string; activity: PlanActivity; prior: { id: string } | null; first: Date }>> {
  const org = { seasonBreakMonths };
  const current = londonMonthStart(now);
  const next = nextMonthStart(current);
  // The months a new month may carry its regulars from: the one before,
  // stepping back over the club's break months (A3).
  const activities = await db.activity.findMany({
    where: { orgId, isActive: true },
    select: { id: true, venue: true, dayOfWeek: true, time: true, deadlineHours: true, pausedUntil: true, sport: { select: { playersPerTeam: true } } },
    orderBy: { createdAt: "asc" },
  });
  const carryFrom = (monthStart: string) => carryFromMonthStart(monthStart, org.seasonBreakMonths);
  // NO GAMES UNTIL A DATE (2026-12-05, cancel-until.ts): the months a new
  // month may carry from, the one before first, then on back while the
  // club's pause covers the month whole (no month was made for it). The
  // first of them the fixture has a month for is the one carried.
  const carryChain = (monthStart: string): string[] => {
    const out = [carryFrom(monthStart)];
    for (let n = 0; n < 12; n++) {
      const last = out[out.length - 1];
      if (!activities.some((a) => monthFullyPaused(last, a.dayOfWeek, a.time, dateKeyOf(a.pausedUntil)))) break;
      out.push(carryFrom(last));
    }
    return out;
  };
  const months = await db.squadMonth.findMany({
    where: { orgId, monthStart: { in: [...new Set([...carryChain(current), ...carryChain(next), current, next])].map(monthStartToDate) } },
    select: { id: true, monthStart: true, activityId: true, activity: { select: { venue: true, dayOfWeek: true } } },
  });
  const fixtureKey = (a: { venue: string; dayOfWeek: number }) => `${a.dayOfWeek}|${a.venue}`;
  const monthsOf = (monthStart: string) => months.filter((m) => m.monthStart.toISOString().slice(0, 10) === monthStart);

  const plans: Array<{ monthStart: string; activity: PlanActivity; prior: { id: string } | null; first: Date }> = [];
  // A season break (A3): no list, no month, no matches. The month after
  // opens as usual, carrying the regulars of the last month played.
  for (const monthStart of [current, next].filter((m) => !isBreakMonth(org.seasonBreakMonths, m))) {
    const have = new Set(monthsOf(monthStart).map((m) => fixtureKey(m.activity)));
    const chain = carryChain(monthStart);
    const done = new Set<string>();
    for (const a of activities) {
      const key = fixtureKey(a);
      if (have.has(key) || done.has(key)) continue;
      done.add(key);
      // The Activity the month before used, when it is still active.
      const prior = chain.map((c) => monthsOf(c).find((m) => fixtureKey(m.activity) === key)).find(Boolean);
      const activity = (prior && activities.find((x) => x.id === prior.activityId)) || a;
      // The month's first game after any pause (cancel-until.ts): a month
      // the pause covers has none, so no list, no month and no notice.
      const pause = dateKeyOf(activity.pausedUntil);
      const first = pause === null ? firstKickoffOf(monthStart, activity.dayOfWeek, activity.time) : (monthKickoffs(monthStart, activity.dayOfWeek, activity.time).find((k) => !isPausedKickoff(k, pause)) ?? null);
      if (!first) continue;
      plans.push({ monthStart, activity, prior: prior ? { id: prior.id } : null, first });
    }
  }
  return plans;
}

/**
 * A month MatchTime will not open by itself (A1): tell the organisers
 * once per month and fixture, in the club's language, what to do. Never
 * throws: the poll carries on.
 */
async function tellMonthHeld(args: { orgId: string; activityId: string; monthStart: string; firstKickoff: Date; lang: string | null; now: Date }): Promise<void> {
  try {
    const month = monthNameLabel(args.lang, args.firstKickoff);
    const heldKey = `${signupKeyPrefix(args.orgId)}held:${args.monthStart}:${args.activityId}`;
    // READ before claiming (Disk IO, 2026-11-25). This runs on every 30 s
    // poll until the month starts, and an INSERT that fails on the unique
    // key still writes a dead row to the WAL. The keys stay the race guard.
    const notice = await db.sentNotification.findUnique({ where: { key: heldKey }, select: { createdAt: true } });
    const first = notice ? false : await claimOnce(heldKey, "admin-notice");
    // The day before the month's first game (or later that day), still not
    // started: ONE more nudge, never in the same poll as the first notice
    // and so never before it (PR #464 review). Worded from the kick-off
    // itself, so it is right on whichever day it goes out. Until then
    // nothing, weekly or monthly, is posted for the month
    // (`bot-scheduler.ts` reads the held key).
    if (!first) {
      // Never within 12 hours of the first notice (PR #464 review, round 3).
      // A poll that lost the race for the first notice has no row in hand
      // and simply waits for the next poll.
      if (!notice || !heldNudgeDue({ now: args.now, firstKickoff: args.firstKickoff, firstNoticeAt: notice.createdAt })) return;
      const againKey = `${signupKeyPrefix(args.orgId)}held-again:${args.monthStart}:${args.activityId}`;
      if (await db.sentNotification.findUnique({ where: { key: againKey }, select: { id: true } })) return;
      if (!(await claimOnce(againKey, "admin-notice"))) return;
      await sendAdminNotice({
        orgId: args.orgId,
        now: args.now,
        nextPath: "/admin/months",
        text: (link) => monthSetupCopy(args.lang).held_nudge({ month, day: dayLabel(args.lang, args.firstKickoff), link: link || appUrl("/admin/months") }),
      });
      return;
    }
    await sendAdminNotice({
      orgId: args.orgId,
      now: args.now,
      nextPath: "/admin/months",
      text: (link, audience) => monthSetupCopy(args.lang).held_notice({ month, link: link || appUrl("/admin/months"), inGroup: audience === "group" }),
    });
  } catch (err) {
    console.error(`[month-signup] telling the organisers ${args.monthStart} waits for their list failed:`, err);
  }
}

/** What an organiser's list starts a coming month with (A1): the member
 *  rows and the credits they came in with, worked out from the month's
 *  game count once it is known inside the transaction. An error refuses
 *  the whole start and writes nothing. */
export type ComingMonthSeed = (games: number) =>
  | { ok: true; members: Array<Record<string, unknown> & { userId: string }>; credits: Array<Record<string, unknown> & { userId: string }>; startedByUserId: string }
  | { ok: false; error: string };

export class SeedRefused extends Error {
  constructor(public readonly reason: string) {
    super(`seed refused: ${reason}`);
  }
}

/**
 * Open one month's list: the month's matches made, the month created
 * "open", and its regulars written. Called by the poll for a month that
 * carries regulars over, and (A1) by an organiser starting the coming
 * month from their own list (`seed`) or opening it empty. Null when the
 * fixture already has this month: the loser of a race writes nothing.
 */
export async function openMonthList(args: {
  orgId: string;
  activity: { id: string; venue: string; dayOfWeek: number; time: string; deadlineHours: number; sport: { playersPerTeam: number } };
  monthStart: string;
  previousMonthId: string | null;
  now: Date;
  seed?: ComingMonthSeed;
}): Promise<string | null> {
  const { orgId, activity, monthStart, now } = args;
  const fixture = { orgId, venue: activity.venue, dayOfWeek: activity.dayOfWeek };
  // No games until a date (2026-12-05, cancel-until.ts): read here, so every
  // caller (the poll, an organiser starting the month) honours it.
  const pause = dateKeyOf((await db.activity.findUnique({ where: { id: activity.id }, select: { pausedUntil: true } }))?.pausedUntil);
  const { cancelledAtKey } = pause === null ? { cancelledAtKey: null } : await import("./month-close");
  // The format's places, for each game's row; never changed by the open
  // squad (open-squad.ts), which only lifts the cap on the regulars.
  const maxRegulars = activity.sport.playersPerTeam * 2;
  const openSquad = (await db.organisation.findUnique({ where: { id: orgId }, select: { openSquad: true } }))?.openSquad === true;
  const regularCap = monthRegularCap(activity.sport.playersPerTeam, openSquad);

  // Who is carried over: read before the transaction, written inside it.
  let carried: ReturnType<typeof planCarryOver> = [];
  if (args.previousMonthId) {
    const previous = await db.squadMonthMember.findMany({
      where: { monthId: args.previousMonthId },
      select: { userId: true, kind: true, tier: true, slot: true, leftAt: true },
    });
    const here = new Set(
      previous.length === 0
        ? []
        : (
            await db.membership.findMany({
              where: { orgId, userId: { in: previous.map((p) => p.userId) }, leftAt: null, user: { isActive: true } },
              select: { userId: true },
            })
          ).map((m) => m.userId),
    );
    carried = planCarryOver({
      previous: previous.map((p) => ({ userId: p.userId, kind: p.kind, tier: p.tier, slot: p.slot, left: p.leftAt !== null, here: here.has(p.userId) })),
      maxRegulars: regularCap,
    });
  }

  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`squad-month-open:${orgId}:${monthStart}`}))`;
      // Under the lock: is there a month for this FIXTURE already (another
      // format's Activity counts)?
      const existing = await tx.squadMonth.findMany({
        where: { orgId, monthStart: monthStartToDate(monthStart) },
        select: { activity: { select: { venue: true, dayOfWeek: true } } },
      });
      if (existing.some((m) => isSameRecurringFixture({ orgId, ...m.activity }, fixture))) return null;

      // The month's matches exist before the list goes out (plan 4.1), so a
      // PAYG player can name a date. Future matches stay silent: only a
      // fixture's next match is ever posted about.
      const have = await loadMonthMatches(tx, fixture, monthStart);
      const cancelled = await tx.match.findMany({
        where: {
          activity: { orgId },
          status: "CANCELLED",
          date: { gte: londonDateTimeToUtc(monthStart, "00:00"), lt: londonDateTimeToUtc(nextMonthStart(monthStart), "00:00") },
        },
        select: { date: true, activity: { select: { orgId: true, venue: true, dayOfWeek: true } } },
      });
      const taken = [...have.map((m) => ({ ...fixture, instant: m.date })), ...cancelled.map((m) => ({ ...m.activity, instant: m.date }))];
      let games = have.length;
      for (const kickoff of monthKickoffs(monthStart, activity.dayOfWeek, activity.time)) {
        // A kickoff in the pause, gone by or not: a CANCELLED row, so every
        // month reader (which counts a kickoff with no row as a game) leaves
        // it out, recorded as called off before anybody joined the month,
        // so no regular is credited for it. Not one of the month's games.
        if (isPausedKickoff(kickoff, pause) && cancelledAtKey) {
          if (hasMatchForSlot({ ...fixture, instant: kickoff }, taken)) continue;
          const off = await tx.match.create({
            data: {
              activityId: activity.id,
              date: kickoff,
              maxPlayers: maxRegulars,
              attendanceDeadline: new Date(kickoff.getTime() - activity.deadlineHours * HOUR_MS),
              status: "CANCELLED",
            },
            select: { id: true },
          });
          await tx.sentNotification.create({ data: { key: cancelledAtKey(orgId, off.id), kind: "month-cancelled-at", createdAt: now } });
          // The range's own (lifting the break puts it back), and left out of
          // the month's games (put back, it is counted in: cancel-until.ts).
          await tx.sentNotification.create({ data: { key: pauseCancelKey(off.id), kind: PAUSE_CANCEL_KIND, matchId: off.id } });
          await tx.sentNotification.create({ data: { key: pauseUncountedKey(off.id), kind: PAUSE_UNCOUNTED_KIND, matchId: off.id } });
          taken.push({ ...fixture, instant: kickoff });
          continue;
        }
        if (kickoff.getTime() <= now.getTime()) continue;
        if (hasMatchForSlot({ ...fixture, instant: kickoff }, taken)) continue;
        await tx.match.create({
          data: {
            activityId: activity.id,
            date: kickoff,
            maxPlayers: maxRegulars,
            attendanceDeadline: new Date(kickoff.getTime() - activity.deadlineHours * HOUR_MS),
          },
        });
        games++;
      }

      const seeded = args.seed ? args.seed(games) : null;
      if (seeded && !seeded.ok) throw new SeedRefused(seeded.error);
      const month = await tx.squadMonth.create({
        data: {
          orgId,
          activityId: activity.id,
          monthStart: monthStartToDate(monthStart),
          status: "open",
          gamesScheduled: games,
          listOpenedAt: now,
          ...(seeded ? { startedByUserId: seeded.startedByUserId } : {}),
        },
        select: { id: true },
      });
      if (seeded && seeded.members.length > 0) {
        await tx.squadMonthMember.createMany({ data: seeded.members.map((m) => ({ ...m, monthId: month.id, joinedAt: now })) as never });
        if (seeded.credits.length > 0) {
          await tx.squadCredit.createMany({ data: seeded.credits.map((c) => ({ ...c, orgId, appliedMonthId: month.id })) as never });
        }
      }
      if (carried.length > 0) {
        await tx.squadMonthMember.createMany({
          data: carried.map((c) => ({
            monthId: month.id,
            userId: c.userId,
            kind: c.waiting ? "payg" : "regular",
            tier: c.tier,
            slot: c.slot,
            gamesCovered: c.waiting ? 0 : games,
            note: c.waiting ? WAITING_NOTE : null,
            source: "carry-over",
            joinedAt: now,
          })),
        });
      }
      console.log(`[month-signup] opened ${monthStart} for ${orgId}/${activity.id}: ${carried.length} carried over, ${games} games`);
      return month.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

/**
 * Sign-up has ended for these months (two days before their first game):
 * they go "running", and from the next poll the weekly flow (slice 5)
 * seeds, lists and credits them. A compare-and-set on the status, so two
 * polls flip a month once. `months`: the club's live months, when the
 * caller has just read them.
 */
export async function advanceSignupMonths(orgId: string, now: Date = new Date(), months?: SignupMonth[]): Promise<string[]> {
  const open = (months ?? (await loadLiveMonths(orgId, now))).filter((m) => m.open && m.endsAt);
  const ended: string[] = [];
  for (const m of open) {
    if (now.getTime() < m.endsAt!.getTime()) continue;
    const res = await db.squadMonth.updateMany({ where: { id: m.id, status: "open" }, data: { status: "running" } });
    if (res.count > 0) ended.push(m.id);
  }
  return ended;
}

/**
 * The due-posts poll's one call for the sign-up, BEFORE the weekly sweep
 * (so a month whose sign-up has just ended is seeded in the same poll).
 * A club on "weekly" returns null after one read. Never throws.
 *
 * Returns the club's live months, read ONCE, for the rest of the poll
 * (`computeDuePosts` posts from these same rows). Null: a weekly club, or
 * a failure (the posts then read what they need themselves).
 */
export async function sweepMonthSignups(orgId: string, now: Date = new Date()): Promise<SignupMonth[] | null> {
  try {
    const org = await db.organisation.findUnique({
      where: { id: orgId },
      select: { squadMode: true, dormantAt: true, billingStatus: true, ...SETUP_STAGE_SELECT },
    });
    // Belt and braces (PR #234 review, fix 4): this sweep is only ever
    // called from due-posts, which refuses a club whose bot is off, so a
    // club that is still setting up cannot reach it today. Should a cron
    // ever call it, such a club is skipped here too.
    if (!org || normaliseSquadMode(org.squadMode) !== "monthly" || !isClubOperational(org) || isClubSettingUp(org)) return null;
    const opened = await openDueMonthLists(orgId, now);
    let months = await loadLiveMonths(orgId, now);
    void opened;
    if ((await advanceSignupMonths(orgId, now, months)).length > 0) months = await loadLiveMonths(orgId, now);
    return months;
  } catch (err) {
    console.error(`[month-signup] sweep for ${orgId} failed (the next poll retries):`, err);
    return null;
  }
}

// ── One person's choice ────────────────────────────────────────────────

export type SignupSource = "paste" | "reply" | "page" | "admin";

export type ApplySignupResult =
  | { ok: true; changed: boolean; locked: boolean; outcome: SignupOutcome; unknownDays: number[]; gamesStored?: boolean }
  | { ok: false; error: "not-found" | "closed" | "not-a-member" };

/**
 * Write one person's choice for a month: IN (a regular), PAYG (with or
 * without dates) or OUT. Every door ends here.
 *
 *  - only for a club on "monthly", a month that is not closed, and (for a
 *    player's own choice) before the month's first game: joining a month
 *    under way is the organiser's;
 *  - the person must be a current player of the club. Nobody is created;
 *  - under the club-month's advisory lock, on rows read inside it, so two
 *    people taking the last place at once get one place and one wait;
 *  - a row is never deleted. OUT sets `leftAt` and keeps what the row
 *    knows of money; nothing here writes a paid field;
 *  - somebody who says they have paid is not moved by their own message.
 */
export async function applySignup(args: {
  monthId: string;
  userId: string;
  choice: SignupChoice;
  days?: number[];
  source: SignupSource;
  actorUserId: string | null;
  /** An OWNER or ADMIN changing somebody on /admin/months. */
  byOrganiser?: boolean;
  /** The games count read from a message ("except the last week"; null or
   *  omitted: nothing said). Given to the one setter's FIT RULE for a
   *  regular (2026-11-16), before anybody is told what he owes; kept on a
   *  bench row (fitted against the games left) for when he gets a place. */
  games?: number | null;
  /** What the organisers' line quotes when the count was changed. */
  words?: string | null;
  now?: Date;
}): Promise<ApplySignupResult> {
  const now = args.now ?? new Date();
  const month = await loadSignupMonth(args.monthId);
  if (!month || month.status === "closed") return { ok: false, error: month ? "closed" : "not-found" };
  // The games still to be played: what a regular who joins now covers.
  // The same count the carried-over regulars were given when it is the
  // whole month (cancelled weeks are not in it for anybody).
  const gamesLeft = month.kickoffs.filter((k) => k.getTime() > now.getTime()).length;
  // A month that has started (its first game has kicked off, or the
  // organiser started it part-way) is the organiser's to change, with ONE
  // exception (slice 6, plan section 7 "Joining mid-month"): a player may
  // still JOIN it for the games that are left, by "IN FOR <MONTH>" or on
  // their page. Going out, or to pay-as-you-go, stays the organiser's.
  const started = hasStarted(month, now);
  const joinsRest = started && !args.byOrganiser && mayJoinStartedMonth({ choice: args.choice, source: args.source, gamesLeft, running: !month.open });
  if (!args.byOrganiser && started && !joinsRest) return { ok: false, error: "closed" };
  // A partner club's or the player pool's GUEST, booked for one game, is
  // not a player of this club: never a member of its month (agent D, 2026-10-29).
  const member = await db.membership.findFirst({
    where: { orgId: month.orgId, userId: args.userId, leftAt: null, ...ORDINARY_MEMBER_WHERE, user: { isActive: true } },
    select: { user: { select: { name: true, phoneNumber: true } } },
  });
  if (!member) return { ok: false, error: "not-a-member" };

  let keptRejoin = false;
  let keptConfirmed = false;
  /** A bench count an organiser's place changed (review of #610, item 3): told after. */
  let benchNote: { said: number; stored: number | null } | null = null;
  /** A count kept on the bench, written under the lock (item 4): told after when fitted. */
  let benchFit: { said: number; stored: number | null; changed: boolean } | null = null;
  const benchKey = `${signupKeyPrefix(month.orgId)}bench-games:${month.id}:${args.userId}`;
  const decision = await db.$transaction(async (tx) => {
    await lockMonth(tx, month.id);
    const rows = await tx.squadMonthMember.findMany({
      where: { monthId: month.id },
      select: { id: true, userId: true, kind: true, slot: true, note: true, leftAt: true, paidAt: true, paidClaimedAt: true, paygMatchIds: true, gamesCovered: true, gamesCommitted: true, source: true },
    });
    const view = (r: (typeof rows)[number]): SignupMember => ({
      userId: r.userId,
      name: "",
      kind: r.kind === "payg" ? "payg" : "regular",
      slot: r.slot,
      waiting: r.kind === "payg" && r.note === WAITING_NOTE,
      out: r.leftAt !== null,
      paid: r.paidAt ? "confirmed" : r.paidClaimedAt ? "claimed" : "none",
      paygMatchIds: r.paygMatchIds,
    });
    // Somebody who has left the GROUP no longer holds a number. Read
    // inside the lock, like the rows: a place is only ever given once.
    const inClub = new Set(
      (
        await tx.membership.findMany({
          where: { orgId: month.orgId, userId: { in: rows.map((r) => r.userId) }, leftAt: null, user: { isActive: true } },
          select: { userId: true },
        })
      ).map((m) => m.userId),
    );
    const mine = rows.find((r) => r.userId === args.userId) ?? null;
    const d = decideSignup({
      choice: args.choice,
      days: args.days ?? [],
      existing: mine ? view(mine) : null,
      others: rows.filter((r) => r.userId !== args.userId && inClub.has(r.userId)).map(view),
      maxRegulars: month.maxRegulars,
      matches: month.matches,
      byOrganiser: args.byOrganiser,
    });
    if (d.kind !== "write") return d;
    const regular = d.row.kind === "regular";
    const data = {
      kind: d.row.kind,
      slot: d.row.slot,
      paygMatchIds: d.row.paygMatchIds,
      note: d.row.waiting ? WAITING_NOTE : null,
      leftAt: d.row.out ? now : null,
    };
    // The number is theirs alone: a regular who has left the group and
    // still carries it gives it up (their row, and its money, stay).
    if (regular && d.row.slot !== null) {
      await tx.squadMonthMember.updateMany({
        where: { monthId: month.id, slot: d.row.slot, userId: { not: args.userId, notIn: [...inClub] } },
        data: { slot: null },
      });
    }
    if (!mine) {
      await tx.squadMonthMember.create({
        data: { monthId: month.id, userId: args.userId, ...data, gamesCovered: regular ? gamesLeft : 0, source: args.source, joinedAt: now },
      });
    } else if (d.row.out) {
      // OUT: only the flag. Everything the row knows stays as it was.
      await tx.squadMonthMember.update({ where: { id: mine.id }, data: { leftAt: now } });
    } else {
      const wasRegular = mine.kind === "regular" && mine.leftAt === null;
      // A leaver who paid, back as a regular: he keeps his row's games.
      if (regular && !wasRegular && mine.leftAt !== null && (mine.paidAt || mine.paidClaimedAt) && mine.gamesCovered > 0) {
        keptRejoin = true;
        keptConfirmed = !!mine.paidAt;
      }
      // An organiser giving a bench player his place (review of #610, item
      // 3): his kept count stands only while the games left are what they
      // were when it was kept; else it is fitted, and the organisers told.
      let placed: { gamesCommitted: number | null } | null = null;
      if (regular && args.byOrganiser && view(mine).waiting && mine.gamesCommitted != null) {
        const marker = await tx.sentNotification.findUnique({ where: { key: benchKey }, select: { text: true } });
        let storedLeft: number | null = null;
        try {
          const v = marker?.text ? (JSON.parse(marker.text) as { left?: unknown }) : null;
          if (v && typeof v.left === "number") storedLeft = v.left;
        } catch {
          storedLeft = null;
        }
        const fit = benchCountOnPlace({ count: mine.gamesCommitted, storedLeft, left: gamesLeft });
        placed = { gamesCommitted: fit.games };
        if (fit.changed) benchNote = { said: mine.gamesCommitted, stored: fit.games };
      }
      await tx.squadMonthMember.update({
        where: { id: mine.id },
        data: {
          ...data,
          // A new regular covers the games still to play, from now
          // (`joinedAt`: a game before it is not one they are charged
          // for, slice 6). A regular who stays one keeps what they had.
          // Somebody whose payment is CONFIRMED keeps what the row knows
          // of it when they stop being a regular (slice 6: leaving never
          // destroys a money record; what they are owed is worked out
          // from it). Anybody else owes nothing for the month any more.
          // And somebody who PAID for this month, left and is back keeps
          // the games they paid for: never overwritten with the games left.
          ...(regular
            ? wasRegular
              ? {}
              : (mine.paidAt || mine.paidClaimedAt) && mine.gamesCovered > 0
                ? // A leaver who paid, back: his games stay, and so does his
                  // count until the one setter sets it below, from now
                  // (review of #610, item 1: never wiped to every game).
                  {}
                : {
                  gamesCovered: gamesLeft,
                  joinedAt: now,
                  // He joins now, whatever list he first came from: a seed-list
                  // player taken off and back is not counted from the first game
                  // (review 2 of #611, item 1; also his games played, #610).
                  ...(mine.source.startsWith("seed") ? { source: args.source } : {}),
                  // A count from before he became a regular now (an old
                  // row's, or one kept on the bench) is not his word about
                  // these games: his message's own count is set below, and
                  // none is every game (2026-11-18). An organiser giving a
                  // bench player his place keeps the bench count.
                  ...(args.byOrganiser && view(mine).waiting ? (placed ?? {}) : { gamesCommitted: null }),
                }
            : mine.paidAt
              ? {}
              : { gamesCovered: 0, gamesCommitted: null, creditsApplied: 0, amountDuePence: null }),
        },
      });
    }
    // A count for somebody on the bench (review of #610, item 4): kept on
    // his row under the lock, only while the row is a bench row, with the
    // games left when it was kept (item 3), fitted against those.
    if (d.row.waiting && args.games != null) {
      const fit = fitGamesCount({ count: args.games, covers: gamesLeft, played: 0 });
      const kept = await tx.squadMonthMember.updateMany({
        where: { monthId: month.id, userId: args.userId, kind: "payg", note: WAITING_NOTE },
        data: { gamesCommitted: fit.games },
      });
      if (kept.count > 0) {
        benchFit = { said: args.games, stored: fit.games, changed: fit.changed };
        const text = JSON.stringify({ games: fit.games, left: gamesLeft });
        await tx.sentNotification.upsert({
          where: { key: benchKey },
          create: { key: benchKey, kind: "month-bench-games", targetUser: args.userId, text },
          update: { text },
        });
      }
    }
    return d;
  });

  // His games (2026-11-16): through the one setter's fit rule.
  // A paid leaver back keeps his row (its games, its join date), while what
  // he says is about the games left (the reader is told he covers those, as
  // the join question does): the setter makes it a total, adding the games
  // he played before he left (PR #610 round 6).
  // A paid leaver back with no count (a plain yes): the games left, from
  // now, so he is charged the games he played plus those, every game only
  // when that reaches his cover (review of #610, item 1). A CONFIRMED
  // payment's games are the organiser's: nothing is set for it unasked.
  const commitGames = async (): Promise<boolean> =>
    args.games != null
      ? commitMonthGames(month.id, args.userId, args.games, args.words ?? null, keptRejoin)
      : keptRejoin && !keptConfirmed && gamesLeft > 0
        ? commitMonthGames(month.id, args.userId, gamesLeft, args.words ?? null, true)
        : false;

  if (decision.kind === "none") {
    // Already a regular: a count with it is his games changing.
    const gamesStored = decision.outcome === "regular" ? await commitGames() : false;
    return { ok: true, changed: false, locked: false, outcome: decision.outcome, unknownDays: [], ...(gamesStored ? { gamesStored } : {}) };
  }

  // Slice 4: in a month that has a price, what this person owes follows
  // the change at once (a new regular's amount, with their credits; a
  // regular who is one no longer owes nothing and gets their credits back).
  if (decision.kind === "write" && month.sharePerGamePence != null) {
    try {
      const { settleMemberAmount } = await import("./month-payment");
      await settleMemberAmount(month.id, args.userId, now);
    } catch (err) {
      console.error(`[month-signup] working out what ${args.userId} owes for ${month.id} failed (the organiser can set the price again):`, err);
    }
  }

  // His games, recorded BEFORE he and the organisers are told below
  // (2026-11-16), so they hear his games and their amount, never every game
  // left. On the bench they are kept on his row, fitted against the games
  // left (no amount is worked out from them): a place given later keeps
  // them, as main always has.
  let gamesStored = false;
  if ((decision.kind === "write" || decision.kind === "locked") && decision.outcome === "regular") {
    // A regular who says he has paid is not moved, but his games are read
    // as main always has (only a CONFIRMED payment locks them, the setter).
    gamesStored = await commitGames();
  } else if (benchFit) {
    // Kept on his bench row under the lock (above).
    const bf = benchFit as { said: number; stored: number | null; changed: boolean };
    gamesStored = bf.stored !== null;
    if (bf.changed) {
      await noteFittedGames({ monthId: month.id, userId: args.userId, said: bf.said, covers: gamesLeft, played: 0, stored: bf.stored ?? gamesLeft, words: args.words ?? null, now });
    }
  }
  // An organiser's place changed his bench count: the organisers told once.
  const bn = benchNote as { said: number; stored: number | null } | null;
  if (bn) {
    await noteFittedGames({ monthId: month.id, userId: args.userId, said: bn.said, covers: gamesLeft, played: 0, stored: bn.stored ?? gamesLeft, words: args.words ?? null, now });
  }

  const phone = member.user.phoneNumber?.replace(/^\+/, "") ?? null;
  const sendAfter = adminNoticeSendAfter(now, await loadClubQuietHours(month.orgId));
  const day = formatLondon(now, "yyyy-MM-dd");
  /** A DM to the person themselves, once per key, never in the club's quiet hours. */
  const tell = async (key: string, text: string): Promise<void> => {
    // The page says it on the page; an organiser's change is the organiser's to pass on.
    if (!phone || args.source === "page" || args.source === "admin") return;
    try {
      if (await claimOnce(`${signupKeyPrefix(month.orgId)}${key}`, "signup-dm")) {
        await db.botJob.create({ data: { orgId: month.orgId, kind: "dm", phone, text, ...(sendAfter ? { sendAfter } : {}) } });
      }
    } catch (err) {
      console.error("[month-signup] DM failed:", err);
    }
  };

  // Slice 6: somebody who joined a month already under way is told the
  // games left and what to pay, and so are the organisers, once each. The
  // pay-by reminders may be long past, so this DM carries the amount.
  if (joinsRest && decision.kind === "write" && decision.outcome === "regular") {
    try {
      const { tellMidMonthJoin } = await import("./month-close");
      await tellMidMonthJoin({ orgId: month.orgId, monthId: month.id, userId: args.userId, viaPage: args.source === "page", now });
    } catch (err) {
      console.error(`[month-signup] telling ${args.userId} about joining ${month.id} part-way failed:`, err);
    }
  }

  if (decision.kind === "locked") {
    await tell(`locked:${month.id}:${args.userId}:${day}`, buildSignupLockedDm({ monthDate: month.firstKickoff, lang: month.language }));
    return { ok: true, changed: false, locked: true, outcome: decision.outcome, unknownDays: [], ...(gamesStored ? { gamesStored } : {}) };
  }

  if (decision.outcome === "waiting") {
    await tell(
      `waiting-dm:${month.id}:${args.userId}`,
      buildSignupWaitingDm({ name: member.user.name, monthDate: month.firstKickoff, max: month.maxRegulars, lang: month.language }),
    );
    // The organisers are told ONCE a month that the regular places are full.
    try {
      if (await claimOnce(`${signupKeyPrefix(month.orgId)}waiting:${month.id}`, "admin-notice")) {
        await sendAdminNotice({
          orgId: month.orgId,
          now,
          nextPath: "/admin/months",
          text: (link) =>
            buildSignupWaitingAdminNotice({
              name: member.user.name,
              monthDate: month.firstKickoff,
              max: month.maxRegulars,
              link: link || appUrl("/admin/months"),
              lang: month.language,
            }),
        });
      }
    } catch (err) {
      console.error("[month-signup] waiting notice failed:", err);
    }
  }
  // A newcomer who signed up from the group and is NOT a regular is told
  // where they stand and what happens next: waiting (above), or
  // pay-as-you-go. Once per month.
  if (decision.outcome === "payg") {
    const days = month.matches
      .filter((m) => decision.row.paygMatchIds.includes(m.matchId))
      .map((m) => m.day)
      .sort((a, b) => a - b);
    await tell(`payg-dm:${month.id}:${args.userId}`, buildSignupPaygDm({ name: member.user.name, monthDate: month.firstKickoff, days, lang: month.language }));
  }
  if (decision.unknownDays.length > 0) {
    await tell(
      `unknown-days:${month.id}:${args.userId}:${day}`,
      buildSignupUnknownDaysDm({ days: decision.unknownDays, kickoffs: month.kickoffs, lang: month.language }),
    );
  }

  // Sign-up has ended and the weekly flow runs this month: a change made
  // now (the page, an organiser, a late "IN FOR NOVEMBER") is put onto the
  // week's match too, through the ordinary attendance path.
  if (!month.open) {
    await placeOnWeek({ month, userId: args.userId, outcome: decision.outcome, paygMatchIds: decision.row.paygMatchIds, args, now }).catch((err) =>
      console.error(`[month-signup] placing ${args.userId} on the week of ${month.id} failed (the poll's sweep reconciles):`, err),
    );
  }
  return { ok: true, changed: true, locked: false, outcome: decision.outcome, unknownDays: decision.unknownDays, ...(gamesStored ? { gamesStored } : {}) };
}

/** After sign-up has ended: bring the week's match in line with a change
 *  to the month. Only matches the month has ALREADY put its regulars on;
 *  the seed does the rest. */
async function placeOnWeek(p: {
  month: SignupMonth;
  userId: string;
  outcome: SignupOutcome;
  paygMatchIds: string[];
  args: { source: SignupSource; actorUserId: string | null; byOrganiser?: boolean };
  now: Date;
}): Promise<void> {
  const { month, userId, now } = p;
  const live = month.matches.filter((m) => (LIVE as readonly string[]).includes(m.status) && m.date.getTime() > now.getTime());
  if (live.length === 0) return;
  // Loaded here, not at the top: the attendance path reaches the pipeline,
  // and this module is imported by the admin group's route, which must
  // import nothing that can call a model (admin-group-model-door test: only the shared-pipeline door may).
  const { loadMonthlyWeek } = await import("./monthly-week");
  const { cancelAttendance, registerAttendance } = await import("./attendance");
  const self = p.args.actorUserId === userId && !p.args.byOrganiser;
  const event = {
    cause: self ? ("self-attendance" as const) : ("admin-squad-edit" as const),
    actorKind: self ? ("player" as const) : ("admin" as const),
    actorUserId: p.args.actorUserId,
    sourceRef: month.id,
    note: `the month's list changed (${p.outcome}, by ${p.args.source})`,
  };
  for (const m of live) {
    const week = await loadMonthlyWeek(m.matchId);
    if (!week?.seeded) continue;
    const row = week.rows.find((r) => r.userId === userId);
    // A new regular goes on the fixture's next game; a PAYG player on the
    // games they named. A row they already have is their own word about
    // that week and is left alone.
    const wantsIn = p.outcome === "regular" ? m === live[0] : p.outcome === "payg" && p.paygMatchIds.includes(m.matchId);
    if (wantsIn) {
      if (!row) await registerAttendance(userId, m.matchId, { promoteFromBench: self, event });
    } else if ((p.outcome === "out" || p.outcome === "payg") && row && row.status !== "DROPPED") {
      // Off the month, or no longer a regular: off the week's squad too.
      await cancelAttendance(userId, m.matchId, event);
    }
  }
}

// ── Doors 1 and 2, from the group ──────────────────────────────────────

/** A club MatchTime acts for: on "monthly", approved, not dormant, not
 *  paused. The group doors ask this before they read or write anything. */
async function isLiveMonthlyClub(orgId: string): Promise<boolean> {
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { squadMode: true, approvalStatus: true, dormantAt: true, billingStatus: true },
  });
  return !!org && normaliseSquadMode(org.squadMode) === "monthly" && isClubOperational(org);
}

async function loadRoster(orgId: string): Promise<{ roster: SignupRosterMember[]; phoneOf: Map<string, string | null> }> {
  const [memberships, aliases] = await Promise.all([
    db.membership.findMany({
      // Not a partner club's guest (cross-club ask, review M6).
      where: { orgId, leftAt: null, ...ORDINARY_MEMBER_WHERE, user: { isActive: true } },
      select: { user: { select: { id: true, name: true, phoneNumber: true } } },
    }),
    db.userAlias.findMany({ where: { orgId }, select: { userId: true, alias: true } }),
  ]);
  return {
    roster: memberships.map((m) => ({
      userId: m.user.id,
      name: m.user.name,
      aliases: aliases.filter((a) => a.userId === m.user.id).map((a) => a.alias),
    })),
    phoneOf: new Map(memberships.map((m) => [m.user.id, m.user.phoneNumber])),
  };
}

/** The facts under the sign-up list (exported for the monthly reader). */
export const footerFacts = (m: SignupMonth) => ({
  kickoffs: m.kickoffs,
  carriedFrom: m.carriedFrom,
  endsAt: m.endsAt ?? m.firstKickoff,
  lang: m.language,
});

/** The month's list as MatchTime would post it now, and its hash. */
export function renderSignupList(month: SignupMonth): { text: string; hash: string } {
  const text = buildSignupListPost({
    list: buildSignupList({ members: month.members, maxRegulars: month.maxRegulars, matches: month.matches }),
    ...footerFacts(month),
  });
  return { text, hash: weekListHash(text) };
}

export interface SignupPasteResult {
  monthId: string;
  /** The month's list changed because of this paste. */
  changed: boolean;
  /** What was applied, for the AnalyzedMessage row. Never parsed. */
  applied: string[];
  notAdded: SignupNotAdded[];
  /** New "(paid)" marks on regulars' lines. Slice 4 records them. */
  paidClaims: SignupPaidClaim[];
  /** Whatever the member typed around the list. "" when it was only a list. */
  residual: string;
}

/**
 * Door 1: a list-shaped group message, for a club on "monthly" (the
 * caller checks). Returns null when it is not the list of a month
 * somebody can still join: the caller then does what it did before.
 *
 * `needHeader`: a week's list is live for this club right now, so a list
 * with no month in its title is that one, never the sign-up list.
 *
 * NEVER creates a player and never guesses one. Only the SENDER'S own
 * line is applied. Names written in for somebody else are left alone, and
 * the sender is told once a day.
 */
export async function handleSignupPaste(args: {
  orgId: string;
  /** What the monthly reader (the model) read in the message. */
  reading: Extract<MonthlyReading, { kind: "list" }>;
  waMessageId: string;
  sender: { userId: string | null; name: string | null };
  senderWhatsAppName?: string | null;
  needHeader: boolean;
  /**
   * A WEEK's list is live for this club and this paste may be it. Then it
   * is the month's business only when it signs up a NEWCOMER: its title
   * names a month that can still be joined, the sender's own name is on it
   * and they are not on that month. (They join the MONTH, as a regular or
   * PAYG as their line says, and never slip onto game one as a one-off.)
   * Anybody already on the month writing on the week's list is the week's.
   */
  newcomerOnly?: boolean;
  /** The message as typed: the organisers' line quotes a line of it. */
  text?: string | null;
  now?: Date;
}): Promise<SignupPasteResult | null> {
  const now = args.now ?? new Date();
  const { list } = args.reading;
  const entries = [...list.slots, ...list.sections.cantPlay, ...list.sections.reserves, ...list.sections.other];
  const lineOf = (userId: string) => pastedLineOf(args.text ?? null, entries.find((e) => e.facts?.memberId === userId) ?? null);
  if (args.newcomerOnly && (!list.month || !args.sender.userId)) return null;
  if (!(await isLiveMonthlyClub(args.orgId))) return null;
  const months = await loadLiveMonths(args.orgId, now);
  if (months.length === 0) return null;
  const { roster, phoneOf } = await loadRoster(args.orgId);
  const canJoin = (m: SignupMonth) => !hasStarted(m, now);

  let month: SignupMonth | null = null;
  let outcome: ReturnType<typeof reconcileSignupPaste> | null = null;
  /** B3: somebody who is not on a running month adding themselves to the
   *  MONTH's list (the reader says it is the month's, not one game's) in
   *  the middle of the month: a sign-up for the games left. On a week's
   *  list the same line is that game only, as before. */
  const lateJoin = (m: SignupMonth) =>
    !m.open &&
    !canJoin(m) &&
    args.reading.listOf === "month" &&
    !!args.sender.userId &&
    !m.members.some((x) => x.userId === args.sender.userId && !x.out);
  for (const m of months) {
    // A month under way is the week's business (its paid marks are read
    // there too), except for a newcomer joining it for the games left.
    if (!canJoin(m) && !lateJoin(m)) continue;
    // With no month in the title, only a month still in sign-up.
    if (!list.month && !m.open) continue;
    if (args.newcomerOnly && (m.open || m.members.some((x) => x.userId === args.sender.userId && !x.out))) continue;
    const o = reconcileSignupPaste({
      list,
      members: m.members,
      roster,
      monthNumber: m.monthNumber,
      senderUserId: args.sender.userId,
      senderNames: [args.sender.name, args.senderWhatsAppName],
      needHeader: args.needHeader,
    });
    if (o.thisList) {
      month = m;
      outcome = o;
      break;
    }
  }
  if (!month || !outcome) return null;
  if (args.newcomerOnly && !outcome.self) return null;
  // Joining a month under way is only ever as a regular for the games
  // left. A PAYG line of theirs is the month list's paid marks only.
  const joiningLate = lateJoin(month) && outcome.self?.choice === "in";
  // A month under way reached only for a late join that is not one (no
  // line of the sender's, or a PAYG one): the list is the week's (3b).
  if (!canJoin(month) && !joiningLate) return null;

  const applied: string[] = [];
  let changed = false;
  // Once the month's first game has kicked off nobody joins or leaves it
  // by a paste (bar the late join above): the paid marks are all that is read.
  const joinable = canJoin(month) || joiningLate;
  if (!joinable) outcome = { ...outcome, self: null, notAdded: [], games: [] };
  // Joining a month under way rests on more than one reading of a pasted
  // list (review of #465): he is asked by DM to confirm, and joins on his
  // yes (`month-join-dm.ts`). The games on his line go with the question
  // (2026-11-18), so his yes is for those, never every game left.
  if (joiningLate && outcome.self && args.sender.userId) {
    const asked = await askToJoinMonth({ month, userId: args.sender.userId, games: outcome.self.games, words: lineOf(args.sender.userId), now });
    if (asked) applied.push(`join-asked:${args.sender.name ?? args.sender.userId}`);
    outcome = { ...outcome, self: null };
  }
  if (outcome.self && args.sender.userId) {
    const res = await applySignup({
      monthId: month.id,
      userId: args.sender.userId,
      choice: outcome.self.choice,
      days: outcome.self.days,
      source: "paste",
      actorUserId: args.sender.userId,
      // His games go through the one fit rule, before he is told (2026-11-16).
      games: outcome.self.games,
      words: lineOf(args.sender.userId),
      now,
    });
    if (res.ok && res.changed) {
      changed = true;
      applied.push(`${res.outcome}:${args.sender.name ?? args.sender.userId}`);
    } else if (res.ok && res.locked) {
      applied.push("locked: says paid");
    }
    if (res.ok && res.gamesStored) {
      changed = true;
      applied.push(`games:${outcome.self.games}:${args.sender.name ?? args.sender.userId}`);
    }
  }
  // "4 only" beside a regular already on the month: their own line, or an
  // organiser writing it for them. Anybody else's note is left alone.
  if (joinable && outcome.games.length > 0) {
    const organiser = args.sender.userId ? await isOrganiser(args.orgId, args.sender.userId) : false;
    for (const g of outcome.games) {
      if (!g.self && !organiser) continue;
      if (await commitMonthGames(month.id, g.userId, g.games, lineOf(g.userId))) {
        changed = true;
        applied.push(`games:${g.games}:${g.userId}`);
      }
    }
  }

  // Slice 4, D3: a new "(paid)" mark on a regular's line is a CLAIM,
  // whoever wrote it. It never confirms anything.
  if (outcome.paidClaims.length > 0) {
    try {
      const { claimMonthPaid } = await import("./month-payment");
      for (const c of outcome.paidClaims) {
        const claimed = await claimMonthPaid({ monthId: month.id, userId: c.userId, source: c.self ? "list" : "other-player", amountPence: c.amountPence, now });
        if (claimed) {
          changed = true;
          applied.push(`says-paid:${c.name}`);
        }
      }
    } catch (err) {
      console.error("[month-signup] recording paid marks failed:", err);
    }
  }

  // Names written in for somebody else: the sender is told, once a day.
  if (outcome.notAdded.length > 0 && args.sender.userId) {
    const phone = phoneOf.get(args.sender.userId)?.replace(/^\+/, "");
    try {
      const day = formatLondon(now, "yyyy-MM-dd");
      if (phone && (await claimOnce(`${signupKeyPrefix(args.orgId)}paste-others:${month.id}:${args.sender.userId}:${day}`, "signup-dm"))) {
        const sendAfter = adminNoticeSendAfter(now, await loadClubQuietHours(args.orgId));
        await db.botJob.create({
          data: {
            orgId: args.orgId,
            kind: "dm",
            phone,
            text: buildSignupPasteOthersDm({
              names: [...new Set(outcome.notAdded.map((n) => n.name))],
              monthDate: month.firstKickoff,
              lang: month.language,
            }),
            ...(sendAfter ? { sendAfter } : {}),
          },
        });
      }
    } catch (err) {
      console.error("[month-signup] paste note failed:", err);
    }
  }

  // The group has just seen this list: when it is the list as MatchTime
  // now has it, record that, so the scheduler does not post it back.
  try {
    const after = await loadSignupMonth(month.id);
    if (after?.open) {
      const ours = buildSignupList({ members: after.members, maxRegulars: after.maxRegulars, matches: after.matches });
      if (signupPasteShowsSameList({ list, ours, roster })) await recordSignupListShown(after, renderSignupList(after).hash, "signup-list-seen");
    }
  } catch (err) {
    console.error("[month-signup] could not record the list as seen (it will be posted):", err);
  }

  return {
    monthId: month.id,
    changed,
    applied,
    notAdded: outcome.notAdded,
    paidClaims: outcome.paidClaims,
    residual: args.reading.residual,
  };
}

export interface SignupMessageResult {
  monthId: string;
  choice: SignupChoice;
  changed: boolean;
  locked: boolean;
  outcome: SignupOutcome;
}

/**
 * Door 2: a typed sign-up, for a club on "monthly" (the caller checks), as
 * the monthly reader (the model) read it: "IN FOR NOVEMBER", "November good
 * for me", "Kasım varım son hafta hariç", or a bare "IN" replying to the
 * month's own list. Null when no month of the club fits, and for a sender
 * we cannot match to a player: the message then goes on exactly as before.
 */
export async function handleSignupMessage(args: {
  orgId: string;
  ask: Extract<MonthlyReading, { kind: "signup" }>;
  sender: { userId: string | null };
  /** The message as typed: the organisers' line quotes it. */
  text?: string | null;
  now?: Date;
}): Promise<SignupMessageResult | null> {
  const now = args.now ?? new Date();
  const { ask } = args;
  if (!args.sender.userId) return null;
  if (!(await isLiveMonthlyClub(args.orgId))) return null;
  const live = await loadLiveMonths(args.orgId, now);
  const month =
    live.find((m) => m.monthNumber === ask.month && !hasStarted(m, now)) ??
    // Slice 6: a month already under way can still be JOINED for the games
    // left. Anything else in it is the organiser's.
    (ask.choice === "in" ? live.find((m) => m.monthNumber === ask.month && !m.open && hasStarted(m, now)) : undefined);
  if (!month) return null;
  // A month under way (review of #465): somebody new joins on the reading
  // that names this month; somebody who was on it and left is asked by DM
  // to confirm first, never put back on by one reading.
  if (hasStarted(month, now) && month.members.some((x) => x.userId === args.sender.userId && x.out)) {
    // His games go with the question (2026-11-18): his yes is for those.
    const asked = await askToJoinMonth({ month, userId: args.sender.userId, games: ask.choice === "in" ? ask.games : null, words: args.text ?? null, now });
    return { monthId: month.id, choice: ask.choice, changed: asked, locked: false, outcome: "out" };
  }
  const res = await applySignup({
    monthId: month.id,
    userId: args.sender.userId,
    choice: ask.choice,
    days: ask.days,
    source: "reply",
    actorUserId: args.sender.userId,
    // "except the last week": his games, through the one fit rule, recorded
    // before he and the organisers are told what he owes (2026-11-16).
    games: ask.choice === "in" ? ask.games : null,
    words: args.text ?? null,
    now,
  });
  if (!res.ok) return null;
  return { monthId: month.id, choice: ask.choice, changed: res.changed || !!res.gamesStored, locked: res.locked, outcome: res.outcome };
}

/** The SentNotification kind of an open "join for the games left?" ask. */
export const MONTH_JOIN_ASK_KIND = "month-join-ask";
export const monthJoinAskKey = (orgId: string, monthId: string, userId: string) => `${signupKeyPrefix(orgId)}join-ask:${monthId}:${userId}`;
/** The games he said, kept beside the join question (2026-11-18): read
 *  back by `month-join-dm.ts` when his answer gives no count of its own. */
export const MONTH_JOIN_ASK_GAMES_KIND = "month-join-ask-games";
export const monthJoinAskGamesKey = (askKey: string) => `${askKey}:games`;

/**
 * Ask a player by DM to confirm joining a month under way for the games
 * left (review of #465). A leaver who paid is asked with no new amount:
 * what he owes is worked out from what he paid (`tellMidMonthJoin`).
 * Once per month and player. True when asked.
 */
export async function askToJoinMonth(p: {
  month: SignupMonth;
  userId: string;
  /** The games he said in the message that led here ("except the last
   *  week", read against the games left), when fewer than all (2026-11-18):
   *  the question says them and their price, and his plain yes joins him for
   *  those (`month-join-dm.ts`), never for every game left. */
  games?: number | null;
  /** His words for that count: what an organisers' line would quote. */
  words?: string | null;
  now: Date;
}): Promise<boolean> {
  const { month, userId, now } = p;
  const left = month.kickoffs.filter((k) => k.getTime() > now.getTime()).length;
  if (left === 0) return false;
  const user = await db.user.findUnique({ where: { id: userId }, select: { phoneNumber: true } });
  const phone = user?.phoneNumber?.replace(/^\+/, "");
  if (!phone) return false;
  const of = joinAskGames(p.games, left);
  // A count at or above the games left is every game left: the question
  // says so, and the organisers are told, as every door that changes a
  // count does (review of #610, item 6).
  if (p.games != null && p.games >= 1 && of === null) {
    await noteFittedGames({ monthId: month.id, userId, said: p.games, covers: left, played: 0, stored: left, words: p.words ?? null, now });
  }
  // No price while the club neither tracks nor collects payments
  // (2026-11-03, `payment-messages.ts`), nor for somebody who has paid.
  const paid = month.members.some((x) => x.userId === userId && x.paid !== "none");
  const flags = await db.organisation.findUnique({ where: { id: month.orgId }, select: PAYMENT_FLAGS_SELECT });
  const price = !paid && month.sharePerGamePence != null && paymentMessagesOn(flags) ? `£${((month.sharePerGamePence * (of ?? left)) / 100).toFixed(2)}` : null;
  const text = t(month.language).msu_dm_join_ask({ month: monthNameLabel(month.language, month.firstKickoff), games: left, of, price });
  const key = monthJoinAskKey(month.orgId, month.id, userId);
  // An OPEN question with another count (review of #610, item 2): his newer
  // message wins; the old question is retired and he is asked again.
  const open = await db.sentNotification.findUnique({ where: { key }, select: { id: true, kind: true } });
  if (open?.kind === MONTH_JOIN_ASK_KIND) {
    const was = await readJoinAskGames(key);
    if ((was?.games ?? null) === of) return false; // the same question stands
    await retireJoinAsk(open.id, key);
  }
  try {
    await db.$transaction(async (tx) => {
      await tx.sentNotification.create({ data: { key, kind: MONTH_JOIN_ASK_KIND, targetUser: userId, text } });
      // What the question said, and the games left when it was asked: an
      // answer after a game was played is asked again (item 2).
      await tx.sentNotification.create({
        data: { key: monthJoinAskGamesKey(key), kind: MONTH_JOIN_ASK_GAMES_KIND, targetUser: userId, text: JSON.stringify({ games: of, words: p.words ?? null, left }) },
      });
    });
  } catch {
    return false; // asked already
  }
  const sendAfter = adminNoticeSendAfter(now, await loadClubQuietHours(month.orgId));
  await db.botJob.create({ data: { orgId: month.orgId, kind: "dm", phone, text, ...(sendAfter ? { sendAfter } : {}) } });
  return true;
}

/** What a join question said (`askToJoinMonth`): its count (null: every
 *  game left), his words, and the games left when it was asked (null on a
 *  question from before 2026-11-18). Null when there is no record. */
export async function readJoinAskGames(askKey: string): Promise<{ games: number | null; words: string | null; left: number | null } | null> {
  const row = await db.sentNotification.findUnique({ where: { key: monthJoinAskGamesKey(askKey) }, select: { kind: true, text: true } });
  if (row?.kind !== MONTH_JOIN_ASK_GAMES_KIND || !row.text) return null;
  try {
    const v = JSON.parse(row.text) as { games?: unknown; words?: unknown; left?: unknown };
    const whole = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1;
    return { games: whole(v.games) ? v.games : null, words: typeof v.words === "string" ? v.words : null, left: whole(v.left) ? v.left : null };
  } catch {
    return null;
  }
}

/** A join question that is replaced (review of #610, item 2): closed, and
 *  its keys moved aside so a new one can be asked. */
export async function retireJoinAsk(askId: string, askKey: string): Promise<void> {
  await db.sentNotification.updateMany({ where: { id: askId }, data: { key: `${askKey}:retired:${askId}`, kind: `${MONTH_JOIN_ASK_KIND}-closed` } });
  await db.sentNotification.updateMany({ where: { key: monthJoinAskGamesKey(askKey) }, data: { key: `${monthJoinAskGamesKey(askKey)}:retired:${askId}` } });
}

/** Is this person an OWNER or ADMIN of the club? */
async function isOrganiser(orgId: string, userId: string): Promise<boolean> {
  const m = await db.membership.findFirst({ where: { orgId, userId, leftAt: null }, select: { role: true } });
  return m?.role === "OWNER" || m?.role === "ADMIN";
}

/**
 * The games a regular commits to for the month ("4 only"), read from a
 * message, through the one setter (`month-member-games.ts`) and its ONE
 * FIT RULE (`fitGamesCount`, 2026-11-16): never refused for its size, and
 * the organisers told once when what is stored is not what was said
 * (`words`: what that line quotes). True only when it CHANGED what was
 * recorded: the same note on every re-paste writes nothing. A failure is
 * logged and changes nothing else. Shared with every door that reads a
 * count (the week's paste, the organisers' adds, the join answer).
 */
export async function commitMonthGames(monthId: string, userId: string, games: number, words: string | null = null, fromNow = false): Promise<boolean> {
  try {
    const row = await db.squadMonthMember.findUnique({ where: { monthId_userId: { monthId, userId } }, select: { gamesCommitted: true } });
    if (!row || (!fromNow && row.gamesCommitted === games)) return false;
    const { setMonthMemberGames } = await import("./month-member-games");
    const res = await setMonthMemberGames({ squadMonthId: monthId, userId, games, by: "reader", fitted: { words, ...(fromNow ? { fromNow } : {}) } });
    if (!res.ok) {
      console.info(`[month-signup] ${games} games for ${userId} on ${monthId} not recorded: ${res.error}`);
      // His payment is CONFIRMED: only an organiser changes its games, so
      // the organisers are told once what he said (2026-11-18).
      if (res.error === "locked") await noteUnrecordedGames({ monthId, userId, games, words, now: new Date() });
    }
    return res.ok && res.games !== row.gamesCommitted;
  } catch (err) {
    console.error(`[month-signup] recording ${games} games for ${userId} on ${monthId} failed:`, err);
    return false;
  }
}

const quoteWords = (s: string | null): string => {
  const raw = (s ?? "").replace(/\s+/g, " ").trim();
  return raw.length > 100 ? `${raw.slice(0, 99)}…` : raw;
};

/**
 * A count read from a message that was not what got stored (above the
 * games he covers, or below the games he has played; `fitGamesCount`):
 * the club's organisers are told ONCE per player, month and count, with
 * his words quoted, in their admin channel. Never throws.
 */
export async function noteFittedGames(p: {
  monthId: string;
  userId: string;
  said: number;
  covers: number;
  played: number;
  stored: number;
  words: string | null;
  now: Date;
}): Promise<void> {
  try {
    const month = await loadSignupMonth(p.monthId);
    if (!month) return;
    if (!(await claimOnce(`${signupKeyPrefix(month.orgId)}games-fitted:${month.id}:${p.userId}:${p.said}`, "admin-notice"))) return;
    const user = await db.user.findUnique({ where: { id: p.userId }, select: { name: true } });
    const text = t(month.language).msu_admin_games_fitted({
      name: user?.name ?? "A player",
      month: monthNameLabel(month.language, month.firstKickoff),
      said: p.said,
      covers: p.covers,
      played: p.played,
      stored: p.stored,
      words: quoteWords(p.words),
    });
    await sendAdminNotice({ orgId: month.orgId, now: p.now, text });
  } catch (err) {
    console.error(`[month-signup] telling the organisers about ${p.userId}'s games for ${p.monthId} failed:`, err);
  }
}

/**
 * A count read from a message for somebody whose payment is CONFIRMED
 * (only an organiser changes those games): the organisers are told ONCE
 * per player, month and count, his words quoted. Never throws.
 */
async function noteUnrecordedGames(p: { monthId: string; userId: string; games: number; words: string | null; now: Date }): Promise<void> {
  try {
    const month = await loadSignupMonth(p.monthId);
    if (!month) return;
    if (!(await claimOnce(`${signupKeyPrefix(month.orgId)}games-unrecorded:${month.id}:${p.userId}:${p.games}`, "admin-notice"))) return;
    const user = await db.user.findUnique({ where: { id: p.userId }, select: { name: true } });
    const text = t(month.language).msu_admin_games_unrecorded({
      name: user?.name ?? "A player",
      month: monthNameLabel(month.language, month.firstKickoff),
      games: p.games,
      words: quoteWords(p.words),
    });
    await sendAdminNotice({ orgId: month.orgId, now: p.now, text });
  } catch (err) {
    console.error(`[month-signup] telling the organisers about ${p.userId}'s games for ${p.monthId} failed:`, err);
  }
}

/**
 * His yes came after every game the join question said had been played
 * (review of #610, item 2): he is not put on the month for games he never
 * said, and the organisers are told once. Never throws.
 */
export async function noteJoinLapsed(p: { monthId: string; userId: string; now: Date }): Promise<void> {
  try {
    const month = await loadSignupMonth(p.monthId);
    if (!month) return;
    if (!(await claimOnce(`${signupKeyPrefix(month.orgId)}join-lapsed:${month.id}:${p.userId}`, "admin-notice"))) return;
    const user = await db.user.findUnique({ where: { id: p.userId }, select: { name: true } });
    const text = t(month.language).msu_admin_join_lapsed({ name: user?.name ?? "A player", month: monthNameLabel(month.language, month.firstKickoff) });
    await sendAdminNotice({ orgId: month.orgId, now: p.now, text });
  } catch (err) {
    console.error(`[month-signup] telling the organisers ${p.userId}'s join of ${p.monthId} lapsed failed:`, err);
  }
}

// ── The list post ──────────────────────────────────────────────────────

/**
 * Record that the group has just seen the sign-up list with this hash:
 *   "group-message"     MatchTime posted it (the scheduler's own claim
 *                       writes that row; this is for a post made outside it);
 *   "signup-list-seen"  a member's paste showed it (does not count towards
 *                       the 30 minutes).
 */
export async function recordSignupListShown(
  month: Pick<SignupMonth, "id" | "orgId">,
  hash: string,
  kind: "group-message" | "signup-list-seen",
): Promise<void> {
  const prefix = signupListKeyPrefix(month.orgId, month.id);
  const shown = await db.sentNotification.count({ where: { key: { startsWith: prefix } } });
  await db.sentNotification.create({ data: { key: `${prefix}${hash}:${shown}`, kind } });
}

/**
 * The sign-up list posts due for a club right now, for `computeDuePosts`:
 * ONE message per month in sign-up, when the list differs from the one the
 * group last saw, at most every 30 minutes, 09:00 to 22:59 London. The key
 * carries a running number, so a list that returns to an earlier state is
 * posted again. The caller has checked the club is monthly.
 */
export async function signupListPosts(
  orgId: string,
  now: Date,
  /** The club's live months, when the poll's sweep has just read them. */
  preloaded?: SignupMonth[] | null,
  /** The club's quiet hours (the scheduler's `features.quietHours`). */
  quiet?: QuietHours | null,
): Promise<{
  posts: Array<{ key: string; text: string }>;
  /** Every month of the club in sign-up, for the scheduler: a match of one
   *  is not announced the weekly way while its list is open. */
  months: Array<{ id: string; monthStart: string; fixture: RecurringFixtureKey }>;
}> {
  const open = (preloaded ?? (await loadLiveMonths(orgId, now))).filter((m) => m.open && m.listOpenedAt);
  const out: Array<{ key: string; text: string }> = [];
  const months = open.map((m) => ({ id: m.id, monthStart: m.monthStart, fixture: m.fixture }));
  for (const month of open) {
    if (!month.endsAt) continue;
    const { text, hash } = renderSignupList(month);
    const prefix = signupListKeyPrefix(orgId, month.id);
    const shown = await db.sentNotification.findMany({
      where: { key: { startsWith: prefix } },
      select: { key: true, kind: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    const due = decideSignupListPost({
      now,
      open: month.open,
      endsAt: month.endsAt,
      hash,
      lastShownHash: shown[0] ? shown[0].key.slice(prefix.length).split(":")[0] : null,
      lastPostAt: shown.find((r) => r.kind === "group-message")?.createdAt ?? null,
      quiet,
    });
    if (due) out.push({ key: `${prefix}${hash}:${shown.length}`, text });
  }
  return { posts: out, months };
}

