/**
 * Server-side brain for the WhatsApp bot. Computes every message the bot
 * should post right now for a given org, with stable idempotency keys so
 * nothing fires twice.
 *
 * The Pi bot polls `/api/whatsapp/due-posts?groupId=X` every ~5 minutes,
 * receives a list of instructions, executes each one, then ACKs with
 * `/api/whatsapp/ack` so we record a `SentNotification` row against the key.
 *
 * Adding a new notification kind = add a new block to `computeDuePosts()`.
 * Bot code doesn't change.
 *
 * All times assumed to be in UK local (Europe/London) because that's where
 * Sutton FC plays. Hour comparisons use a tiny helper that converts a UTC
 * Date to London wall-clock hour — DST-safe.
 */
import { db } from "./db";
import type { BotJob } from "@/generated/prisma/client";
import { BOTJOB_PRIORITY_DEFAULT, mergeBotJobBatches, prioritiseReplyDms } from "./dm-reply-priority";
import { signMagicLinkToken, MAGIC_LINK_TTL } from "./magic-link";
import { appUrl } from "./app-url";
import { buildShortMagicLinkUrl } from "./short-link";
import {
  adminGroupJobInstruction,
  adminGroupPost,
  adminNoticeInstructions,
  loadAdminChannel,
  type LoadedAdminChannel,
} from "./admin-channel";
import type { PiCaps } from "./admin-channel-rules";
import { readGraphicJob } from "./graphic-job";
import { getOrgFeatures, type OrgFeatures } from "./org-features";
import { featureForDueKey } from "./due-key-feature";
import { formatLondon } from "./london-time";
import {
  DEFAULT_RATING_WINDOW_HOURS,
  RATING_REMINDER_HOUR,
  RATING_REMINDER_MAX,
  dueRatingReminder,
  ratingReminderKey,
  sentRatingReminderDays,
} from "./rating-reminder-schedule";
import { firstGameFreeAmong } from "./first-game-free";
import { inMessageHours } from "./message-hours";
import { evaluateFollowupGuard } from "./tentative-followup";
import {
  RECRUIT_CHASE_AFTER_MS,
  ATTENDANCE_ISH_INTENTS,
  buildRecruitChaseText,
  isMatchChaseable,
  isSociableChaseHour,
  recruitChaseKey,
  shouldChaseRecruit,
} from "./recruit-chase";
import { recruitChaseSkippedIds, RECRUIT_MEMBERSHIP_SELECT } from "./recruit-eligibility";
import { composeChaseText, type ChaseKind } from "./message-analyzer";
import { resolveTeamLabels } from "./team-labels";
import { guestGearReminderDms, guestMatchdayDms, guestRatingContext } from "./guest-matchday";
import {
  buildDirectPayCollectorNudge,
  buildFeeAskDm,
  buildFeeConfirmPrompt,
  buildPayChaseDm,
  buildRatingDm,
  buildRatingReminderDm,
  buildTentativeFollowupDm,
} from "./dm-copy";
import { PAY_METHOD_SELECT, availablePayMethods, directPayInstructions } from "./payments";
import { payCollectorName } from "./direct-payment";
import { isNextUpcomingForPosting } from "./next-upcoming-match";
import { isSameRecurringFixture } from "./match-slot";
import { buildMomAnnouncement, buildMomPickedAnnouncement } from "./mom-announcement";
import {
  announcedWinnersOf,
  isMomCivilHour,
  MOM_CIVIL_FROM_HOUR,
  MOM_CIVIL_TO_HOUR,
  momAnnouncementStopped,
  nextFixtureKickoff,
  type MomAnnouncedResult,
} from "./mom-announce-rules";
import { organisersPickMom } from "./mom-chooser";
import { computeBadgeAnnouncements } from "./badge-announcement-scheduler";
import {
  buildBenchOfferGroupPost,
  buildBenchOfferDm,
  buildBenchOfferSlotDetail,
  buildBenchIntroLine,
  buildSquadCompleteBenchInvite,
} from "./bench-offer-copy";
import { leadOffer, untoldOffers, type OfferStamp } from "./bench-offer-batch";
import { buildRatePromoPost, buildMatchDayChaseFallback, isFirstRatePromo, isRatePromoKey, teamSheetNames } from "./group-copy";
import { dayCommaTimeLabel, dayLabel, dayTimeLabel, longDayTimeLabel, weekdayLabel, weekdayTimeLabel } from "./i18n/dates";
import {
  dropOutDeadlineFor,
  hasWeeklyRhythm,
  listPublishDue,
  listPublishHeld,
  weeklyDeadlinesFor,
} from "./weekly-deadlines";
import { isSubstantialSquad } from "./rolling-squad-rules";
import { loadRollingLeftOut } from "./rolling-squad";
import { normaliseLang, type Lang } from "./i18n/lang";
import {
  RECRUIT_ACK_KIND,
  ROSTER_QUIET_MS,
  ROSTER_SHOWN_KIND,
  hasRosterBlock,
  lastRosterShown,
  recruitAckRecently,
  rosterShownRecently,
  shownInQuietWindow,
  squadFingerprint,
  stripRosterBlock,
  type QuietMarkerRow,
} from "./roster-shown";
import { summariseUnpaid, unpaidFollowUpDue } from "./unpaid-rules";
import { isFeeWaived } from "./fee-waiver-rules";
import { recordOpsEvent } from "./ops-alerts";
import {
  feeAskKeys,
  isMonthlyRow,
  loadChoseBench,
  loadPaygPool,
  loadRunningMonths,
  loadSchedulerMonths,
  monthForMatch,
  weekListKeyPrefix,
  weekListPostText,
  weekMembers,
  type RunningMonth,
} from "./monthly-week";
import {
  buildWeekList,
  decideListPost,
  LIST_REPOST_FLOOR_MS,
  matchMorningMessageSent,
  weekListHash,
  type WeekMember,
  type WeekStatus,
} from "./monthly-week-rules";
import { buildMonthlyDailyPost, buildPaygPoolDm, buildPaygPoolGroupPost, buildWeekListPost } from "./monthly-week-copy";
import { matchFormatTitle } from "./match-format-title";
import { decideDailyUpdate, type DailySquad, type DailyUpdate } from "./daily-update-rules";
import { londonMonthStart } from "./squad-month-rules";
import {
  buildAnnounceMatchPost,
  buildAnnounceMonthlyMatchPost,
  buildAskScoreHqPost,
  buildAskScorePost,
  buildBenchOfferContext,
  buildBotIntro,
  buildChasePreKickoffFallback,
  buildDailyInListFallback,
  buildGearReminder,
  buildListPublishedPost,
  buildMatchDayLockedPost,
  buildMatchDayTeamsBlock,
  buildPaymentPollQuestion,
  buildPreKickoffShortFallback,
  buildRollingAnnouncePost,
  buildRollingDeadlineLine,
  buildSquadFullEveningPost,
  buildSquadRosterBlock,
  buildUnpaidGroupReminder,
  buildUnpaidTailText,
} from "./scheduler-copy";
import { withPartnerOffer } from "./partner-ask-rules";
import { withPoolOffer } from "./pool/offer-copy";
import { poolAskRef } from "./admin-group-pool-refs";
import { organisersAnnounce } from "./list-announcer";
import { buildProvisionalReviewNotice } from "./provisional-review-copy";
import {
  parseProvisionalReviewKey,
  provisionalReviewCutoff,
  provisionalReviewKey,
  splitProvisionalByCutoff,
} from "./provisional-review-rules";
import { buildOrganiserListUpdate, buildOrganiserRelay, buildRollingLeftOutNotice, type OrganiserListReason } from "./organisers-list-copy";
import { seedNudgeInstructions } from "./seed-nudge";
import { firstTeamsInstructions } from "./admin-onboarding";
import { isBillingPaused } from "./club-billing-rules";
import { isClubSettingUp } from "./club-setup-rules";
import { minimumToPlay, type GameFormat } from "./min-players";
import { isSquadShort } from "./squad-short";
import { openSquadMinimum, placesToFill } from "./open-squad";
import { decideBenchSuggestion, formatUpOffered, isFormatListJob, planFormatUp, playerRange } from "./flex-format-rules";
import { flexFormatCopy } from "./i18n/flex-format";
import { joinAdminNames } from "./seed-nudge-rules";
import { ORDINARY_MEMBER_WHERE } from "./guest-membership";
import { minPlayersCopy } from "./i18n/min-players";
import { isPaymentMessageKey, paymentMessagesOnFor } from "./payment-messages";

// All user-facing times in bot-posted messages are Europe/London wall
// clock. Wrap date-fns-tz in a short helper so this file reads cleanly.
function format(d: Date, pattern: string): string {
  return formatLondon(d, pattern);
}

// ───────── Same-sport helpers for switch/cancel-format nudges ────────

/** Find the activity with the smallest playersPerTeam in the same sport
 *  family (e.g. "Football") and smaller than `currentPpt`. Used to offer
 *  a 7-a-side → 5-a-side switch when the squad is short. `isActive` is
 *  not a gate — admins call the venue (Goals etc.) to rebook and flip
 *  the match in the app whenever they want; this helper just surfaces
 *  what's configured for the org. */
async function findSmallerSameSportActivity(
  orgId: string,
  currentSportId: string,
  currentPpt: number,
) {
  const currentSport = await db.sport.findUnique({
    where: { id: currentSportId },
    select: { name: true },
  });
  if (!currentSport) return null;
  const family = currentSport.name.split(" ")[0];
  const acts = await db.activity.findMany({
    where: { orgId },
    include: { sport: true },
  });
  return (
    acts
      .filter((a) => a.sport.name.split(" ")[0] === family && a.sport.playersPerTeam < currentPpt)
      .sort((a, b) => a.sport.playersPerTeam - b.sport.playersPerTeam)[0] ?? null
  );
}

/** The fewest players the club can play this game with, in any of its
 *  formats of the same sport family (`minimumToPlay`, min-players.ts):
 *  each format's own minimum (`Activity.minPlayers`), or two full sides
 *  when none is set. With no minimum set anywhere this is two full sides
 *  of the smallest format, as it always was: if Football 5-a-side exists,
 *  10; if only 7-a-side exists, 14. The Vets (2026-11-03) play 7-a-side
 *  with 12 or 13 and set their own. */
async function findMinimumToPlay(
  orgId: string,
  currentSportId: string,
  own: GameFormat,
): Promise<number> {
  const currentSport = await db.sport.findUnique({
    where: { id: currentSportId },
    select: { name: true },
  });
  if (!currentSport) return minimumToPlay(own, []);
  const family = currentSport.name.split(" ")[0];
  const acts = await db.activity.findMany({
    where: { orgId },
    select: { minPlayers: true, sport: { select: { name: true, playersPerTeam: true } } },
  });
  const matching = acts.filter((a) => a.sport?.name.split(" ")[0] === family);
  return minimumToPlay(
    own,
    matching.map((a) => ({ minPlayers: a.minPlayers ?? null, playersPerTeam: a.sport.playersPerTeam })),
  );
}

// ────────────────────────────── Instructions ──────────────────────────────

export type DueInstruction =
  | {
      kind: "group-message";
      key: string;           // idempotency key
      text: string;
      matchId?: string;
      /** Optional — phone numbers (no +) to tag as real WhatsApp mentions. */
      mentions?: string[];
      /** Badges post only (`badge-announcement-scheduler.ts`): the ledger
       *  rows /api/whatsapp/due-posts writes in the same transaction as
       *  the claim. Server-side; stripped before the Pi sees it. */
      badgeLedger?: { userId: string; badgeKey: string; matchId: string | null }[];
      /** Set when this post carries the squad roster (`roster-shown.ts`):
       *  /api/whatsapp/due-posts records it when it hands the post out,
       *  so the next scheduled post does not list the same squad again.
       *  Server-side; stripped before the Pi sees it. */
      rosterShown?: { fingerprint: string };
      /** Set when this post carries a running month's list (the daily
       *  17:00 post, 2026-11-04): /api/whatsapp/due-posts records it as
       *  the list the group last saw (`recordWeekListShown`) when it hands
       *  the post out, so the list post does not repeat it. Server-side;
       *  stripped before the Pi sees it. */
      weekListShown?: { hash: string };
      /** A Man of the Match announcement only (section 6e, 2026-11-16):
       *  what it tells the group, as data, from the same tally its words
       *  were built from. /api/whatsapp/due-posts stores it when it claims
       *  the post ("MoMAnnouncement"), so "who was the last Man of the
       *  Match?" is told exactly as announced. Server-side; stripped before
       *  the Pi sees it. */
      momResult?: MomAnnouncedResult;
    }
  | {
      kind: "group-poll";
      key: string;
      question: string;
      options: string[];
      multi?: boolean;
      matchId?: string;
    }
  // Note: `group-message` + `dm` accept an optional `mentions` array of
  // phone numbers (without +). When present, the bot passes them as
  // whatsapp-web.js mentions so @-prefixed phone numbers in the text
  // become real tagged mentions (notification + clickable). The bot
  // released before this field exists just ignores the extra field
  // — the text renders as plain @-prefixed names.
  | {
      kind: "dm";
      key: string;
      phone: string;         // E.164, no + prefix when the bot uses it as JID
      text: string;
      matchId?: string;
      targetUser?: string;
      /** A guest's match-day DM that carries the team sheet (guest-matchday.ts):
       *  /api/whatsapp/due-posts records this key when it claims the DM.
       *  Server-side; stripped before the Pi sees it. */
      teamsShown?: { key: string };
      /** A badges post relayed to an admin by DM (organisers announce,
       *  2026-10-14 to 2026-10-16; nothing emits it now, badges post in the
       *  players' group): as on `group-message`. Server-side; stripped
       *  before the Pi sees it. */
      badgeLedger?: { userId: string; badgeKey: string; matchId: string | null }[];
    }
  | {
      kind: "bench-prompt";
      key: string;
      phone: string;
      text: string;          // the posted group message (@mentions the user)
      matchId: string;
      userId: string;
      // Bot must ACK with the waMessageId so the reaction-watcher can find it.
    }
  | {
      // Retroactively replace the bot's reaction on an existing message.
      // Used when a player's slot changes after their IN was already
      // reacted to (drop-and-shift, slot-emoji rule fixes, historical
      // corrections). The bot calls msg.react(emoji) which swaps any
      // prior reaction the bot account placed on that message.
      // Older bot builds without this kind will skip the instruction;
      // server emits whatever's queued and ACKs only resolve once a
      // bot version that knows the kind reports back.
      kind: "update-reaction";
      key: string;            // `retro-react-<id>`
      waMessageId: string;
      emoji: string;
    }
  | {
      // Slice 2a (2026-09-30): a post in the club's linked ADMIN group,
      // not its community group, so it carries its own group id. Emitted
      // only when the polling Pi sent `x-mt-pi-caps: admin-group`; the Pi
      // sends it only to a group in its admin-group set. Built by
      // src/lib/admin-channel.ts, never here.
      kind: "admin-group-message";
      key: string;
      groupId: string;
      text: string;
      matchId?: string;
      /** A list poster or team sheet (2026-10-14, graphic-job.ts): the Pi
       *  fetches this signed PNG and posts it with `text` as its caption. */
      imageUrl?: string;
      /** Phones (no +) tagged as real WhatsApp mentions, as on
       *  `group-message` (2026-11-03, `BotJob.mentions`): the text carries
       *  each as "@<phone>". Absent: a plain post. A Pi built before this
       *  ignores it and posts the text untagged. */
      mentions?: string[];
      /** A badges post relayed to the admin group (organisers announce,
       *  2026-10-14 to 2026-10-16; nothing emits it now, badges post in the
       *  players' group): as on `group-message`. Server-side; stripped
       *  before the Pi sees it. */
      badgeLedger?: { userId: string; badgeKey: string; matchId: string | null }[];
      /** The post asks the organisers something a YES answers (L10: the
       *  short-squad notice's MatchTime player pool line): logged as
       *  MatchTime's question once claimed. Server-side; stripped before
       *  the Pi sees it. */
      hqAskRef?: string;
    };

export interface DuePostsResult {
  instructions: DueInstruction[];
  waGroupId: string;
  orgId: string;
}

// ───────────── Post-match deadlines, and the lookback they need ───────────
//
// READ BOTH SIDES BEFORE CHANGING EITHER. The scheduler can only act on a
// match while `getMatchesForScheduler` still loads it, and a COMPLETED
// match is loaded for `POST_MATCH_LOOKBACK_DAYS` after kickoff. Every
// deadline below is measured from kickoff as well, so the invariant is:
//
//     every post-match deadline  <  POST_MATCH_LOOKBACK_DAYS
//
// Break it and the work does not fail, it becomes unreachable: no error,
// no log, nothing posted, ever. That is exactly how Sutton FC's 15 Sept
// 2026 Man of the Match result was lost. The lookback was 6 days, the
// backstop fired 5 days after the match inside a single 15:00 to 16:00
// hour, the bot was down across the only window, and by the time it came
// back the match had dropped out of the query. One day of margin between
// two numbers nobody had written down together.
// `src/lib/__tests__/mom-announcement-recovery.test.ts` pins the
// relationship, so narrowing one side alone turns the suite red.

/** Days after kickoff at which the MoM backstop becomes due. */
export const MOM_BACKSTOP_DAYS = 5;
/**
 * London hours the backstop may speak in, 15:00 up to 20:59. It used to
 * be 15:00 to 15:59, one chance a day; an outage across it lost the
 * announcement. 15:00 is still the earliest it will ever speak, and 21:00
 * is the same civil cutoff the early trigger uses, so the group is never
 * woken up by a result.
 */
export const MOM_BACKSTOP_FROM_HOUR = 15;
export const MOM_BACKSTOP_TO_HOUR = 21;
/** Civil hours for the EARLY trigger, 09:00 up to 20:59. Unchanged. Shared
 *  with the "last Man of the Match" answer (`mom-announce-rules.ts`). */
const MOM_EARLY_FROM_HOUR = MOM_CIVIL_FROM_HOUR;
const MOM_EARLY_TO_HOUR = MOM_CIVIL_TO_HOUR;
/**
 * Hard stop for a MoM announcement, in days after kickoff.
 *
 * Why 9. It has to be comfortably more than `MOM_BACKSTOP_DAYS` or the
 * backstop gets no second chance at all, which is the bug this constant
 * exists to close; 9 leaves four clear days of retry after the first
 * backstop afternoon, against a real outage of 46 hours. It cannot be
 * open ended either: a fortnight-old result is not news, and the club
 * plays weekly so the group would read it as this week's match. The
 * common weekly case is handled more precisely by the next-fixture stop
 * in section 6e (we go quiet as soon as the following fixture has been
 * played, usually day 7); this cap is the outer bound for a club whose
 * next fixture is further off or not scheduled at all.
 */
export const MOM_ANNOUNCE_MAX_AGE_DAYS = 9;
/**
 * Deadline for the match-end money flow (the payment poll, the
 * collector's fee ask, the daily pay chase), in days after kickoff.
 *
 * 6 is not a new rule: it is the bound the old 6 day lookback imposed on
 * these three by accident. It is written down so that widening the
 * lookback for the MoM announcement does not silently start posting a
 * payment poll for a week-old match or extend the chase to the 10 days
 * its own comment claims. Extending how long we chase people for money is
 * a product decision, not a side effect of a scheduling fix.
 */
export const POST_MATCH_END_FLOW_MAX_AGE_DAYS = 6;
/**
 * How far back `getMatchesForScheduler` loads COMPLETED matches. One day
 * of slack past the longest deadline above, so a match is still in hand
 * for the whole life of its last piece of work.
 */
export const POST_MATCH_LOOKBACK_DAYS = MOM_ANNOUNCE_MAX_AGE_DAYS + 1;

// ────────────────────────────── Time helpers ──────────────────────────────

/** Hour-of-day 0-23 in Europe/London, DST-safe. */
function londonHour(at: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "numeric",
    hour12: false,
  }).formatToParts(at);
  const h = parts.find((p) => p.type === "hour")?.value ?? "0";
  return parseInt(h, 10);
}

/**
 * Compose a short "don't forget to pay" paragraph for the daily 17:00
 * chase. Returns null when there's nothing honest to report:
 *   - no recent completed match
 *   - everyone ticked the payment poll (nothing to nag about)
 *   - NOBODY has ticked yet — could mean nobody paid, but more likely
 *     means the poll fired before our paid-tracking was live, or the
 *     votes failed to ACK back to the server. In that case "N unpaid"
 *     is false precision. Wait for the first real payment event to
 *     arrive before chasing.
 */
async function buildUnpaidTail(
  activityId: string,
  lang: Lang,
): Promise<{ text: string; mentions: string[]; unpaid: number } | null> {
  const lastCompleted = await db.match.findFirst({
    where: { activityId, status: "COMPLETED", isHistorical: false },
    orderBy: { date: "desc" },
    include: {
      activity: {
        select: {
          orgId: true,
          org: {
            select: { paymentHolderId: true, paymentTrackingEnabled: true },
          },
        },
      },
      attendances: {
        where: { status: "CONFIRMED" },
        include: { user: { select: { id: true, name: true, phoneNumber: true } } },
      },
      paymentCredits: { select: { count: true } },
    },
  });
  if (!lastCompleted) return null;
  // Org-level kill switch — skip the unpaid tail entirely when the
  // org has opted out of payment tracking. Poll still posts at
  // match-end (gated separately by Match.postMatchEndFlow); only
  // the chase + tracking side-effects go silent.
  if (!lastCompleted.activity.org.paymentTrackingEnabled) return null;

  // The rule lives in `summariseUnpaid` (unpaid-rules.ts) since
  // 2026-10-01, unchanged, so the admin unpaid list (U1) and the
  // weekly-rhythm group reminder count exactly as this tail does:
  //   - the payment holder is left out: they collect the fees, and
  //     chasing them would be embarrassing (null means nobody is left out
  //     until an admin sets one in /admin/settings or onboarding);
  //   - bulk credits ("Amir paid for 4 players") come off the count, for
  //     players whose own Attendance rows are not marked;
  //   - no signal (nobody paid, no credit) or nobody owing: null. False
  //     precision is worse than silence.
  const summary = summariseUnpaid({
    // A regular's row is paid for by the month (monthly squad, slice 5):
    // never unpaid. No club on "weekly" has such a row.
    confirmed: lastCompleted.attendances.filter((a) => !isMonthlyRow(a)),
    payerId: lastCompleted.activity.org.paymentHolderId ?? null,
    creditCount: lastCompleted.paymentCredits.reduce((s, c) => s + c.count, 0),
  });
  if (!summary) return null;
  const unpaid = summary.unpaid;

  // Poll-only format per Sait's suggestion (2026-04-25). No naming,
  // no shaming — point everyone at the original payment poll. Anyone
  // who's already paid clears themselves by ticking their team. The
  // poll-vote → paidAt wiring takes care of the rest.
  const text = buildUnpaidTailText(unpaid, lang);
  // No mentions needed — we don't tag anyone in the poll-only style.
  const mentions: string[] = [];
  // `unpaid` is for the organisers' list update (list-announcer.ts), which
  // says the count in its own words; the group's tail is `text`.
  return { text, mentions, unpaid };
}

// `buildSquadRosterBlock` and `buildMatchDayTeamsBlock` moved verbatim to
// `./scheduler-copy.ts` (pure, no Prisma) on 2026-09-17 so the golden
// snapshot can pin their bytes. Same words, same layout.

/** Date-only key for "daily X" idempotency (YYYY-MM-DD in London). */
function londonDateKey(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function hoursBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / (1000 * 60 * 60);
}

/**
 * One-time introductory message posted on the org's first active
 * activity. Built from the org's ENABLED feature modules only — a
 * group running just MoM + ratings must not be promised attendance /
 * bench / teams / payments it'll never see. No hardcoded owner name
 * (was "Ask @Kemal" — Sutton-specific; other groups have their own
 * admins). Kemal flagged 2026-05-19: any static Sutton value has to
 * become per-group dynamic.
 */
function botIntroMessage(f: OrgFeatures): string {
  // The words live in `scheduler-copy.ts` (pure, golden-pinned) and
  // come from the string table for the org's language.
  return buildBotIntro(
    f,
    buildBenchIntroLine({ lang: f.language, organiser: f.benchPickMode === "organiser" }),
    f.language,
  );
}

// ─────────────────────────── Main entry point ─────────────────────────────

export async function computeDuePosts(
  groupId: string,
  /** TEST-ONLY clock override — the e2e suite passes a fixed instant
   *  (via the x-test-now header on /api/whatsapp/due-posts, gated on
   *  MT_TEST_MODE) so time-of-day windows (rate-dm from 08:00 onward,
   *  reminder 18-19) are deterministic. Never set in prod. */
  nowOverride?: Date,
  /** What the polling Pi said it can do (`x-mt-pi-caps`, slice 2a). An
   *  older Pi sends nothing: no admin-group posts are emitted for it, and
   *  admin notices fall back to the owner by DM. */
  piCaps: PiCaps = { adminGroup: false },
  /** A monthly club's running months, when the caller (the due-posts
   *  route's sweep) has just read them. Null or omitted: read here. */
  preloadedMonths: RunningMonth[] | null = null,
  /** A monthly club's live months (sign-up, slice 3), when the due-posts
   *  route's sweep has just read them. Null or omitted: read here. */
  preloadedLiveMonths: import("./month-signup").SignupMonth[] | null = null,
  /** `replyPriority`: DM_REPLY_PRIORITY_ENABLED as the due-posts route
   *  read it (src/lib/dm-reply-priority.ts). Off or omitted: today's
   *  BotJob query and today's order, exactly. */
  /** `preview`: the route's test-only `x-no-claim` poll (MT_TEST_MODE=1).
   *  Nothing is claimed, so nothing is deleted either (pay-link-job.ts). */
  /** `analysisPending`: the Pi still holds some of this group's messages
   *  unanalysed, so the route will hold every group post on this poll
   *  (`analysis-hold.ts`, Sutton FC 2026-11-29). The chase lead is not asked
   *  of the model for a post nobody will see; the next poll asks. */
  opts: {
    replyPriority?: boolean;
    poolEnv?: Record<string, string | undefined>;
    preview?: boolean;
    analysisPending?: boolean;
  } = {},
): Promise<DuePostsResult | null> {
  const org = await db.organisation.findFirst({
    where: { whatsappGroupId: groupId, whatsappBotEnabled: true },
  });
  if (!org) return null;

  const now = nowOverride ?? new Date();
  const out: DueInstruction[] = [];
  // `botjob-<id>` keys of queued replies (dm-reply-priority.ts). Filled
  // only when `opts.replyPriority` is on.
  const replyKeys = new Set<string>();

  // The club's admin channel (slice 2a), read at most once per poll and
  // only when an admin notice is actually due, exactly as the admin list
  // used to be.
  let adminChannel: LoadedAdminChannel | null | undefined;
  const getAdminChannel = async (): Promise<LoadedAdminChannel | null> => {
    if (adminChannel === undefined) adminChannel = await loadAdminChannel(org.id);
    return adminChannel;
  };
  const admin: AdminNoticeContext = { piCaps, getChannel: getAdminChannel };

  // Pull every already-sent notification we might care about: those linked
  // to this org's matches, plus any org-wide notifications (matchId=null)
  // keyed by orgId.
  const sent = await db.sentNotification.findMany({
    where: {
      OR: [
        { match: { activity: { orgId: org.id } } },
        { key: { startsWith: `org-${org.id}:` } },
      ],
    },
    select: { key: true },
  });
  const sentKeys = new Set(sent.map((s) => s.key));

  // ── Org-level: one-time bot introduction ─────────────────────────────
  // Fires once per org, the first time the org has at least one active
  // activity AND the bot is enabled. Explains what MatchTime is and how
  // the flow works so group members aren't confused by bot posts.
  //
  // Never for a club approved through self-join (`approvedAt` set): its
  // introduction is the group hello `decideClub` queues, which also
  // claims this key. The `approvedAt` check covers a club approved
  // before that claim existed. It can only ever remove a send, so a club
  // that predates self-join (Sutton FC) is exactly as it was.
  {
    const introKey = `org-${org.id}:bot-intro`;
    if (!org.approvedAt && !sentKeys.has(introKey)) {
      const hasActiveActivity = await db.activity.count({
        where: { orgId: org.id, isActive: true },
      });
      if (hasActiveActivity > 0) {
        out.push({
          kind: "group-message",
          key: introKey,
          text: botIntroMessage(await getOrgFeatures(org.id)),
        });
      }
    }
  }

  // ── "New players to review", for the admins ─────────────────────────
  // When the analyzer auto-creates Memberships for unknown group senders
  // or names in a pasted list (see api/whatsapp/analyze/route.ts
  // createProvisionalByName), admins need to review them: set phone,
  // position, seed rating, or remove if not a player.
  //
  // ONCE PER PLAYER (2026-10-15). It used to be keyed by the day, so it
  // fired every morning about the same unreviewed players (twelve times in
  // two weeks in a club rehearsal). Now it is keyed by the newest waiting
  // player's added time and names only players added since the last
  // notice, with a count of those still waiting from earlier
  // (provisional-review-rules.ts).
  {
    const waiting = await db.membership.findMany({
      where: { orgId: org.id, provisionallyAddedAt: { not: null }, leftAt: null },
      include: { user: { select: { name: true } } },
      orderBy: { provisionallyAddedAt: "desc" },
      take: 200,
    });
    const newestAddedAt = waiting[0]?.provisionallyAddedAt ?? null;
    let fresh: typeof waiting = [];
    let earlier: typeof waiting = [];
    if (newestAddedAt) {
      // A notice sent before this change (keyed by the day) counts from
      // when it was sent; read only if there is one.
      const legacyKeys = [...sentKeys].filter((k) => parseProvisionalReviewKey(org.id, k) === "legacy");
      const legacySentAt = new Map(
        legacyKeys.length === 0
          ? []
          : (
              await db.sentNotification.findMany({
                where: { key: { in: legacyKeys } },
                select: { key: true, createdAt: true },
              })
            ).map((r) => [r.key, r.createdAt] as const),
      );
      const cutoff = provisionalReviewCutoff({ orgId: org.id, sentKeys, legacySentAt, newestAddedAt });
      ({ fresh, earlier } = splitProvisionalByCutoff(waiting, cutoff));
    }
    const channel = newestAddedAt && fresh.length > 0 ? await getAdminChannel() : null;
    if (channel && newestAddedAt) {
      // HOW EACH GOT THERE (2026-10-14). A provisional player who has a
      // message of their own on record posted in the group; one with none
      // was added by name (a pasted list, or someone else's message). It
      // used to say "auto-added after posting in the group" of all of them.
      const authored = new Set(
        (
          await db.analyzedMessage.findMany({
            where: { orgId: org.id, authorUserId: { in: fresh.map((p) => p.userId) } },
            select: { authorUserId: true },
            distinct: ["authorUserId"],
          })
        ).map((r) => r.authorUserId),
      );
      const named = fresh.filter((p) => p.user.name);
      const posted = named.filter((p) => authored.has(p.userId)).map((p) => p.user.name!);
      const listed = named.filter((p) => !authored.has(p.userId)).map((p) => p.user.name!);
      // Through the admin channel (slice 2a), each admin's own signed-in
      // link that names the club by DM (2026-09-30); in an admin group the
      // plain URL, once. In the club's language.
      out.push(
        ...(await adminNoticeInstructions({
          channel,
          piCaps,
          sentKeys,
          now,
          key: (who) => provisionalReviewKey(org.id, who, newestAddedAt),
          notice: {
            nextPath: "/admin/players",
            text: (link, audience) =>
              buildProvisionalReviewNotice({
                posted,
                listed,
                stillWaiting: earlier.length,
                link,
                audience,
                plainUrl: appUrl("/admin/players"),
                lang: channel.language,
              }),
          },
        })),
      );
    }
  }

  // Teams proposed in the admin group ("Teams ready", team-proposal.ts):
  // queues admin-group BotJobs only, emitted by the loop just below.
  await (await import("./team-proposal"))
    .teamProposalJobs({ org, now })
    .catch((err) => console.error(`[team-proposal] org ${org.id}:`, err instanceof Error ? err.message : "failed"));

  // ── Ad-hoc admin-queued BotJobs (test DMs, one-off messages) ────────
  // Any unsent row is emitted as a matching instruction; idempotency key
  // is `botjob-${id}` so ACK marks sentAt via the existing flow + our
  // separate BotJob update below (see /api/whatsapp/ack).
  {
    let jobs = await db.botJob.findMany({
      where: {
        orgId: org.id,
        sentAt: null,
        // Future-dated personal reminders (sendAfter > now) are NOT yet
        // due — skip them until their time passes. Immediate jobs have
        // sendAfter = null and always pass this filter.
        OR: [{ sendAfter: null }, { sendAfter: { lte: now } }],
      },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    // Conversational replies first (FNF 2026-10-16, dm-reply-priority.ts):
    // only with the flag on, also read the due reply DMs the 20 above
    // missed and the older unsent DMs to the same phones. Fails open to
    // the 20 above.
    if (opts.replyPriority) {
      jobs = await withReplyPriorityJobs(org.id, now, jobs);
      for (const job of jobs) {
        if (job.kind === "dm" && job.phone && job.priority > BOTJOB_PRIORITY_DEFAULT) replyKeys.add(`botjob-${job.id}`);
      }
    }
    // A partner club's ask (cross-club ask, review M3): held until the Pi
    // polling says it forwards quoted ids, or a reply to the ask could not
    // be told from an IN for the player's own game. It stays queued; the
    // asking club is told after 10 minutes if its id never comes back.
    const partnerAskPostJobIds = new Set(
      jobs.some((j) => j.kind === "group")
        ? (
            (await Promise.resolve()
              .then(() =>
                db.partnerAsk.findMany({
                  where: { postJobId: { in: jobs.filter((j) => j.kind === "group").map((j) => j.id) } },
                  select: { postJobId: true },
                }),
              )
              .catch(() => [])) ?? []
          ).map((a) => a.postJobId)
        : [],
    );
    // One team sheet per set of teams (2026-10-30, admin-group-graphics.ts):
    // the matches whose team sheet is already going out on this poll.
    const teamSheetsEmitted = new Set<string>();
    // A queued pay link goes only to someone who still owes NOW (Sutton,
    // 2026-11-17: released in quiet hours, 8 players marked paid before
    // the 09:00 send all got the link). One check for the pay links in this
    // batch: a moot unclaimed one is deleted; a claimed one (its
    // `botjob-<id>` row, which `sentKeys` never loads), a preview poll or a
    // failed check holds (pay-link-job.ts). No pay link in the batch: no
    // reads.
    const payLinkVerdicts = await (await import("./pay-link-job")).payLinkJobVerdicts(
      jobs.filter((j) => j.kind === "dm"),
      { preview: opts.preview === true },
    );
    // A new player's welcome held overnight goes only to someone still an
    // ordinary active member of the club (review of the welcome DM,
    // 10 Dec 2026, welcome-dm.ts). No welcome in the batch: no reads.
    const welcomeVerdicts = await (await import("./welcome-dm")).welcomeJobVerdicts(
      jobs.filter((j) => j.kind === "dm"),
      { preview: opts.preview === true },
    );
    // A guest's change DM held through quiet hours goes only while still
    // true (T620, review of 2dd9f081, 3: guest-match-change.ts). No change
    // DM in the batch: no reads.
    const guestChangeVerdicts = await (await import("./guest-match-change")).guestChangeBotJobVerdicts(
      jobs.filter((j) => j.kind === "dm"),
      { now, preview: opts.preview === true },
    );
    for (const job of jobs) {
      const key = `botjob-${job.id}`;
      if (sentKeys.has(key)) continue;
      if (partnerAskPostJobIds.has(job.id) && !piCaps.quotedIds) {
        console.warn(`[partner-ask] job ${job.id}: held, this Pi does not forward quoted ids`);
        continue;
      }
      if ((payLinkVerdicts.get(job.id) ?? "send") !== "send") continue;
      if ((welcomeVerdicts.get(job.id) ?? "send") !== "send") continue;
      if ((guestChangeVerdicts.get(job.id) ?? "send") !== "send") continue;
      if (job.kind === "dm" && job.phone) {
        out.push({
          kind: "dm",
          key,
          phone: job.phone,
          text: job.text,
        });
      } else if (job.kind === "group") {
        // Two lists queued for one match: only the newest goes out (Vets,
        // 2026-11-16); the older is closed, never sent.
        if (isFormatListJob(job) && (await (await import("./format-resize")).formatListJobSuperseded(job, now))) continue;
        out.push({
          kind: "group-message",
          key,
          // A partner club's ask going out on a later day than it was
          // queued is rendered again now, so "tomorrow" is never a day late
          // (review of #612, `freshAskPostText`). The list a format switch
          // queued is rendered again from the squad as it is now (Vets,
          // 2026-11-16, `freshFormatListText`). Every other job as queued.
          text: partnerAskPostJobIds.has(job.id)
            ? await (await import("./partner-ask")).freshAskPostText(job, now)
            : isFormatListJob(job)
              ? await (await import("./format-resize")).freshFormatListText(job, now)
              : job.text,
          // Real tags (2026-11-03): "@<phone>" in the text, the phones here.
          ...(job.mentions?.length ? { mentions: [...job.mentions] } : {}),
        });
      } else if (job.kind === "admin-group") {
        // An admin notice queued for the admin group (slice 2a,
        // `sendAdminNotice`). Where it goes is decided now, when we know
        // whether this Pi can post there; held overnight; otherwise the
        // owner by DM, so it is never swallowed.
        const channel = await getAdminChannel();
        const instr = channel ? adminGroupJobInstruction(job, channel, piCaps, now) : null;
        if (!instr) continue;
        // A team sheet showing exactly the teams of the last one drawn is
        // not sent again; a second one for the same match waits a poll.
        // Fails open: a read that fails sends, as before this check.
        const graphic = readGraphicJob(job.pollOptions);
        if (graphic?.kind === "teams") {
          const verdict = await (await import("./admin-group-graphics"))
            .teamSheetJobVerdict({ job, orgId: org.id, now, emitted: teamSheetsEmitted })
            .catch((err: unknown) => {
              console.error(`[graphics] job ${job.id}: same-sheet check failed, sending:`, err instanceof Error ? err.message : "failed");
              return "send" as const;
            });
          if (verdict !== "send") continue;
          teamSheetsEmitted.add(graphic.matchId);
        }
        out.push(instr);
      } else if (job.kind === "group-poll" && job.pollQuestion && job.pollOptions.length >= 2) {
        // Ad-hoc admin-queued poll (e.g. feedback polls). Reuses the
        // same `botjob-<id>` ack key so sentAt clears on delivery.
        out.push({
          kind: "group-poll",
          key,
          question: job.pollQuestion,
          options: job.pollOptions,
          multi: job.pollMulti,
        });
      }
    }
  }

  // ── Tentative-availability follow-up DMs ─────────────────────────────
  // A player who signalled UNCERTAIN availability ("maybe, will confirm
  // later", "in if my back holds up") was recorded as a MAYBE for a match
  // with a dueAt = kickoff − 24h (see lib/tentative-followup.ts). When a
  // row falls due we re-check the player's CURRENT state (the send-time
  // guard): if they've since confirmed/dropped, the squad is full, or the
  // match completed/cancelled, the question is moot — resolve the row
  // silently and DON'T DM. Otherwise DM them a short, PII-safe nudge for a
  // firm IN/OUT. Idempotency key `<matchId>:tentative-followup:<userId>`;
  // notifiedAt is stamped on ACK so it fires exactly once.
  {
    const dueRows = await db.tentativeAvailability.findMany({
      where: {
        resolvedAt: null,
        notifiedAt: null,
        dueAt: { lte: now },
        match: { activity: { orgId: org.id } },
      },
      include: {
        user: { select: { id: true, name: true, phoneNumber: true } },
        match: {
          select: {
            id: true,
            date: true,
            status: true,
            maxPlayers: true,
            // The match's org language: the follow-up is written in it.
            activity: { select: { name: true, org: { select: { language: true, openSquad: true } } } },
          },
        },
      },
      orderBy: { dueAt: "asc" },
      take: 20,
    });
    // Per-category opt-out: players with subTentativeDm=false asked not to
    // get the "you were a maybe — in or out?" nudge. Default is subscribed.
    const tentativeOptedOut =
      dueRows.length > 0
        ? new Set(
            (
              await db.membership.findMany({
                where: { orgId: org.id, subTentativeDm: false },
                select: { userId: true },
              })
            ).map((mem) => mem.userId),
          )
        : new Set<string>();
    for (const row of dueRows) {
      const key = `${row.match.id}:tentative-followup:${row.user.id}`;
      if (sentKeys.has(key)) continue;
      if (tentativeOptedOut.has(row.user.id)) continue; // opted out of tentative DMs

      // Send-time guard: re-check current state. Resolve-and-skip when the
      // question is moot; only DM genuinely-unresolved players.
      const confirmedCount = await db.attendance.count({
        where: { matchId: row.match.id, status: "CONFIRMED" },
      });
      const att = await db.attendance.findUnique({
        where: { matchId_userId: { matchId: row.match.id, userId: row.user.id } },
        select: { status: true },
      });
      const decision = evaluateFollowupGuard({
        matchStatus: row.match.status,
        attendanceStatus: att?.status ?? null,
        confirmedCount,
        // An open squad is never full: the maybe is still asked.
        maxPlayers: row.match.activity.org.openSquad ? Number.POSITIVE_INFINITY : row.match.maxPlayers,
      });
      if (decision === "skip") {
        // Moot — mark resolved so it never re-evaluates or DMs.
        await db.tentativeAvailability
          .update({ where: { id: row.id }, data: { resolvedAt: now } })
          .catch(() => {});
        continue;
      }

      // No phone on record → can't DM. Leave the row open (an admin can
      // chase) rather than spam the group; don't resolve.
      if (!row.user.phoneNumber) continue;

      out.push({
        kind: "dm",
        key,
        targetUser: row.user.id,
        phone: row.user.phoneNumber.replace(/^\+/, ""),
        matchId: row.match.id,
        text: buildTentativeFollowupDm({
          playerName: row.user.name,
          activityName: matchFormatTitle(row.match.activity.name, row.match.maxPlayers, { openSquad: row.match.activity.org.openSquad }),
          whenLabel: dayTimeLabel(row.match.activity.org.language, row.match.date),
          lang: row.match.activity.org.language,
        }),
      });
    }
  }

  // ── Retroactive reactions ───────────────────────────────────────────
  // Queued by registerAttendance (and ad-hoc cleanup scripts) when a
  // prior IN message's slot emoji needs to change. Emit each unsent
  // row; ACK via key `retro-react-<id>` (see /api/whatsapp/ack).
  {
    const retros = await db.retroReaction.findMany({
      where: { orgId: org.id, sentAt: null },
      orderBy: { createdAt: "asc" },
      take: 30,
    });
    for (const r of retros) {
      const key = `retro-react-${r.id}`;
      if (sentKeys.has(key)) continue;
      out.push({
        kind: "update-reaction",
        key,
        waMessageId: r.waMessageId,
        emoji: r.emoji,
      });
    }
  }

  // Load all matches we care about: everything still upcoming, plus every
  // COMPLETED match young enough that post-match work (MoM announcement,
  // rating reminders, the money flow) can still be due on it. The length
  // of this lookback is not free-standing: see the deadline block near
  // the top of this file for the invariant it has to satisfy.
  const windowStart = new Date(now.getTime() - POST_MATCH_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  //
  // The query also returns CANCELLED matches whose London day may not be
  // over yet. They are split off here, so `matches` is exactly the list it
  // always was and nothing that reads it ever sees a cancelled match. The
  // cancelled ones have a single reader: the next-upcoming gate of the
  // announcement and the 17:00 post, which holds next week's posts until
  // the cancelled game's day is over (see next-upcoming-match.ts, rule 3).
  const loaded = await getMatchesForScheduler(org.id, windowStart, now);
  const matches = loaded.filter((x) => x.status !== "CANCELLED");
  const cancelledHolds = loaded.filter((x) => x.status === "CANCELLED");

  // Read ONCE, before the per-match loop, and used twice: the 17:00
  // full-squad post needs `features.bench` while it composes (a post
  // that promises to tag the bench where the scheduler never posts a
  // bench tag would be a lie, and the post-compute filter below can
  // only drop a whole instruction, not a paragraph of one), and the
  // filter itself needs the same object. Moved up from the filter on
  // 2026-09-17; it is a pure read either way, so nothing else changes.
  const features = await getOrgFeatures(org.id);

  // MONTHLY SQUAD (slice 5, 2026-10-06): a club on "monthly" reads its
  // running months once per poll. A club on "weekly" (Sutton FC, and every
  // club before this) makes no query here and every match below gets
  // `null`, which is every branch exactly as it was.
  //
  // If the month's rows cannot be read, a monthly club gets NO posts on
  // this poll rather than its weekly-shaped ones (a payment poll to the
  // regulars, a roster beside the list): the next poll retries, and the
  // failure is recorded on /admin/health. The poll never throws for it.
  let runningMonths: Awaited<ReturnType<typeof loadRunningMonths>> = [];
  if (features.squadMode === "monthly") {
    try {
      // Slice 6: with the months closed lately, so the after-match gates
      // of a month's last game (no payment poll, no "how much each?")
      // outlive the close the morning after it.
      runningMonths = preloadedMonths ?? (await loadSchedulerMonths(org.id, now));
    } catch (err) {
      console.error(`[scheduler] org ${org.id}: the running months could not be read; no posts on this poll:`, err);
      await recordOpsEvent({
        orgId: org.id,
        kind: "monthly-squad",
        severity: "warning",
        title: "Monthly squad: the month could not be read",
        detail: `Scheduled posts were skipped for one poll because the club's running month could not be loaded: ${String(
          (err as Error)?.message ?? err,
        ).slice(0, 300)}`,
        dedupeKey: `months-unreadable:${formatLondon(now, "yyyy-MM-dd")}`,
        now,
      });
      return { instructions: [], waGroupId: groupId, orgId: org.id };
    }
  }

  // MONTHLY SQUAD (slice 3, 2026-10-06): the month's SIGN-UP list, for a
  // month that is "open" (MDs/monthly-squad-plan-2026-10-05.md, 4.1). One
  // message per month, when the list differs from the one the group last
  // saw, at most every 30 minutes, 09:00 to 22:59 London
  // (`decideSignupListPost`). Its keys are `org-<id>:msu:list:`, never the
  // weekly list's `<matchId>:month-list:`. A club on "weekly" makes no
  // query here. A failure costs this one post, never the poll.
  let signupMonths: Array<{ id: string; monthStart: string; fixture: { orgId: string; venue: string; dayOfWeek: number } }> = [];
  // PR #464 review: a month MatchTime HELD for its organiser (a club's first
  // monthly month, `tellMonthHeld`) and nobody has started. Its games are
  // not run the weekly way beside the group's own list. "YYYY-MM-01".
  let heldMonths: Array<{ monthStart: string; fixture: { orgId: string; venue: string; dayOfWeek: number } }> = [];
  if (features.squadMode === "monthly") {
    try {
      const { signupKeyPrefix } = await import("./month-signup");
      const prefix = `${signupKeyPrefix(org.id)}held:`;
      const held = (await db.sentNotification.findMany({ where: { key: { startsWith: prefix } }, select: { key: true } })).map((h) => ({
        monthStart: h.key.slice(prefix.length, prefix.length + 10),
        activityId: h.key.slice(prefix.length + 11),
      }));
      // By FIXTURE (the key's activity, PR #464 review round 2): a club with
      // two weekly games holds only the one whose month waits.
      const acts = held.length === 0 ? [] : await db.activity.findMany({ where: { orgId: org.id, id: { in: held.map((h) => h.activityId) } }, select: { id: true, venue: true, dayOfWeek: true } });
      heldMonths = held.flatMap((h) => {
        const a = acts.find((x) => x.id === h.activityId);
        return a ? [{ monthStart: h.monthStart, fixture: { orgId: org.id, venue: a.venue, dayOfWeek: a.dayOfWeek } }] : [];
      });
    } catch (err) {
      console.error(`[scheduler] org ${org.id}: the held months could not be read on this poll:`, err);
    }
    // A FIRST month that will be held but is not yet (Vets sandbox A2, 14
    // Dec 2026): the hold comes at 10:00 when its list is due, but the
    // group announcement of its first game was due from 09:00, so the
    // group heard of a month MatchTime then told the organiser it would
    // post nothing about. Counted as held from the start; the organiser's
    // notice keeps its own time (`firstMonthsAwaitingHold`, month-signup.ts).
    // Read only while some game here has no month MatchTime holds.
    try {
      const unheld = matches.some(
        (m) =>
          (runningMonths.length === 0 || monthForMatch(runningMonths, m) === null) &&
          !heldMonths.some((h) => h.monthStart === londonMonthStart(m.date) && isSameRecurringFixture(h.fixture, m.activity)),
      );
      if (unheld) {
        const { firstMonthsAwaitingHold } = await import("./month-signup");
        heldMonths = [...heldMonths, ...(await firstMonthsAwaitingHold(org.id, now))];
      }
    } catch (err) {
      console.error(`[scheduler] org ${org.id}: the club's first months could not be read on this poll:`, err);
    }
    // The club's live months: the sweep's, else ONE read here for both
    // the sign-up list and the payment posts.
    let liveMonths = preloadedLiveMonths;
    try {
      const { signupListPosts, loadLiveMonths } = await import("./month-signup");
      liveMonths ??= await loadLiveMonths(org.id, now);
      const signup = await signupListPosts(org.id, now, liveMonths, features.quietHours);
      signupMonths = signup.months;
      for (const p of signup.posts) out.push({ kind: "group-message", key: p.key, text: p.text });
    } catch (err) {
      console.error(`[scheduler] org ${org.id}: the sign-up list could not be computed on this poll:`, err);
    }
    // Slice 4 (plan 4.2 and 4.3): the priced list (one post per price), the
    // group's count a day before the pay-by date, and a DM to each regular
    // who has not paid. Keys are `org-<id>:mpy:`; each is claimed when it
    // is handed out, so none is sent twice. Bank transfer only: nothing
    // here is a pay link. A club on "weekly" never reaches this.
    // Not at all while the club neither tracks nor collects payments
    // (2026-11-03, `payment-messages.ts`): the Vets were DMed about it daily.
    try {
      const { monthPaymentPosts } = await import("./month-payment");
      if (paymentMessagesOnFor(features)) out.push(...(await monthPaymentPosts(org.id, now, liveMonths, features.quietHours)));
    } catch (err) {
      console.error(`[scheduler] org ${org.id}: the month's payment posts could not be computed on this poll:`, err);
    }
  }

  for (const m of matches) {
    const found = runningMonths.length > 0 ? monthForMatch(runningMonths, m) : null;
    // A CLOSED month (slice 6) still answers for its played games, so they
    // get no payment poll after the close. It is never the month of a game
    // still to be played: nothing in the weekly flow runs for it any more.
    const month = found?.closed && (m.status === "UPCOMING" || m.status === "TEAMS_GENERATED" || m.status === "TEAMS_PUBLISHED") && m.date.getTime() > now.getTime() ? null : found;
    // A match of a month still in SIGN-UP (slice 3): no regulars are on it
    // yet and no week's list is posted, but it is a monthly match all the
    // same, so it is not announced or chased the weekly way.
    const signupMonth =
      !month && signupMonths.length > 0
        ? (signupMonths.find((x) => x.monthStart === londonMonthStart(m.date) && isSameRecurringFixture(x.fixture, m.activity)) ?? null)
        : null;
    // The pay as you go price stays in the week's list and the pool's
    // offer whatever the payment flags (2026-11-03): it is what an open
    // place costs, a fact of the game a player decides on, not a payment
    // message. Pool and friend-link offers say it the same way.
    const paygPricePence = org.paygPricePence ?? null;
    const monthly: MonthlyMatchContext | null = month
      ? {
          monthId: month.id,
          seeded: m.rollingSeededAt != null && m.rollingSeededAt.getTime() >= month.createdAt.getTime(),
          members: weekMembers(month, m.id),
          paygPricePence,
        }
      : signupMonth
        ? { monthId: signupMonth.id, seeded: false, signup: true, members: [], paygPricePence }
        : heldMonths.some((h) => h.monthStart === londonMonthStart(m.date) && isSameRecurringFixture(h.fixture, m.activity))
          ? // Held, not started: treated as in sign-up, so nothing weekly goes out.
            { monthId: "", seeded: false, signup: true, held: true, members: [], paygPricePence }
          : null;
    await computeForMatch(m, now, sentKeys, out, groupId, matches, features, admin, monthly, cancelledHolds, opts.poolEnv, opts.analysisPending === true);
  }

  // ── "Rate your players before the first teams" (2026-10-15) ─────────
  //   Once per club, to its admins through the admin channel, when most
  //   players likely to play have no seed rating and the club has no peer
  //   ratings yet, so the first balanced teams would be close to random.
  //   The rule and its timing: seed-nudge-rules.ts. Keys
  //   `org-<id>:seed-nudge:<who>`, unclassified by the feature filter below.
  //
  // ── "Teams for <weekday>" (2026-10-15, admin-onboarding-rules.ts) ────
  //   Once per club, in its admin group, when the squad is first set for
  //   its first proposed teams. Computed BEFORE the seed nudge: when it
  //   carries the seed line its key is under the nudge's namespace, and the
  //   nudge is skipped on this poll, so the admins never get both.
  const firstTeams = await firstTeamsInstructions({
    org: {
      id: org.id,
      live: !isClubSettingUp(org),
      adminGroupId: org.adminGroupId ?? null,
      teamsReadyTime: org.teamsReadyTime ?? null,
      listAnnouncer: org.listAnnouncer ?? null,
      billingPaused: isBillingPaused(org),
    },
    features,
    matches,
    sentKeys,
    now,
    piCaps,
    getChannel: getAdminChannel,
  });
  out.push(...firstTeams.instructions);
  if (!firstTeams.withSeed) {
    out.push(
      ...(await seedNudgeInstructions({
        org: { id: org.id, live: !isClubSettingUp(org), liveAt: org.liveAt },
        features,
        matches,
        sentKeys,
        now,
        piCaps,
        getChannel: getAdminChannel,
      })),
    );
  }

  // ── Badge announcements (2026-10-01) ──────────────────────────────
  //   One post per match, 18:00 London two days after it, listing the
  //   badges newly earned and never announced. Skipped outright, with no
  //   query, when the club has the feature off; also caught by the
  //   key filter below. See badge-announcements.ts.
  //   The players' group for EVERY club, whoever announces the list
  //   (Kemal, 2026-10-16; from 2026-10-14 to 2026-10-16 an organisers-mode
  //   club had it relayed to the admin channel). No double post from that
  //   window: a post relayed to the admin group used this same key, so it
  //   is in `sentKeys` and not due again; one relayed by DM
  //   (`…:badges:<adminId>`) wrote its ledger rows, so those badges are
  //   announced already and the post builds empty.
  if (features.badgeAnnouncements) {
    out.push(
      ...(await computeBadgeAnnouncements({
        orgId: org.id,
        lang: features.language,
        matches,
        sentKeys,
        now,
      })),
    );
  }

  // ── Per-org feature gate (post-compute filter) ───────────────────
  //   Sections compute as normal; here we drop any instruction whose
  //   capability is switched off for this org. Done as a single
  //   key-classified filter rather than threading flags through every
  //   section — zero control-flow risk to the live scheduler, one
  //   reviewable transform. The key → feature mapping (and which keys
  //   are never gated) lives in `due-key-feature.ts`, shared with the
  //   payment-claim classifier's "last message" context.
  //   The same rule is read BEFORE the chase composer's model call
  //   (`chaseText`), so a post this gate would drop costs no call.
  const gated = out.filter((instr) => featureGateAllows(features, instr));

  // Conversational replies take the first DM slots (dm-reply-priority.ts).
  // Off: `gated` exactly as before.
  const instructions = opts.replyPriority ? prioritiseReplyDms(gated, replyKeys) : gated;
  return { instructions, waGroupId: groupId, orgId: org.id };
}

/**
 * THE PER-ORG FEATURE GATE, one definition. False for an instruction whose
 * capability is switched off for the club: it is never sent. Read by the
 * filter at the end of `computeDuePosts` and, before the model is asked
 * for a chase's opening line, by `chaseText` (2026-11-04: a ratings-only
 * club with attendance off paid 15 composer calls in a week for chases
 * this gate then dropped).
 */
export function featureGateAllows(features: OrgFeatures, instr: { kind: string; key: string }): boolean {
  // The bench-prompt kind is bench regardless of key shape.
  if (instr.kind === "bench-prompt" && !features.bench) return false;
  // Nothing about payments while the club neither tracks nor collects
  // them (2026-11-03, `payment-messages.ts`), whatever section made it.
  const paymentsOn = paymentMessagesOnFor(features);
  if (!paymentsOn && isPaymentMessageKey(instr.key)) return false;
  const f = featureForDueKey(instr.key);
  return f === null ? true : features[f];
}

/**
 * Flag on only (dm-reply-priority.ts): today's createdAt-ordered 20 BotJob
 * rows, plus the due reply DMs they missed, plus every older unsent DM to
 * those replies' phones, so that a reply never overtakes an earlier DM to
 * the same person. Merged in createdAt order. Any failure: today's rows.
 */
async function withReplyPriorityJobs(orgId: string, now: Date, base: BotJob[]): Promise<BotJob[]> {
  try {
    const due = { orgId, sentAt: null, OR: [{ sendAfter: null }, { sendAfter: { lte: now } }] };
    const replies = await db.botJob.findMany({
      where: { ...due, kind: "dm", priority: { gt: BOTJOB_PRIORITY_DEFAULT } },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    const have = new Set(base.map((j) => j.id));
    const missing = replies.filter((r) => !have.has(r.id) && r.phone);
    if (missing.length === 0) return base;
    const latest = new Date(Math.max(...missing.map((r) => r.createdAt.getTime())));
    const earlier = await db.botJob.findMany({
      where: { ...due, kind: "dm", phone: { in: [...new Set(missing.map((r) => r.phone!))] }, createdAt: { lte: latest } },
      orderBy: { createdAt: "asc" },
      take: 40,
    });
    return mergeBotJobBatches(base, missing, earlier);
  } catch (err) {
    console.error(`[reply-priority] org ${orgId}: the reply DMs could not be read; today's order this poll:`, err);
    return base;
  }
}

type MatchWithIncludes = Awaited<ReturnType<typeof getMatchesForScheduler>>[number];

/**
 * A match of a club on "monthly" that belongs to a RUNNING month (slice 5,
 * MDs/monthly-squad-plan-2026-10-05.md section 5). Null for every match
 * of a weekly club, and for a monthly club's match with no running month:
 * `computeForMatch` then does exactly what it did before monthly mode.
 */
interface MonthlyMatchContext {
  monthId: string;
  /** The month is still in sign-up (slice 3): its list is the sign-up
   *  list, and the cold "say IN" announcement must not go out beside it. */
  signup?: boolean;
  /** The month is HELD for its organiser and nobody has started it
   *  (`tellMonthHeld`, month-signup.ts): the organisers were told nothing
   *  is posted for its games until they start it. Comes with `signup`. */
  held?: boolean;
  /** The month's regulars have been put onto this match. */
  seeded: boolean;
  members: WeekMember[];
  paygPricePence: number | null;
}

/** How long the PAYG fee question waits for a sent-ack before one re-ask. */
const FEE_REASK_AFTER_MS = 30 * 60 * 1000;

/** What a scheduled admin notice needs: the Pi's capabilities and the
 *  club's admin channel, loaded lazily once per poll (slice 2a). */
interface AdminNoticeContext {
  piCaps: PiCaps;
  getChannel: () => Promise<LoadedAdminChannel | null>;
}

/**
 * How far back a CANCELLED match is loaded. Its only use is the
 * cancelled-day hold, which ends at London midnight after its kickoff
 * day, always less than 24 hours after kickoff. The pure gate decides the
 * exact moment; this only has to be wide enough.
 */
const CANCELLED_HOLD_LOOKBACK_MS = 24 * 60 * 60 * 1000;

async function getMatchesForScheduler(orgId: string, windowStart: Date, now: Date) {
  return db.match.findMany({
    where: {
      activity: { orgId },
      isHistorical: false,
      OR: [
        { status: { in: ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] } },
        { status: "COMPLETED", date: { gte: windowStart } },
        // For the cancelled-day hold ONLY. The caller splits these rows
        // off before anything else reads the list.
        { status: "CANCELLED", date: { gte: new Date(now.getTime() - CANCELLED_HOLD_LOOKBACK_MS) } },
      ],
    },
    include: {
      activity: {
        include: {
          sport: true,
          // Money-collector + payment-collection flag, for the
          // match-end "how much per player?" DM (gated below).
          org: {
            select: {
              // The club's name, for the guests' match-day DM (block 5c).
              name: true,
              paymentCollectionEnabled: true,
              paymentHolderId: true,
              // The daily pay chase names only the ways the club can
              // take payment (`availablePayMethods`, FNF 2026-10-16).
              ...PAY_METHOD_SELECT,
              // And the club's own words on paying the collector directly
              // (one line, only when direct is offered, 2026-10-16). Not for
              // a monthly club (`squadMode`, read by `directPayInstructions`).
              paymentInstructions: true,
              squadMode: true,
              // The weekly-rhythm unpaid reminder (2026-10-01) is gated on it.
              paymentTrackingEnabled: true,
              teamLabels: true,
              // The group's language: every static post below reads it.
              language: true,
              // Weekly deadlines (2026-09-30, slice 3): club level, resolved
              // per match by `weeklyDeadlinesFor`. All NULL for Sutton FC.
              dropOutDeadlineDay: true,
              dropOutDeadlineTime: true,
              listPublishDay: true,
              listPublishTime: true,
            },
          },
        },
      },
      attendances: { include: { user: { select: { id: true, name: true, phoneNumber: true } } } },
      teamAssignments: { include: { user: { select: { id: true, name: true } } } },
      benchConfirmations: { where: { resolvedAt: null } },
      benchSlotOffers: { where: { resolvedAt: null } },
      // Bulk payment credits, for the weekly-rhythm unpaid reminder.
      paymentCredits: { select: { count: true } },
    },
    orderBy: { date: "asc" },
  });
}

// ───────────────────────────── Per-match compute ──────────────────────────

async function computeForMatch(
  m: MatchWithIncludes,
  now: Date,
  sentKeys: Set<string>,
  out: DueInstruction[],
  groupId: string,
  siblingMatches: MatchWithIncludes[],
  features: OrgFeatures,
  admin: AdminNoticeContext,
  /** Monthly squad, slice 5. Null: a weekly club, or no running month. */
  monthly: MonthlyMatchContext | null = null,
  /** CANCELLED matches of the club whose day may not be over. Read ONLY by
   *  the next-upcoming gate of the announcement and the 17:00 post. */
  cancelledHolds: MatchWithIncludes[] = [],
  /** The pool switch as the due-posts request read it (local player pool
   *  L5a): the short-squad notice's pool line. */
  poolEnv?: Record<string, string | undefined>,
  /** The route will hold this poll's group posts for analysis
   *  (`analysis-hold.ts`): the chase lead is not asked of the model. */
  analysisPending = false,
) {
  /**
   * The composed chase, or null for the static copy: a rolling-squad or
   * monthly match, or nothing the composer could find to chase.
   *
   * The composer (message-analyzer.ts) builds the whole post from the
   * rows, with the model writing only the opening line, and falls back to
   * the fixed line itself when the model fails, so the post it returns is
   * always the full post. Null from it means there was nothing to read.
   */
  async function composeChase(kind: ChaseKind, withRoster: boolean): Promise<string | null> {
    // ROLLING SQUAD (2026-09-30): fixed text, never the composer. Its
    // prompt knows nothing about a carried-over squad and would tell
    // players who are already in to "say IN". Clubs without the setting
    // (Sutton FC) keep the composer.
    if (features.rollingSquad) return null;
    // MONTHLY SQUAD (slice 5): the same argument for a month's regulars.
    if (monthly) return null;
    // A poll whose group posts are held for analysis (analysis-hold.ts):
    // the post is composed again, with the model, on the poll after the
    // Pi's flush. Nothing composed here is sent.
    if (analysisPending) return null;
    try {
      const text = await composeChaseText({ groupId, kind, matchId: m.id, now, withRoster });
      if (text && text.trim().length > 0) return text;
      console.error(
        `[scheduler] DEGRADED: composeChaseText found nothing to chase for ` +
          `kind=${kind} group=${groupId} match=${m.id}; sending the STATIC chase copy.`,
      );
    } catch (err) {
      console.error(
        `[scheduler] DEGRADED: compose ${kind} threw for group=${groupId}; sending the STATIC chase copy.`,
        err,
      );
    }
    return null;
  }
  const matchId = m.id;
  // Every post below names this game by the size it is played at
  // (`match-format-title.ts`, 2026-11-16): a 7-a-side activity whose game
  // was switched to 8 a side is "Football 8-a-side" in its list, chases
  // and reminders. A club's own name with no size in it is unchanged.
  //
  // OPEN SQUAD (2026-11-17, open-squad.ts): no size at all ("Football"),
  // no places, and the minimum is the only number. `need` below is then
  // how many are short of the minimum, so every post that asks for
  // players asks only while the game cannot be played, and every "full"
  // branch is a squad at or above its minimum, which says nothing.
  const openSquad = features.openSquad === true;
  const activity = { ...m.activity, name: matchFormatTitle(m.activity.name, m.maxPlayers, { openSquad, lang: m.activity.org?.language ?? null, sportName: m.activity.sport?.name ?? null }) };
  const sport = activity.sport;
  const minimum = openSquadMinimum({ minPlayers: activity.minPlayers ?? null, playersPerTeam: sport.playersPerTeam });
  /**
   * A club on "monthly" whose month MatchTime does not hold yet (no
   * SquadMonth for this match; the Vets group, 3 Nov 2026). The squad
   * starts from the organiser's posted list and IN is only for a pay as
   * you go player or a named guest taking an open place (Kemal,
   * 2026-11-03), so the confirmed count is only whoever happened to say
   * IN. Every weekly post that counts that squad and asks for more is
   * held back: the 17:00 post, the match-day and pre-kickoff chases and
   * the published list. The announcement has its own monthly copy.
   * Always false for a weekly club.
   */
  const noMonthYet = !monthly && features.squadMode === "monthly";
  /**
   * A month MatchTime HELD for its organiser, not started yet. The held
   * notice and the day-before nudge told the organisers "I am posting
   * nothing for it, that game included", so the chases that count the
   * squad and ask for more stay quiet, as for `noMonthYet` (Vets sandbox,
   * Fri 4 Dec 2026: "Still *14 short*" went out on December's first game).
   */
  const heldMonth = monthly?.held === true;
  /**
   * The month's regulars are not on this match: the month is still in
   * SIGN-UP (a month started late, even on match day: sign-up then runs two
   * hours, `signupEndsAt`), HELD for its organiser (`held` comes with
   * `signup`), or RUNNING but not seeded onto this game (the seed failed or
   * was skipped: the sweep threw in the poll after sign-up ended, or a
   * stale earlier game of the fixture made the seeder pass this one). The
   * squad on the match is only whoever said IN, so the chases that count it
   * and ask for more ("Still 14 short") say nothing, to the group or to the
   * organisers (review of 097ae71a, 4 Dec 2026), and the day-before nudges
   * wait (`regularsNotOnYet`). Once the regulars are seeded a chase whose
   * window is still open goes out with their count; a lifted hold is a
   * started month, so its chases are back.
   */
  const monthRegularsNotOn = monthly !== null && (monthly.signup === true || !monthly.seeded);
  // THE GROUP'S LANGUAGE (`Organisation.language`), once per match. Read
  // defensively: the unit-test fixtures build `activity.org` by hand and
  // some omit it; Prisma always selects it. Unknown or missing is English,
  // and the English bytes are pinned by the golden snapshot.
  const lang: Lang = normaliseLang(activity.org?.language);
  const hoursUntilMatch = hoursBetween(now, m.date);
  const hoursSinceMatch = -hoursUntilMatch;

  // Cancelled matches never trigger anything further. Short-circuit.
  if (m.status === "CANCELLED") return;

  const confirmed = m.attendances
    .filter((a) => a.status === "CONFIRMED")
    .sort((a, b) => a.position - b.position);
  const bench = m.attendances
    .filter((a) => a.status === "BENCH")
    .sort((a, b) => a.position - b.position);
  /** The places. An open squad's "places" are its minimum: every chase,
   *  roster count and ask below reads it as the number to reach. */
  const maxPlayers = openSquad ? minimum : m.maxPlayers;
  const need = placesToFill({ openSquad, confirmed: confirmed.length, maxPlayers: m.maxPlayers, minimum });
  /**
   * THE SQUAD IS SHORT (2026-11-04, squad-short.ts): below the game's own
   * minimum, or two full sides of its format when none is set. Every
   * "short" said to the organisers reads this: the 10:00 "Low numbers"
   * offer and the chase notices to the admin channel. `need` stays the
   * open places, which the players' chases still ask to fill.
   */
  const isShort = openSquad
    ? confirmed.length < minimum
    : isSquadShort(confirmed.length, {
        minPlayers: activity.minPlayers ?? null,
        maxPlayers,
        playersPerTeam: sport.playersPerTeam,
      });

  // ── THE SAME SQUAD IS NOT LISTED TWICE (2026-10-06) ──────────────────
  //   Sutton FC, Tue 6 Oct: the analyze reply posted the squad at 07:28
  //   and the morning chase posted the same thirteen names at 08:00. See
  //   `roster-shown.ts` for the markers. Read lazily and at most once per
  //   match per poll, and only by a post that is actually due.
  //   FAILS OPEN: if the read throws, nothing was "shown" and every post
  //   goes out with its roster, exactly as before this existed.
  const squadKey = squadFingerprint({
    confirmedUserIds: confirmed.map((a) => a.userId),
    benchUserIds: bench.map((a) => a.userId),
    // The match's own places, as the reply path keys it (route.ts), so an
    // open squad's squad shown by either is the same squad (review of #623).
    maxPlayers: m.maxPlayers,
  });
  /** What a post that DOES carry the roster hands to the dispatcher. */
  const rosterMark = { fingerprint: squadKey };
  let quietRows: Promise<QuietMarkerRow[]> | undefined;
  const loadQuietRows = (): Promise<QuietMarkerRow[]> =>
    (quietRows ??= db.sentNotification
      .findMany({
        where: {
          matchId: m.id,
          kind: { in: [ROSTER_SHOWN_KIND, RECRUIT_ACK_KIND] },
          createdAt: { gte: new Date(now.getTime() - ROSTER_QUIET_MS) },
        },
        select: { key: true, kind: true, createdAt: true },
      })
      .catch((err) => {
        console.error(`[scheduler] could not read the roster-shown markers for match ${m.id}:`, err);
        return [];
      }));
  /** Was this exact squad posted to the group in the last three hours? */
  const rosterJustShown = async (): Promise<boolean> =>
    rosterShownRecently(await loadQuietRows(), { matchId: m.id, fingerprint: squadKey, now });
  /**
   * A chase post, with the squad list unless the group has just seen this
   * exact squad. The composed post is built with or without the list
   * (the composer renders it from the rows); the static copy, which may
   * carry one, has it cut out.
   *
   * `key` is the players' group post it will go out as. A post the
   * feature gate will drop (`featureGateAllows`: attendance off, a
   * ratings-only club) gets the static copy with no model call and no
   * read, and is dropped at the gate as before (2026-11-04).
   */
  async function chaseText(
    kind: ChaseKind,
    key: string,
    staticFallback: () => string,
  ): Promise<{ text: string; rosterShown?: { fingerprint: string } }> {
    if (!featureGateAllows(features, { kind: "group-message", key })) return { text: staticFallback() };
    const withRoster = !(await rosterJustShown());
    const composed = await composeChase(kind, withRoster);
    if (composed) return withRoster ? { text: composed, rosterShown: rosterMark } : { text: composed };
    const text = staticFallback();
    if (!hasRosterBlock(text)) return { text };
    if (withRoster) return { text, rosterShown: rosterMark };
    return { text: stripRosterBlock(text) };
  }

  // ── ONE MORNING MESSAGE ON MATCH DAY (Kemal, 2026-11-09) ─────────────
  //   The players' group gets one message about the game on match morning.
  //   The one rule is `matchMorningMessageSent` (monthly-week-rules.ts);
  //   the month's list (block 2-monthly), a weekly club's final list (block
  //   2-weekly, `listPublishHeld`) and the morning chase (block 4c) read it.
  //   For a weekly club "unchanged" is the squad the group last saw: the
  //   newest roster-shown marker, at any age. Read lazily, at most once per
  //   match per poll. FAILS OPEN: unknown or unreadable is "changed", and
  //   the post goes out as before.
  /** The match-day morning chase's key for a London day (block 4c). */
  const morningChaseKey = (dayKey: string) => `${matchId}:chase-match-day-morning:${dayKey}`;
  let lastShownRead: Promise<{ fingerprint: string } | null> | undefined;
  const squadAsLastShown = async (): Promise<boolean> =>
    (
      await (lastShownRead ??= db.sentNotification
        .findFirst({
          where: { matchId: m.id, kind: ROSTER_SHOWN_KIND },
          orderBy: { createdAt: "desc" },
          select: { key: true, kind: true, createdAt: true },
        })
        .then((row) => lastRosterShown(row ? [row] : [], m.id))
        .catch((err) => {
          console.error(`[scheduler] could not read the last roster shown for match ${m.id}:`, err);
          return null;
        }))
    )?.fingerprint === squadKey;
  /** A weekly club's final list (block 2-weekly): its key, and whether it
   *  goes out on this poll. */
  const weeklyListKey = `${matchId}:list-published`;
  let weeklyListPostedNow = false;
  /** When the group saw a weekly club's final list, for the morning chase:
   *  on this poll, or when its row was written while the squad is still
   *  the one the group last saw. Null otherwise. */
  const weeklyListShownAt = async (): Promise<Date | null> => {
    if (weeklyListPostedNow) return now;
    if (!sentKeys.has(weeklyListKey) || !(await squadAsLastShown())) return null;
    const row = await db.sentNotification
      .findUnique({ where: { key: weeklyListKey }, select: { createdAt: true } })
      .catch(() => null);
    return row?.createdAt ?? null;
  };

  // ── WHO ANNOUNCES THE LIST AND TEAMS (2026-10-14) ────────────────────
  //   `Organisation.listAnnouncer` (list-announcer.ts). On "organisers"
  //   (FNF: the admins reveal the list and the teams as graphics in their
  //   own announcements group) every post below that would list the squad
  //   in the players' group goes to the club's ADMIN CHANNEL instead
  //   (admin-channel.ts: the admin group when linked and postable, else
  //   the existing DM fallback), as `buildOrganiserListUpdate`, written for
  //   the admins and built from the rows. No model call.
  //
  //   KEYS. The post's own key for the admin group, `<key>:<adminId>` for
  //   a DM, so a switch of channel cannot send it twice on one channel.
  //   The key classifier at the bottom of `computeDuePosts` reads the same
  //   prefix, so the attendance gate still applies.
  //
  //   Each call site keeps the default branch untouched in an `else`, so
  //   a club on "matchtime" (Sutton FC) posts byte for byte as before.
  const organisers = organisersAnnounce(features);
  // WHO CHOOSES MAN OF THE MATCH (2026-10-18, mom-chooser.ts). On
  // "organisers" the score ask in HQ asks for it too, the rating DMs ask
  // for ratings only, and the announcement follows the organisers' pick
  // instead of a vote. "players" (every club before this) is unchanged.
  const momByOrganisers = organisersPickMom(features);
  /** The partner clubs the organisers could ask for this match (slice
   *  S5), read once, and only when a short-squad notice goes to them. */
  let partnerOfferRead: Promise<string[] | null> | null = null;
  const partnerOffer = (): Promise<string[] | null> =>
    (partnerOfferRead ??= import("./partner-ask")
      .then((x) => x.partnerOfferFor(m.activity.orgId, { id: matchId, date: m.date }, now))
      .catch(() => null));
  /** The MatchTime player pool's band for this match (L5a), read once, and
   *  only when a short-squad notice goes to the organisers. Null (the pool
   *  closed for the club, no venue, nobody near, an ask open): the notice
   *  is exactly as before. */
  let poolBandRead: Promise<"few" | "5+" | null> | null = null;
  const poolBand = (): Promise<"few" | "5+" | null> =>
    (poolBandRead ??= import("./pool/panel")
      .then((x) => x.poolNoticeBand(m.activity.orgId, { id: matchId, date: m.date }, now, poolEnv))
      .then((b) => (b === "few" || b === "5+" ? b : null))
      .catch(() => null));
  async function toOrganisers(
    key: string,
    reason: OrganiserListReason,
    extra: {
      unpaid?: number | null;
      partnerOffer?: string[] | null;
      poolBand?: "few" | "5+" | null;
      leftOut?: Array<{ name: string | null }> | null;
    } = {},
  ): Promise<void> {
    const channel = await admin.getChannel();
    if (!channel) return;
    const { partnerOffer, poolBand: band, ...listExtra } = extra;
    const instructions = await adminNoticeInstructions({
        channel,
        piCaps: admin.piCaps,
        sentKeys,
        now,
        matchId,
        key: (who) => (who === "admin-group" ? key : `${key}:${who}`),
        notice: {
          // A partner club to ask (cross-club ask, slice S5): the notice
          // ends with one line and links the match page. None: the
          // notice is exactly as before (`withPartnerOffer`).
          ...(partnerOffer || band ? { nextPath: `/matches/${matchId}` } : {}),
          text: (link: string, audience?: "dm" | "group") =>
            withPoolOffer(
              withPartnerOffer(
                buildOrganiserListUpdate({
                  reason,
                  activityName: activity.name,
                  whenLabel: dayTimeLabel(lang, m.date),
                  confirmed: confirmed.map((a) => a.user),
                  bench: bench.map((a) => a.user),
                  maxPlayers,
                  openSquad,
                  lang,
                  ...listExtra,
                }),
                partnerOffer ?? null,
                link,
                lang,
              ),
              band ?? null,
              link,
              lang,
              { inHq: audience === "group" },
            ),
        },
      });
    // In the admin group the pool line is a question a YES answers (L10):
    // logged as MatchTime's question once the post is claimed.
    out.push(...(band ? instructions.map((i) => (i.kind === "admin-group-message" ? { ...i, hqAskRef: poolAskRef(matchId) } : i)) : instructions));
  }
  /**
   * A players' group post that names nobody, relayed to the admin channel
   * under the relay lead ("For the organisers, not posted in the players'
   * group:") for the organisers to forward. Kemal, 2026-10-14, after the
   * club rehearsal: the rating notice. (The badges post was relayed too
   * until 2026-10-16; it now goes in the players' group for every club.)
   * Same channel, same keys and same fallback as `toOrganisers`.
   */
  async function relayToOrganisers(key: string, text: string): Promise<void> {
    const channel = await admin.getChannel();
    if (!channel) return;
    out.push(
      ...(await adminNoticeInstructions({
        channel,
        piCaps: admin.piCaps,
        sentKeys,
        now,
        matchId,
        key: (who) => (who === "admin-group" ? key : `${key}:${who}`),
        notice: { text: buildOrganiserRelay(text, lang) },
      })),
    );
  }

  // ── 1. Announce the match ─────────────────────────────────────────────
  //     Two gates beyond "this match exists":
  //
  //     (a) Time-of-day window — only fire 09:00–12:59 London. The
  //         generate-matches cron now runs daily at 00:00 UTC = 01:00 BST,
  //         so without this gate the announcement landed at ~01:20 BST
  //         the moment the new match row was created. Middle-of-night
  //         posts wake people up.
  //     (b) "Is this actually the next match in this recurring fixture?" — when
  //         today's match is still UPCOMING/TEAMS_GENERATED/TEAMS_PUBLISHED
  //         and next week's match has just been created, only the
  //         current week's announcement should ever be live. Once
  //         today's match flips to COMPLETED the next morning's tick
  //         picks up the future one. Effect: the announcement always
  //         reads "next match" from the group's perspective, never
  //         "next-but-one".
  //     (c) Empty squad — this post is a cold open, so it must never land
  //         on a fixture people have already signed up for. Incident
  //         2026-09-06 (Sutton FC, live group): at 09:00 the bot
  //         announced the Tue 8 Sept match — "Say IN to join. First 14
  //         confirmed play", no roster, no count — when SIX players were
  //         already confirmed. To the group it read as though the squad
  //         had been wiped and everyone had to sign up again. No gate had
  //         misfired: the match was created 27 Aug, gate (b) correctly
  //         held the post while the 1 Sept match was still next, the bot
  //         was muted 1-5 Sept, and this was the first 09:00-13:00 window
  //         with the bot live. The post was simply the wrong message for
  //         the state. Kemal's call: "it shouldn't fire if the squad is
  //         non-empty as we already announce at 5pm" — the 17:00 evening
  //         update (§2) covers a fixture the moment anyone is in, and
  //         unlike this template it carries the roster and the real
  //         count. Suppression, not rewording.
  {
    const key = `${matchId}:announce-match`;
    const lh = londonHour(now);
    const inAnnounceWindow = lh >= 9 && lh < 13;
    // "Is this the next match in this recurring fixture?" — suppressed
    // when an earlier unplayed match in the same fixture (org/venue/
    // weekday — NOT activityId, which a format switch re-points) exists
    // (next-week rollover), OR when a co-timed duplicate/ghost with a
    // lower id exists anywhere in the org (format-switch defense), OR
    // while an earlier CANCELLED match of the fixture has not had its
    // London day yet (2026-10-13: the week after a cancelled game is
    // announced the morning after that game's day, as after a played one).
    // Pure, unit-tested.
    const isNextUpcoming =
      m.status === "UPCOMING" && hoursUntilMatch > 24
        ? isNextUpcomingForPosting([...siblingMatches, ...cancelledHolds], m, now)
        : false;

    // "Non-empty" means CONFIRMED, deliberately — not "confirmed or
    // bench". The announcement's only ask is "Say IN to join. First N
    // confirmed play", so the thing it invites people to become is a
    // confirmed player; while nobody holds a playing spot the ask is
    // still literally true and the group has been told nothing yet.
    // The odd case that separates the two definitions is a populated
    // bench with ZERO confirmed. That is degenerate — the bench only
    // fills once the squad is past maxPlayers, so it needs every
    // confirmed player to drop with no bench promotion behind them — and
    // in it announcing is still correct: the squad really is empty, N
    // players really are needed, and the bench players are not being
    // told their spot vanished (they keep it, and the 17:00 roster shows
    // it). Requiring an empty bench too would suppress the announcement
    // permanently on a fixture nobody is actually playing in.
    const squadEmpty = confirmed.length === 0;

    // ── 1-rolling. The rolling squad's announcement (2026-09-30, R1 of
    //    MDs/friday-group-features-plan-2026-09-30.md). Same window, same
    //    next-upcoming gate, its own key. Only when the squad was carried
    //    over onto this match AND at least one player was carried; with
    //    nobody carried the cold announcement below fires as today. When
    //    this one is due the cold one is not, so the group never gets both.
    //    A separate block with no `return`: nothing below is skipped.
    let rollingAnnounceDue = false;
    {
      const rollingKey = `${matchId}:rolling-announce`;
      if (
        features.rollingSquad &&
        m.rollingSeededAt != null &&
        !sentKeys.has(rollingKey) &&
        m.status === "UPCOMING" &&
        hoursUntilMatch > 24 &&
        inAnnounceWindow &&
        isNextUpcoming
      ) {
        const carried = await db.attendanceEvent.count({
          where: { matchId, cause: "rolling-squad" },
        });
        if (carried > 0) {
          rollingAnnounceDue = true;
          // After a cancelled week, who was left out for saying OUT for
          // it (2026-10-24, Kemal): for the ORGANISERS only, never the
          // players' group. Inside their notice when they announce;
          // otherwise its own notice on their channel, once.
          const leftOut = await loadRollingLeftOut(matchId);
          if (!organisers && leftOut.length > 0) {
            const channel = await admin.getChannel();
            if (channel) {
              const leftOutKey = `${matchId}:rolling-announce-left-out`;
              out.push(
                ...(await adminNoticeInstructions({
                  channel,
                  piCaps: admin.piCaps,
                  sentKeys,
                  now,
                  matchId,
                  key: (who) => (who === "admin-group" ? leftOutKey : `${leftOutKey}:${who}`),
                  notice: {
                    text: buildRollingLeftOutNotice({
                      activityName: activity.name,
                      whenLabel: dayTimeLabel(lang, m.date),
                      leftOut,
                      lang,
                    }),
                  },
                })),
              );
            }
          }
          // The organisers announce: the carried squad goes to them.
          if (organisers) await toOrganisers(rollingKey, "announce", { leftOut });
          else out.push({
            kind: "group-message",
            key: rollingKey,
            matchId,
            text: buildRollingAnnouncePost({
              activityName: activity.name,
              dateLabel: longDayTimeLabel(lang, m.date),
              venue: activity.venue,
              deadline: weekdayTimeLabel(lang, dropOutDeadlineFor(m, activity.org)),
              confirmed: confirmed.map((a) => a.user),
              bench: bench.map((a) => a.user),
              maxPlayers,
              openSquad,
              // Slice 2b: an organiser-pick club says IN puts you on the
              // waiting list, and the organisers pick.
              organiserPicks: features.benchPickMode === "organiser",
              lang,
            }),
          });
        }
      }
    }

    if (
      !sentKeys.has(key) &&
      !rollingAnnounceDue &&
      m.status === "UPCOMING" &&
      hoursUntilMatch > 24 &&
      inAnnounceWindow &&
      isNextUpcoming &&
      squadEmpty &&
      // MONTHLY SQUAD: a match of a month MatchTime holds (in sign-up,
      // held for the organiser, or running) is never announced here. In
      // sign-up the month's list is the announcement; held, nothing goes
      // out until the organiser starts it; running, the week's list
      // (block 2-monthly) is posted once the regulars are seeded. Before
      // this gate also held for a running month (2026-11-03), a running
      // month's match that was not seeded yet got the weekly "Say IN to
      // join". Null for every weekly club.
      !monthly
    ) {
      // A club on "monthly" with no month yet (the Vets group, 3 Nov
      // 2026: no SquadMonth row, and the weekly "Say IN to join. First 14
      // confirmed play." went out). The regulars paid for the month and
      // are in every game, so its own announcement: only pay as you go
      // players and guests say IN, and the organiser posts the list.
      // The organisers announce: they are told the list is open instead.
      if (organisers) await toOrganisers(key, "announce");
      else if (noMonthYet) {
        let organiser: string | null = null;
        try {
          const { loadOrganiserName } = await import("./group-hello-load");
          const { firstName } = await import("./group-hello");
          organiser = firstName(await loadOrganiserName(activity.orgId));
        } catch (err) {
          // The line reads without a name; the post is not lost for it.
          console.error(`[scheduler] match ${matchId}: the organiser's name could not be read:`, err);
        }
        out.push({
          kind: "group-message",
          key,
          matchId,
          text: buildAnnounceMonthlyMatchPost({
            activityName: activity.name,
            dateLabel: longDayTimeLabel(lang, m.date),
            venue: activity.venue,
            organiser,
            lang,
          }),
        });
      } else out.push({
        kind: "group-message",
        key,
        matchId,
        text: buildAnnounceMatchPost({
          activityName: activity.name,
          dateLabel: longDayTimeLabel(lang, m.date),
          venue: activity.venue,
          maxPlayers,
          openSquad,
          lang,
        }),
      });
    }
  }

  // ── 2. Daily 17:00 evening update ────────────────────────────────────
  //     One post per day at 17:00. WHETHER it is due and WHICH post it is
  //     comes from ONE pure rule, `decideDailyUpdate`
  //     (daily-update-rules.ts, Kemal 2026-11-04), read by the organisers'
  //     path and the players' group path alike, weekly and monthly:
  //       2-pre.     Match day, teams generated: the two line-ups
  //       2-pre-alt. Match day, weekly squad full, no teams: roster + nudge
  //       2a.        Places open: chase + unpaid tail
  //       2b.        Squad full, bench under `BENCH_THIN_BELOW`: the
  //                  roster, the bench, an ask for benchers, + unpaid tail
  //       2b-stop.   Squad full, bench of 3 or more: NOTHING, not even the
  //                  unpaid tail (the rule answers no post at all)
  //       2b-locked. "Squad complete" went out today, bench thin: the
  //                  unpaid tail alone, if any
  //       2-monthly. A running month: the month's list, posted by block
  //                  2-monthly below on this same key
  //     One shared key, so we never fire two 17:00 posts in the same day.
  /** A running month's daily post is due (2026-11-04): its key and whether
   *  it carries the bench ask. Posted by block 2-monthly. */
  let monthlyDaily: { key: string; benchAsk: boolean } | null = null;
  {
    const dayKey = londonDateKey(now);
    const isEvening = londonHour(now) >= 17 && londonHour(now) < 18;
    const beforeDeadline = now < m.attendanceDeadline;
    // Pre-match: any state where the match still needs people in the
    // group thinking about it — covers UPCOMING (squad still forming),
    // TEAMS_GENERATED, and TEAMS_PUBLISHED (lineup is locked but match
    // hasn't kicked off yet). Completed/cancelled matches don't fire
    // 5pm posts even though they're still in the scheduler window for
    // MoM and rating-reminder purposes.
    const isPrematch =
      m.status === "UPCOMING" ||
      m.status === "TEAMS_GENERATED" ||
      m.status === "TEAMS_PUBLISHED";

    // "Is this the soonest unplayed match in the fixture?" — same gate
    // as announce-match. When today's match is still unplayed and next
    // week's match has been auto-created, only the current week's
    // 5pm post is relevant. Without this, both matches fire their own
    // evening-update and the group sees a "next week is empty, need
    // 14" chase at 17:00 the same day as today's actual match. The same
    // goes for the day of a CANCELLED match: next week's 17:00 post
    // starts the day after it (the cancelled-day hold, 2026-10-13).
    const isNextUpcoming = isPrematch
      ? isNextUpcomingForPosting([...siblingMatches, ...cancelledHolds], m, now)
      : false;

    // Single shared key for the entire 17:00 evening slot. Whichever
    // branch fires first claims today; subsequent ticks see this key in
    // sentKeys and skip the whole block. Prevents the previous bug where
    // bench-thin firing at 17:04 didn't block unpaid-only firing at 17:09
    // five minutes later.
    const eveningKey = `${matchId}:evening-update:${dayKey}`;

    // WEEKLY DEADLINES, D4 (2026-09-30, plan 3.3): a club with both a
    // drop-out deadline and a list publish time has its week told by the
    // announcement and the list (and, until 2026-11-05, the drop-out
    // reminder and the organisers' summary), so the daily 17:00 post is off
    // on every day except match day (where the line-up and the full-squad
    // nudge still matter). False for a club without
    // both settings, so Sutton FC's 17:00 post is untouched.
    const weeklyRhythmQuietDay = hasWeeklyRhythm(activity.org) && dayKey !== londonDateKey(m.date);

    // THE ONE RULE (2026-11-04). Read once, in the 17:00 hour, for a match
    // still to be played that is the fixture's next, and only while today's
    // post is unsent. Everything below acts on its answer.
    let daily: DailyUpdate | null = null;
    if (isEvening && isPrematch && isNextUpcoming && !sentKeys.has(eveningKey)) {
      const isMatchDay = dayKey === londonDateKey(m.date);
      const squad: DailySquad =
        monthly?.seeded && !monthly.signup ? "month" : monthly || noMonthYet ? "no-month" : "weekly";
      // `announceSquadFullIfJustFilled` (squad-announce.ts) posts the
      // "Squad complete" line-up on its own `<matchId>:squad-locked` claim.
      // Read only when a weekly squad is full: it is the only case the rule
      // looks at it.
      let squadLockedToday = false;
      if (squad === "weekly" && need === 0) {
        const squadLocked = await db.sentNotification.findFirst({
          where: { key: `${matchId}:squad-locked` },
          select: { createdAt: true },
        });
        squadLockedToday = squadLocked != null && londonDateKey(squadLocked.createdAt) === dayKey;
      }
      daily = decideDailyUpdate({
        audience: organisers ? "organisers" : "group",
        squad,
        isMatchDay,
        teamsOut: m.teamAssignments.length > 0,
        weeklyRhythmDay: weeklyRhythmQuietDay,
        beforeDeadline,
        open: need,
        bench: bench.length,
        squadLockedToday,
        openSquad,
      });
    }

    // THE ORGANISERS ANNOUNCE (2026-10-14, see `toOrganisers`): the same
    // rule as the post below, but the squad goes to the admin channel and
    // nothing goes to the players' group. The rule already says nothing on
    // match day with the teams out (no team sheet is ever posted in the
    // players' group in this mode, and the team review in the admin group
    // is its own feature), for a monthly club (its squad is the month's
    // list), the day the squad-complete post went to them, and once the
    // bench is covered. Any other post is the admins' squad, with the
    // unpaid count where the group post would have carried the tail.
    if (organisers && daily?.post) {
      const isMatchDay = dayKey === londonDateKey(m.date);
      const skipUnpaidChase =
        isMatchDay || dayKey === londonDateKey(new Date(m.date.getTime() - 24 * 60 * 60 * 1000));
      const unpaidTail = skipUnpaidChase ? null : await buildUnpaidTail(activity.id, lang);
      await toOrganisers(eveningKey, "evening", { unpaid: unpaidTail?.unpaid ?? null });
    }

    // MONTHLY SQUAD: a running month's post is the month's list. It is
    // built in block 2-monthly, which holds the list, its hash and the
    // limits on posting it; this only hands it the key and the bench ask.
    if (!organisers && daily?.post === "month-list") monthlyDaily = { key: eveningKey, benchAsk: daily.benchAsk };

    if (!organisers && daily?.post && daily.post !== "month-list") {
      const post = daily.post;
      // Stop the unpaid-chase tail once we're in the final day before
      // kickoff. Whoever has paid has paid; ~5 reminders (Wed → Sun for
      // a Tue match) is enough. From the day-before-match onward, drop
      // the tail entirely so the focus shifts to "tonight's match".
      const matchDayKey = londonDateKey(m.date);
      const dayBeforeMatchKey = londonDateKey(
        new Date(m.date.getTime() - 24 * 60 * 60 * 1000),
      );
      const skipUnpaidChase =
        dayKey === matchDayKey || dayKey === dayBeforeMatchKey;
      const unpaidTail = skipUnpaidChase ? null : await buildUnpaidTail(activity.id, lang);

      // Roster block listed under every branch — daily reminder so each
      // player sees their own name without scrolling up. Bench gets its
      // own numbered list when populated.
      const rosterBlock = buildSquadRosterBlock({
        confirmed: confirmed.map((a) => a.user),
        bench: bench.map((a) => a.user),
        maxPlayers,
        openSquad,
        lang,
      });

      const isMatchDay = dayKey === matchDayKey;
      const teamsReady = m.teamAssignments.length > 0;

      // Rolling squad (R2, 2026-09-30): branches 2a and 2b add one line
      // with the drop-out deadline while it is still ahead. Null for a
      // club without the setting, so Sutton's bytes are unchanged.
      const rollingDropOutDeadline = features.rollingSquad ? dropOutDeadlineFor(m, activity.org) : null;
      // A rolling club's FIRST game (2026-10-13): "you're in unless you
      // say OUT" is read by the whole group, so it is only said when the
      // squad really was carried onto THIS match: the players the seeding
      // wrote CONFIRMED on it fill at least half its places
      // (`isSubstantialSquad`, the hello's rule, measured on the match the
      // post is about). Nobody carried, or one website In carried: the
      // line speaks only to those on the list, which is true either way.
      // Counted from the seeding's own events, not today's list: players
      // who said In since were never "in unless they say OUT". One count,
      // only while the line is due.
      let rollingDeadlineLine: string | null = null;
      if (rollingDropOutDeadline && now < rollingDropOutDeadline) {
        const carried =
          m.rollingSeededAt != null &&
          isSubstantialSquad(
            await db.attendanceEvent.count({ where: { matchId, cause: "rolling-squad", toStatus: "CONFIRMED" } }),
            m.maxPlayers,
          );
        rollingDeadlineLine = buildRollingDeadlineLine({
          deadline: weekdayTimeLabel(lang, rollingDropOutDeadline),
          carried,
          lang,
        });
      }

      let text: string | null = null;
      let mentions: string[] | undefined;
      /** Set by a branch whose text carries the roster. */
      let showsRoster = false;

      if (post === "line-ups") {
        // 2-pre. Match day with teams generated → SHOW THE TEAM
        // LINEUPS instead of the squad roster. By 17:00 on match day
        // people already know the squad is locked; what they actually
        // want is "am I Red or Yellow tonight?". Bench is omitted on
        // purpose — they're not playing unless someone drops, and
        // naming them on the lineup post is unnecessary noise.
        const [redLabel, yellowLabel] = resolveTeamLabels(m, activity.org ?? null, sport, lang);
        text = buildMatchDayTeamsBlock({
          activityName: activity.name,
          venue: activity.venue,
          timeLabel: format(m.date, "HH:mm"),
          redLabel,
          yellowLabel,
          // A holder who is out is an open slot, never a name
          // (2026-09-29). See `teamSheetNames`.
          ...(() => {
            const sh = teamSheetNames(
              m.teamAssignments.map((t) => ({ userId: t.userId, team: t.team, name: t.user.name })),
              new Set(m.attendances.filter((a) => a.status === "CONFIRMED").map((a) => a.userId)),
              lang,
            );
            return {
              red: sh.red.map((name) => ({ name })),
              yellow: sh.yellow.map((name) => ({ name })),
            };
          })(),
          lang,
        });
      } else if (post === "match-day-locked") {
        // 2-pre-alt. Match day, full squad, but teams haven't been
        // generated yet (LLM @-mention or admin button hasn't fired).
        // Show the roster AND nudge somebody to trigger team
        // generation so the next 17:00-window tick can show the
        // lineup. Most ticks happen every 5 min so nudge is acted on
        // quickly.
        showsRoster = !(await rosterJustShown());
        text = buildMatchDayLockedPost({
          activityName: activity.name,
          venue: activity.venue,
          timeLabel: format(m.date, "HH:mm"),
          rosterBlock: showsRoster ? rosterBlock : null,
          lang,
        });
      } else if (post === "chase") {
        // ⚠️ THE ONE ROSTER THAT STILL GOES OUT WITH A SHEET ON THE
        // TABLE, and it is a deliberate exception to the 2026-09-15
        // rule ("no point listing all the 14 players after the teams
        // were announced"). Stated rather than left to be discovered.
        //
        // Reachable only OFF match day (branch 2-pre above takes every
        // match-day tick that has a sheet) and only while the squad is
        // SHORT. The roster is not the announcement there; it is the
        // shape of the ask — "here is who we have, here is the gap" —
        // and the recruiting chase is the only thing this branch is
        // for. Replacing it with a line-up would show seven against six
        // and say nothing about the slot that needs filling.
        //
        // 2a. Short squad: chase + unpaid tail. The chase (composed or
        // the fixed copy) carries its own squad list, so no second
        // roster block is appended here. Since 2026-10-20 the composed
        // list is rendered from the rows like the reply path's (§10 step
        // 4); the model writes only the opening line.
        const chase = await chaseText("daily-in-list", eveningKey, () => {
          // Static fallback mirrors the LLM template — count + roster
          // INCLUDING the bench (bench shows in every squad display,
          // all orgs — Kemal 2026-06-12). buildSquadRosterBlock already
          // renders the "*Bench (N):*" sub-list when populated.
          return buildDailyInListFallback({
            activityName: activity.name,
            need,
            rosterBlock: buildSquadRosterBlock({
              confirmed: confirmed.map((a) => a.user),
              bench: bench.map((a) => a.user),
              maxPlayers,
              openSquad,
              lang,
            }),
            lang,
          });
        });
        showsRoster = chase.rosterShown != null;
        // Rolling squad (R2): the drop-out deadline, while it is ahead.
        const body = rollingDeadlineLine ? `${chase.text}\n\n${rollingDeadlineLine}` : chase.text;
        text = unpaidTail ? `${body}\n\n${unpaidTail.text}` : body;
        mentions = unpaidTail?.mentions;
      } else if (post === "squad-full") {
        // 2b. SQUAD FULL, BENCH THIN: list it anyway, and keep the INs
        // flowing onto the bench.
        //
        // This branch used to post the unpaid tail ALONE when the org
        // tracked payments, and NOTHING at all otherwise: "anyone who
        // needs to know who's playing can scroll up". Sutton FC does
        // not track payments, so a squad that filled on a Wednesday
        // heard nothing from the bot until match day. Kemal, 2026-09-17:
        // "it is better to still list the squad even though it is full,
        // listing the benchers and asking for more bench people if
        // there are less than 3 players on the bench".
        //
        // ⚠️ THIS REVERSED A 2026-05-03 DECISION, deliberately. A daily
        // "🗓 full squad, ready to go ⚽" plus roster used to fire here
        // and Kemal called it spam, so it was deleted and the branch
        // went quiet. What he asked for on 2026-09-17 is not that post
        // back: that one only restated a fact the group already had,
        // while this one lists the bench and asks for cover, which is
        // the thing he had been typing into the group by hand. If it
        // ever reads as noise again, the fix is the same as last time:
        // delete the branch, do not water down the ask.
        //
        // ⚠️ AND IT WAS PARTLY REVERSED AGAIN, 2026-11-04, exactly that
        // way. Until then a full squad with 3 or more on the bench still
        // got this post every day, the roster and the bench with no ask
        // (the ask stopped at `BENCH_THIN_BELOW`). Kemal: once the squad
        // is full and the bench has 3 or more, the daily post STOPS, it is
        // too much noise. The bench ask is kept as it was. So the post
        // now only goes out while it is asking for something: places
        // (2a) or benchers (here). For a covered bench `decideDailyUpdate`
        // answers no post at all: the players' group gets NOTHING that
        // evening, not even the unpaid tail on its own (main session
        // review of #535, on "too much noise": payment chasing already
        // happens by DM). The post comes back on its own the day a drop
        // opens a place or the bench falls under 3. One rule for
        // every club: the organisers' copy and a monthly club's list
        // stop the same way (daily-update-rules.ts).
        //
        // This is the SCHEDULED post and nothing else. It is not the
        // per-IN roster spam PR #63 removed (the roster is demand-driven
        // on the reply path) and it is not #78's "a drop opened a slot"
        // message. It fires at most once a day, on the shared
        // `eveningKey`, like every other branch here.
        //
        // WHY THE `squad-locked` CHECK (in the rule): `announceSquadFullIfJustFilled`
        // (squad-announce.ts) posts the "Squad complete" line-up the
        // moment the last IN lands, from the attendance write path, on
        // its own `<matchId>:squad-locked` claim and its own BotJob.
        // `eveningKey` cannot see that, so a squad that filled at 16:50
        // would read the same roster and the same bench invite twice
        // inside the hour. Almost always it fired days ago and this post
        // is the daily reminder the owner asked for; when it fired
        // TODAY, the rule answers "unpaid-only": the squad half is
        // skipped and only the unpaid tail (if any) goes out. The claim
        // is cleared on a confirmed drop, so a squad that empties and
        // refills re-announces and this stays in step.
        showsRoster = !(await rosterJustShown());
        const squadPost = buildSquadFullEveningPost({
          activityName: activity.name,
          confirmedCount: confirmed.length,
          maxPlayers,
          rosterBlock: showsRoster ? rosterBlock : null,
          benchCount: bench.length,
          // The approved words, shared with the squad-complete post so
          // the promise cannot drift. Only with the bench feature on:
          // without it the bench-slot offer never fires, so "I tag the
          // bench here" would be false.
          benchInvite: features.bench
            ? buildSquadCompleteBenchInvite({ lang, organiser: features.benchPickMode === "organiser" })
            : null,
          lang,
        });
        const body = rollingDeadlineLine ? `${squadPost}\n\n${rollingDeadlineLine}` : squadPost;
        text = unpaidTail ? `${body}\n\n${unpaidTail.text}` : body;
        mentions = unpaidTail?.mentions;
      } else if (post === "unpaid-only" && unpaidTail) {
        // 2b-locked. Full, the "Squad complete" post went out today, and
        // the bench is still thin: no second roster. The unpaid tail
        // alone, when there is one; otherwise nothing. (A covered bench
        // never gets here: the rule answers no post at all.)
        text = unpaidTail.text;
        mentions = unpaidTail.mentions;
      }
      // No text (a stop with no unpaid tail): the key is left un-sent, so
      // a later tick in the same window still fires if things change (a
      // drop opens a place, the bench falls under 3). So does every case
      // the rule answered with nothing (after the deadline, for one).

      if (text) {
        out.push({
          kind: "group-message",
          key: eveningKey,
          matchId,
          text,
          mentions,
          ...(showsRoster ? { rosterShown: rosterMark } : {}),
        });
      }
    }
  }

  // ── 2-weekly. Weekly deadlines (2026-09-30, slice 3 of
  //    MDs/friday-group-features-plan-2026-09-30.md, section 3.2) ───────
  //    One group post for a club that has set it, in its own block with
  //    its own key and no `return`, so nothing below is skipped:
  //      D3 `<matchId>:list-published`    at the club's publish time,
  //         the final list. ONE MORNING MESSAGE (2026-11-09): on match
  //         day, after the 08:00 morning chase, it is held while the squad
  //         is the one the group last saw (`listPublishHeld`), and goes
  //         out once it changes.
  //    D1, the drop-out reminder 3 hours before the deadline, is gone
  //    (Kemal, 2026-11-05: "i think we can eliminate the drop out
  //    reminder, i don't think there is a need for that."). Nothing is
  //    posted ahead of the deadline, to the group or the organisers. Old
  //    `<matchId>:dropout-reminder` rows stay as history.
  //    D2, the organisers' summary once the deadline had passed, went the
  //    same way on 2026-11-05 (Kemal: "if drop out is removed, shouldn't
  //    we remove this also"). Nothing is sent to the organisers at or
  //    after the deadline either. Old `<matchId>:deadline-summary` rows
  //    stay as history.
  //    The list uses the next-upcoming gate, so next week's match never
  //    posts while this week's is still live. A club without the setting
  //    (Sutton FC) resolves it to null and gets nothing.
  //    MONTHLY SQUAD (2026-10-06): not for a match of a month (running or
  //    in sign-up). The list carries the weekly roster, and the squad of a
  //    month's game is the month's list (block 2-monthly, and on match
  //    morning), so a club that kept its weekly deadlines when it went
  //    monthly would get two differently shaped lists. The same reason
  //    "Squad complete" does not fire, and the 17:00 post is the month's
  //    list itself (2026-11-04). `monthly` is null
  //    for every match of a weekly club. Nor for a monthly club with no
  //    month yet (`noMonthYet`): its roster is not the month's squad.
  if (!monthly && !noMonthYet) {
    const isLive = m.status === "UPCOMING" || m.status === "TEAMS_GENERATED" || m.status === "TEAMS_PUBLISHED";
    const weekly = weeklyDeadlinesFor(m.date, activity.org);
    const listKey = weeklyListKey;
    const morningChaseSent = sentKeys.has(morningChaseKey(londonDateKey(now)));
    // Once the teams are out the team sheet is the announcement; a
    // fourteen-name list after it would be the roster the group was
    // told not to get again (2026-09-15).
    const listDue =
      weekly.listPublish !== null &&
      !sentKeys.has(listKey) &&
      m.teamAssignments.length === 0 &&
      listPublishDue(now, weekly.listPublish, m.date, features.quietHours);
    if (isLive && listDue && isNextUpcomingForPosting(siblingMatches, m)) {
      if (organisers) {
        // The organisers announce: the final list is theirs to post.
        await toOrganisers(listKey, "list-published");
        // No list poster on its own (Kemal, 2026-10-30: a poster "can only
        // be generated when they tag matchtime while asking to generate").
        // It is drawn when asked, tagged, in the admin group.
      } else if (
        // ONE MORNING MESSAGE (2026-11-09): a match-day list after the
        // morning chase, with the squad unchanged, says nothing new. The
        // key is not claimed: a change before kickoff sends it. The
        // marker is read only once a chase has gone.
        morningChaseSent &&
        listPublishHeld({ now, matchDate: m.date, morningChaseSent, squadUnchanged: await squadAsLastShown() })
      ) {
        // Held.
      } else {
        weeklyListPostedNow = true;
        out.push({
          kind: "group-message",
          key: listKey,
          matchId,
          text: buildListPublishedPost({
            activityName: activity.name,
            dateLabel: longDayTimeLabel(lang, m.date),
            venue: activity.venue,
            confirmed: confirmed.map((a) => a.user),
            bench: bench.map((a) => a.user),
            maxPlayers,
            openSquad,
            lang,
          }),
          // The final list is the whole post, so it always goes out in
          // full; it counts as a roster shown for whatever follows it.
          rosterShown: rosterMark,
        });
      }
    }
  }

  // ── 2-monthly. The month's list (2026-10-06, slice 5 of
  //    MDs/monthly-squad-plan-2026-10-05.md, section 5.4) ──────────────
  //    For a monthly club's match in a running month, once the regulars
  //    are on it: ONE message, the squad first by first name, then who
  //    can't play, the bench and pay as you go (reworded 2026-11-03).
  //    WHEN: the regulars are put on the next game from 08:00 London the
  //    morning after the last one (`seedDueMonthlySquads`), so its list
  //    first goes out that morning, at the club's day start. After that
  //    it is posted when the list differs from the one the group last
  //    saw (the squad changed), and on match morning only when the group
  //    has had no morning message about the game yet: not after the
  //    match-day morning chase, and not after a list that morning (ONE
  //    MORNING MESSAGE, 2026-11-09, `matchMorningMessageSent`; also held
  //    while the group has seen this same list in the last three hours).
  //    The chase (block 4c) reads the same rule, so a list that went out
  //    first keeps the chase quiet. `decideListPost` holds the limits: never
  //    within 30 minutes of the last list post, never 23:00 to 08:59
  //    London, never once the teams are out, only for the fixture's next
  //    match. "The one the group last saw" is the newest
  //    `<matchId>:month-list:` row: a post of ours, or a member's paste
  //    that showed the same list (`monthly-paste.ts` writes that row, so
  //    MatchTime does not echo a list straight back). The key carries a
  //    running number so a list that returns to an earlier state (a drop,
  //    then back in) is posted again. Nothing here runs for a weekly club.
  /** For the PAYG pool's group line (section 3): the list going out on
   *  this poll already says "N places open, say IN"; when MatchTime last
   *  posted a list for this match; and how many places are open now. */
  let listGoesOutWithOpenLine = false;
  let lastListPostAt: Date | null = null;
  let openPlaces = 0;
  /** For the match-day morning chase (block 4c): when the group was last
   *  shown this match's list, counting a list going out on this poll. */
  let monthListShownAt: Date | null = null;
  const monthlyListLive =
    (m.status === "UPCOMING" || m.status === "TEAMS_GENERATED" || m.status === "TEAMS_PUBLISHED") &&
    now.getTime() < m.date.getTime();
  if (monthly?.seeded && monthlyListLive) {
    const rows = m.attendances.map((a) => ({
      userId: a.userId,
      name: a.user.name ?? "",
      status: a.status as WeekStatus,
      position: a.position,
    }));
    // The match's own places, as `renderWeekList` reads them, so the order and
    // the hash are the reply path's (review of #623).
    const weekList = buildWeekList({ members: monthly.members, rows, maxPlayers: m.maxPlayers, openSquad });
    // The same renderer as every other place the list is shown, so its
    // hash matches a reply's or a member's matching paste.
    const { text, hash, nextSizePerSide } = await weekListPostText({
      orgId: activity.orgId,
      matchId,
      seeded: true,
      now,
      list: weekList,
      matchDate: m.date,
      title: activity.name,
      paygPricePence: monthly.paygPricePence,
      organiserPicks: features.benchPickMode === "organiser",
      lang,
      openSquad,
      minimum,
    });
    const prefix = weekListKeyPrefix(matchId);
    const shown = await db.sentNotification.findMany({
      where: { matchId, key: { startsWith: prefix } },
      select: { key: true, kind: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    const lastShownHash = shown[0] ? shown[0].key.slice(prefix.length).split(":")[0] : null;
    const lastPostAt = shown.find((r) => r.kind === "group-message")?.createdAt ?? null;
    // The rule the weekly roster got in PR #204, on the list's own rows:
    // the same list is not shown twice inside three hours, so a "who's
    // in?" answered at 08:30 is not followed by the same list at 09:00.
    const sameListShownRecently = lastShownHash === hash && shownInQuietWindow(shown[0]?.createdAt, now);
    let posted = false;
    if (monthlyDaily) {
      // THE DAILY 17:00 POST (2026-11-04, block 2 and daily-update-rules.ts):
      // the month's list, in place of this poll's list post, so the group
      // never gets two lists at once. It keeps the list's own 30-minute
      // floor: a list posted at 16:50 holds it (the key stays unsent) until
      // 17:20. When the group saw this same list in the last three hours,
      // the names are not listed again: the title and the places line only,
      // as the weekly post drops its roster then. Then the bench ask, when
      // the squad is full and the bench is thin (only with the bench
      // feature on: without it no bench is ever tagged, so the promise
      // would be false). Fixed text, never the composer.
      const floorHeld = lastPostAt != null && now.getTime() - lastPostAt.getTime() < LIST_REPOST_FLOOR_MS;
      if (!floorHeld) {
        const organiserPicks = features.benchPickMode === "organiser";
        const listPost = sameListShownRecently
          ? buildWeekListPost({
              list: weekList,
              matchDate: m.date,
              title: activity.name,
              paygPricePence: monthly.paygPricePence,
              organiserPicks,
              compact: true,
              nextSizePerSide,
              ...(openSquad ? { openSquad, short: need } : {}),
              lang,
            })
          : text;
        out.push({
          kind: "group-message",
          key: monthlyDaily.key,
          matchId,
          text: buildMonthlyDailyPost({
            listPost,
            benchInvite:
              monthlyDaily.benchAsk && features.bench ? buildSquadCompleteBenchInvite({ lang, organiser: organiserPicks }) : null,
          }),
          // The full list is the list the group last saw from here on.
          ...(sameListShownRecently ? {} : { weekListShown: { hash } }),
        });
        posted = true;
      }
    } else {
      const due = decideListPost({
        now,
        matchDate: m.date,
        hash,
        lastShownHash,
        lastPostAt,
        live: true,
        nextUpcoming: isNextUpcomingForPosting(siblingMatches, m),
        teamsOut: m.teamAssignments.length > 0,
        sameListShownRecently,
        // On "organisers" the chase's key is the admin group's notice, not
        // a post in the players' group.
        morningChaseSent: !organisers && sentKeys.has(morningChaseKey(londonDateKey(now))),
        quiet: features.quietHours,
      });
      if (due) {
        out.push({ kind: "group-message", key: `${prefix}${hash}:${shown.length}`, matchId, text });
        posted = true;
      }
    }
    openPlaces = weekList.open;
    listGoesOutWithOpenLine = weekList.open > 0 && posted;
    lastListPostAt = lastPostAt;
    monthListShownAt = posted ? now : lastPostAt;
  }

  // ── 2-ter. Going up a size (2026-11-03, the Vets play 6, 7 or 8 a side) ──
  //   A game with a maximum above its places (`Activity.maxPlayers`): when
  //   the squad is full and two are waiting on the bench (one more each
  //   side), MatchTime suggests the next size up in the players' group and
  //   names the organisers. Only an organiser's yes, as a reply to this
  //   post, switches it (admin-ops-engine-batch.ts, `switch_format`).
  //   Once per match per size per episode (`planFormatUp`): when the bench
  //   drops below two after a suggestion a re-arm marker starts the next
  //   episode, so it is suggested again only after the bench has emptied
  //   and filled again, never as people come and go around two. A switch
  //   marks the sizes it passed through as settled (format-resize.ts), for
  //   good, so an organiser who went down is never asked to undo it. Held for a
  //   monthly club until its regulars are on the match, and for a club
  //   whose organisers announce the list (the list is theirs to tell).
  {
    const range = playerRange({
      minPlayers: activity.minPlayers ?? null,
      maxPlayers: activity.maxPlayers ?? null,
      playersPerTeam: sport.playersPerTeam,
    });
    const live =
      m.status === "UPCOMING" && now.getTime() < m.date.getTime() && !noMonthYet && (!monthly || monthly.seeded === true);
    if (live && !openSquad && formatUpOffered({ range, organisers })) {
      const choseBench = bench.length >= 2 ? await loadChoseBench(db, matchId) : new Set<string>();
      const movable = bench.filter((a) => !choseBench.has(a.userId)).length;
      const decision = decideBenchSuggestion({
        live,
        teamsOut: m.teamAssignments.length > 0,
        places: maxPlayers,
        confirmed: confirmed.length,
        bench: movable,
        range,
      });
      const plan = planFormatUp({ matchId, keys: sentKeys, decision });
      if (plan.kind === "rearm") {
        // A marker, never a delete: what an organiser settled, and the
        // suggestion a reply is resolved by, are kept (review of #517).
        await db.sentNotification.upsert({ where: { key: plan.key }, create: { key: plan.key, kind: "format-up-rearm", matchId }, update: {} });
        sentKeys.add(plan.key);
      } else if (plan.kind === "suggest") {
        const admins = await db.membership.findMany({
          where: { orgId: activity.orgId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
          select: { user: { select: { name: true } } },
          orderBy: [{ role: "asc" }, { id: "asc" }],
        });
        const names = joinAdminNames(admins.map((a) => a.user?.name ?? null), lang);
        if (names) {
          out.push({
            kind: "group-message",
            key: plan.key,
            matchId,
            text: flexFormatCopy(lang).suggestUp({
              total: confirmed.length + movable,
              bench: movable,
              day: weekdayLabel(lang, m.date),
              perSide: plan.toPlaces / 2,
              admins: names,
            }),
          });
        }
      }
    }
  }

  // ── 2-bis. Recruit chase-up DMs (2026-08-31) ────────────────────────
  //   `inviteRecentPlayers` DMs recent players when the squad is short.
  //   Plenty never reply at all. The owner asked for exactly ONE nudge to
  //   those who stayed completely silent, ~3h after their OWN invite, and
  //   never a second one. All the timing/state judgement lives in the pure
  //   `shouldChaseRecruit` (src/lib/recruit-chase.ts); this block only
  //   loads the rows and derives its booleans.
  //
  //   WHAT COUNTS AS A RESPONSE (deliberately generous — the bias is HARD
  //   toward staying silent, because chasing someone who already said no
  //   is the exact failure the owner asked us to avoid):
  //     1. an Attendance row for this match in ANY status (CONFIRMED /
  //        BENCH / DROPPED). This is the workhorse: it covers an IN or OUT
  //        said in the group, said by DM (PR #18), tapped as a 👍 on the
  //        invite, registered in the app, or entered by an admin.
  //     2. a TentativeAvailability row for this match — they said maybe.
  //     3. an AnalyzedMessage they authored in this org SINCE their invite
  //        that the analyzer read as attendance-ish (in / out / conditional
  //        / replacement request). Catches the case where the analyzer
  //        understood them but wrote no Attendance row.
  //     4. any outbound DM BotJob to their number created strictly AFTER
  //        their invite. There is no inbound-DM log table and no migration
  //        was on the table, so this outbound reply is the durable
  //        fingerprint of an inbound DM: every handler in
  //        /api/whatsapp/dm-reply answers with a BotJob DM (self-attendance
  //        ack, "you weren't down anyway", Q&A answer, subscription ack,
  //        clarification). It closes the gaps the first three leave — an
  //        OUT from someone who was never registered writes no Attendance
  //        row, and a question or a 👍 the model called `unclear` writes
  //        nothing at all. It fails safe in the other direction too: if we
  //        have DM'd them since for ANY reason, another DM is nagging.
  //        The invite's own BotJob is created just BEFORE its
  //        SentNotification row, so a strict `>` never counts it.
  //
  //   The chase itself is emitted as an instruction (not a BotJob), so it
  //   can never trip signal 4 for a later match.
  {
    const matchLive = isMatchChaseable({
      status: m.status,
      attendanceDeadline: m.attendanceDeadline,
      now,
    });
    const squadShort = need > 0;
    // Cheap pre-filter: the three cheap booleans and the clock gate all
    // have to hold before we spend a query. This block therefore costs
    // nothing on the overwhelmingly common tick.
    if (matchLive && squadShort && isSociableChaseHour(now, features.quietHours)) {
      const invites = await db.sentNotification.findMany({
        where: { matchId, kind: "recruit-dm", targetUser: { not: null } },
        select: { targetUser: true, createdAt: true },
        orderBy: { createdAt: "asc" },
        take: 100,
      });
      // Only the ones whose 3h is up and whose chase hasn't been claimed.
      const ripe = invites.filter(
        (i) =>
          i.targetUser !== null &&
          !sentKeys.has(recruitChaseKey(matchId, i.targetUser)) &&
          now.getTime() - i.createdAt.getTime() >= RECRUIT_CHASE_AFTER_MS,
      ) as { targetUser: string; createdAt: Date }[];

      if (ripe.length > 0) {
        const userIds = [...new Set(ripe.map((i) => i.targetUser))];
        const invitedAtByUser = new Map<string, Date>();
        for (const i of ripe) {
          // Earliest invite wins if a user somehow has two rows.
          const prev = invitedAtByUser.get(i.targetUser);
          if (!prev || i.createdAt < prev) invitedAtByUser.set(i.targetUser, i.createdAt);
        }
        const earliestInvite = new Date(
          Math.min(...[...invitedAtByUser.values()].map((d) => d.getTime())),
        );

        const [users, membershipRows, attendanceRows, tentativeRows, analyzed] =
          await Promise.all([
            db.user.findMany({
              where: { id: { in: userIds } },
              select: { id: true, name: true, phoneNumber: true },
            }),
            // This club's memberships of the invitees: a player who
            // opted out, left, was removed or is a guest here is not
            // chased, even if an earlier invite reached him (Selim,
            // 2026-12-15). Someone with NO row here is still chased: "DM
            // these people" invites outsiders on purpose
            // (recruitChaseSkippedIds, recruit-eligibility.ts).
            db.membership.findMany({
              where: { orgId: activity.orgId, userId: { in: userIds } },
              select: RECRUIT_MEMBERSHIP_SELECT,
            }),
            // Signal 1 — any attendance row at all for this match.
            db.attendance.findMany({
              where: { matchId, userId: { in: userIds } },
              select: { userId: true },
            }),
            // Signal 2 — they said maybe.
            db.tentativeAvailability.findMany({
              where: { matchId, userId: { in: userIds } },
              select: { userId: true },
            }),
            // Signal 3 — an attendance-ish group message since the invite.
            db.analyzedMessage.findMany({
              where: {
                orgId: activity.orgId,
                authorUserId: { in: userIds },
                createdAt: { gt: earliestInvite },
                intent: { in: [...ATTENDANCE_ISH_INTENTS] },
              },
              select: { authorUserId: true, createdAt: true },
            }),
          ]);

        const chaseSkipped = recruitChaseSkippedIds(membershipRows);
        const responded = new Set<string>([
          ...attendanceRows.map((r) => r.userId),
          ...tentativeRows.map((r) => r.userId),
        ]);
        for (const a of analyzed) {
          const invitedAt = a.authorUserId ? invitedAtByUser.get(a.authorUserId) : undefined;
          if (a.authorUserId && invitedAt && a.createdAt > invitedAt) {
            responded.add(a.authorUserId);
          }
        }

        // Signal 4 — we have DM'd them since their invite, which means the
        // DM path answered something they sent us (or we have already
        // messaged them enough).
        const phoneToUser = new Map<string, string>();
        for (const u of users) {
          if (u.phoneNumber) phoneToUser.set(u.phoneNumber.replace(/^\+/, ""), u.id);
        }
        if (phoneToUser.size > 0) {
          const outboundDms = await db.botJob.findMany({
            where: {
              orgId: activity.orgId,
              kind: "dm",
              phone: { in: [...phoneToUser.keys()] },
              createdAt: { gt: earliestInvite },
            },
            select: { phone: true, createdAt: true },
          });
          for (const j of outboundDms) {
            const uid = j.phone ? phoneToUser.get(j.phone) : undefined;
            if (!uid) continue;
            const invitedAt = invitedAtByUser.get(uid);
            if (invitedAt && j.createdAt > invitedAt) responded.add(uid);
          }
        }

        const when = dayCommaTimeLabel(lang, m.date);
        // Hard cap per tick. The Pi rate-limits DMs to 1/min anyway, and
        // after the duplicate-send incident a bounded batch is cheap
        // insurance; the remainder simply chases on the next poll.
        let emitted = 0;
        for (const u of users) {
          if (emitted >= 20) break;
          if (!u.phoneNumber) continue; // can't DM without a number
          const key = recruitChaseKey(matchId, u.id);
          const decision = shouldChaseRecruit({
            invitedAt: invitedAtByUser.get(u.id) ?? null,
            now,
            hasResponded: responded.has(u.id),
            squadShort,
            matchLive,
            subscribed: !chaseSkipped.has(u.id),
            alreadyChased: sentKeys.has(key),
            quiet: features.quietHours,
          });
          if (!decision) continue;
          out.push({
            kind: "dm",
            key,
            matchId,
            targetUser: u.id,
            phone: u.phoneNumber.replace(/^\+/, ""),
            text: buildRecruitChaseText({
              playerName: u.name,
              activityName: activity.name,
              matchWhen: when,
              need,
              lang,
              organiser: features.benchPickMode === "organiser",
            }),
          });
          emitted++;
        }
      }
    }
  }

  // ── 3. Bench slot offers — broadcast to the WHOLE bench ─────────────
  //   Redesign 2026-05-19 (Kemal): a drop opens ONE BenchSlotOffer
  //   that goes to EVERY current bencher at once. First to confirm
  //   (👍 on the group post / reply IN there / YES to the DM) wins it
  //   — see resolveBenchSlotClaim. NOBODY is ever eliminated, no
  //   per-person timers, nothing fires overnight. One group post +
  //   one DM per bencher for the offers not yet announced, both
  //   offer-keyed so they send exactly once.
  if (m.benchSlotOffers.length > 0) {
    // Daytime gate: never ping anyone about a slot overnight. A drop
    // at 00:24 just waits — the offer stays open (no waMessageId yet)
    // and posts when people are awake: outside the club's quiet hours (by
    // default 09:00 to 22:59 London; message-hours.ts). Off: at once.
    if (inMessageHours(now, features.quietHours)) {
      // Per-category opt-out: benchers with subBenchOfferDm=false asked not
      // to be offered slots. Exclude them from BOTH the group @-tag and the
      // personal DM below (default is subscribed, so only explicit opt-outs
      // are filtered). If everyone benched opted out, benchAtt is empty and
      // the offer just waits — the short-squad chase covers the group.
      const benchOptedOut = new Set(
        (
          await db.membership.findMany({
            where: { orgId: activity.orgId, subBenchOfferDm: false },
            select: { userId: true },
          })
        ).map((mem) => mem.userId),
      );
      const benchAtt = m.attendances.filter(
        (a) => a.status === "BENCH" && a.user.phoneNumber && !benchOptedOut.has(a.userId),
      );
      // MONTHLY SQUAD (slice 5, plan 5.3): bench first, THEN the PAYG
      // pool. With nobody waiting, a monthly match's open places are
      // offered to its pay-as-you-go players. A weekly club skips this
      // block: for it the chase covers a drop with no bench, as before.
      // A FIRST-COME CLUB NEVER RACES ITS BENCH (2026-11-17, review of #622):
      // its bench fills a place by itself (`bench-fill.ts`), and a player on
      // the bench by choice is not "waiting" for one. With nobody waiting,
      // a monthly club's open places go to its pay-as-you-go players, in
      // the PAYG wording; the "first to claim" bench post below is the
      // organiser-pick fallback's alone.
      const firstCome = features.benchPickMode !== "organiser";
      const nobodyWaiting = !m.attendances.some((a) => a.status === "BENCH" && !(firstCome && a.benchByChoice));
      if (monthly?.seeded && nobodyWaiting && firstCome) {
        const paygPool = await loadPaygPool(
          {
            orgId: activity.orgId,
            members: monthly.members,
            rows: m.attendances.map((a) => ({
              userId: a.userId,
              name: a.user.name ?? "",
              status: a.status as WeekStatus,
              position: a.position,
            })),
          },
          now,
        );
        if (paygPool.length > 0) {
          // AT MOST ONE GROUP LINE PER MATCH PER POLL, covering every open
          // place ("2 places open"), and only for places the group has not
          // been told about: an offer opened AFTER the last list post and
          // the last pool line. Told by time, not by a per-offer key, so
          // offers the list announced never post later, and several offers
          // held back by the list's 30-minute floor post as one line.
          // Nothing when the list goes out on this poll with its own
          // "places open" line. The key carries the open count and a
          // running number, like the list's.
          const linePrefix = `${matchId}:payg-pool-line:`;
          const lines = await db.sentNotification.findMany({
            where: { matchId, key: { startsWith: linePrefix } },
            select: { createdAt: true },
            orderBy: { createdAt: "desc" },
          });
          const toldAt = Math.max(lastListPostAt?.getTime() ?? 0, lines[0]?.createdAt.getTime() ?? 0);
          const untold = m.benchSlotOffers.some((o) => o.createdAt.getTime() > toldAt);
          const open = Math.max(openPlaces, 1);
          if (untold && !listGoesOutWithOpenLine) {
            out.push({
              kind: "group-message",
              key: `${linePrefix}${open}:${lines.length}`,
              matchId,
              text: buildPaygPoolGroupPost({ open, matchDate: m.date, paygPricePence: monthly.paygPricePence, lang }),
            });
          }
          // One DM per pool player per MATCH, however many places open
          // (the group line and the list tell them the rest).
          for (const p of paygPool) {
            const dmKey = `${matchId}:payg-pool-dm:${p.userId}`;
            if (sentKeys.has(dmKey)) continue;
            out.push({
              kind: "dm",
              key: dmKey,
              matchId,
              phone: p.phoneNumber!.replace(/^\+/, ""),
              targetUser: p.userId,
              text: buildPaygPoolDm({
                name: p.name,
                activityName: activity.name,
                matchDate: m.date,
                paygPricePence: monthly.paygPricePence,
                lang,
              }),
            });
          }
        }
      }
      // ONE ANNOUNCEMENT FOR ALL THE PLACES NOT YET ANNOUNCED (2026-10-06).
      // Each open offer is one claimable place, but several can open
      // together (an organiser-pick club's fallback, a monthly club's
      // open places). They go out as ONE group post and ONE DM per
      // bencher, saying how many, keyed on the newest of them
      // (`bench-offer-batch.ts`). A single drop is one offer, so its
      // post, its DMs and their keys are exactly what they always were.
      // With no bench there is nobody to tell: the chase covers it.
      if (benchAtt.length > 0 && !firstCome) {
        const open = m.benchSlotOffers;
        const groupTold = (offerId: string) => sentKeys.has(`offer-${offerId}`);
        const dmTold = (userId: string) => (offerId: string) => sentKeys.has(`offer-${offerId}:dm:${userId}`);
        const anyoneUntold = (closed: OfferStamp[]) =>
          untoldOffers(open, closed, groupTold).length > 0 ||
          benchAtt.some((a) => untoldOffers(open, closed, dmTold(a.userId)).length > 0);
        // An announcement may have been keyed on an offer that has since
        // been taken, so before sending anything read the match's closed
        // offers too. Skipped on every poll where the open offers alone
        // show that everybody has been told.
        let closedOffers: OfferStamp[] = [];
        if (anyoneUntold(closedOffers)) {
          closedOffers = await db.benchSlotOffer.findMany({
            where: { matchId, resolvedAt: { not: null } },
            select: { id: true, createdAt: true },
          });
        }

        /** Which team a slot is on and who it replaces, when teams exist. */
        const teamOf = (o: (typeof open)[number]): { teamLabel: string; replacingName: string | null } | null => {
          if (!o.replacingUserId) return null;
          const repl = m.attendances.find((a) => a.userId === o.replacingUserId)?.user;
          const ta = m.teamAssignments.find((t) => t.userId === o.replacingUserId);
          if (!repl || !ta) return null;
          const labels = resolveTeamLabels(m, activity.org, sport, lang);
          return { teamLabel: ta.team === "RED" ? labels[0] : labels[1], replacingName: repl.name };
        };

        /** What one announcement of `untold` says and is keyed on. */
        const describe = (untold: typeof open) => {
          const lead = leadOffer(untold)!;
          const single = untold.length === 1;
          // A single slot names its team and replaced player inside the
          // sentence, as it always has. Several slots get one line each
          // under the headline, for the slots that have a team to name.
          const details = single
            ? []
            : untold.flatMap((o) => {
                const team = teamOf(o);
                return team ? [buildBenchOfferSlotDetail({ ...team, lang })] : [];
              });
          // "tonight" only when the match is today in London; the match day
          // otherwise (2026-10-03: a Saturday offer for a Tuesday match said
          // "tonight").
          const { group, plain } = buildBenchOfferContext({
            activityName: activity.name,
            team: single ? teamOf(lead) : null,
            matchDate: m.date,
            now,
            lang,
          });
          return {
            lead,
            count: untold.length,
            group,
            plain,
            groupDetails: details.map((d) => d.group),
            plainDetails: details.map((d) => d.plain),
          };
        };

        const mentions = benchAtt.map((a) => a.user.phoneNumber!.replace(/^\+/, ""));
        const tagList = mentions.map((p) => `@${p}`).join(" ");

        // One group post to the whole bench, offer-keyed (ack maps the
        // waMessageId onto the BenchSlotOffer so a 👍 reaction finds
        // it). kind:"bench-prompt" so the bot ACKs with waMessageId.
        // The post itself no longer ASKS for a 👍 while
        // BENCH_PROMPT_MENTION_REACTIONS is false (inbound reactions are
        // dead on the Pi); the mapping stays wired so an unprompted one
        // still lands the moment forwarding is repaired.
        const groupUntold = untoldOffers(open, closedOffers, groupTold);
        if (groupUntold.length > 0) {
          const d = describe(groupUntold);
          out.push({
            kind: "bench-prompt",
            key: `offer-${d.lead.id}`,
            matchId,
            // userId unused by the offer model but the union requires
            // it; pass the first bencher purely to satisfy the type.
            userId: benchAtt[0].userId,
            phone: mentions[0],
            text: buildBenchOfferGroupPost({ context: d.group, tagList, count: d.count, details: d.groupDetails, lang }),
          });
        }

        // Personal DM to each bencher (they often mute the group
        // thinking they're not playing). Per-(offer,user) key.
        for (const a of benchAtt) {
          const untold = untoldOffers(open, closedOffers, dmTold(a.userId));
          if (untold.length === 0) continue;
          const d = describe(untold);
          const first = a.user.name ? a.user.name.split(" ")[0] : "";
          out.push({
            kind: "dm",
            key: `offer-${d.lead.id}:dm:${a.userId}`,
            matchId,
            phone: a.user.phoneNumber!.replace(/^\+/, ""),
            targetUser: a.userId,
            // `d.plain` is already in `lang` (buildBenchOfferContext).
            text: buildBenchOfferDm({ firstName: first, context: d.plain, count: d.count, details: d.plainDetails, lang }),
          });
        }
      }
    }
  }

  // ── 4. Teams post ────────────────────────────────────────────────────
  //     The old match-day-morning teams post was removed on 2026-04-21.
  //     Teams are now generated + posted on demand when someone in the
  //     group asks ("@M Time generate teams"). The LLM classifies the
  //     request as `generate_teams_request` and the analyze route runs
  //     the balancer and posts the lineup. This removes the 8-11am time
  //     gate so admins can trigger whenever it's right for the day.

  // ── 4b. Day-before DM nudges to the org OWNER ────────────────────────
  //       Two triggers, both on the day before the match in London time:
  //         10:00 — switch-format nudge if squad is short
  //         18:00 — cancel nudge if numbers are below min-viable
  //       Both produce DMs (not group messages). Admin clicks the link
  //       and confirms on the portal. If admin misses both, the match
  //       still plays out with whatever numbers we have — these are
  //       nudges, not gates.
  {
    const hour = londonHour(now);
    // A MONTHLY CLUB WHOSE REGULARS ARE NOT ON THE MATCH YET (Vets sandbox,
    // 2026-11-03): no month (`noMonthYet`), a month in sign-up or held, or a
    // running month not yet seeded onto this game. Both nudges count the
    // squad on the match, and there that count is only whoever said IN, so
    // "Match in trouble: only 0 confirmed" went to the owner on the Sunday
    // of a club that plays from the month's list. Held until the regulars
    // are on it; from then the count is theirs and the nudge is true.
    const regularsNotOnYet = noMonthYet || monthRegularsNotOn;
    const isDayBefore = hoursUntilMatch >= 12 && hoursUntilMatch <= 36 && !regularsNotOnYet;

    // 10:00 — switch-to-smaller-format nudge
    //         One DM per admin so each has their own magic link. Idempotency
    //         is keyed per-admin (":userId" suffix) — first admin to act
    //         resolves the situation; other admins can ignore their DM.
    // Below the organiser's own minimum when one is set (`minPlayers`,
    // 2026-11-03: the Vets play one down), below the places otherwise.
    if (
      isDayBefore &&
      hour >= 10 &&
      hour < 11 &&
      m.status === "UPCOMING" &&
      // Against the game's OWN format when no minimum is set (review of
      // #517): a match switched up to 16 with 14 in is two full 7-a-side
      // teams, not short. The one definition of "short" (squad-short.ts).
      isShort &&
      // An open squad has no format to switch to (open-squad.ts); the
      // 18:00 "Match in trouble" below still warns under its minimum.
      !openSquad
    ) {
      const candidate = await findSmallerSameSportActivity(
        activity.orgId,
        activity.sportId,
        sport.playersPerTeam,
      );
      const channel = candidate ? await admin.getChannel() : null;
      if (candidate && channel) {
        // Through the admin channel (slice 2a). Each admin's DM is today's,
        // keyed `…:switch-nudge:<adminId>`, with their own signed-in link
        // (2026-09-30: it had no destination and landed on the dashboard).
        out.push(
          ...(await adminNoticeInstructions({
            channel,
            piCaps: admin.piCaps,
            sentKeys,
            now,
            matchId,
            key: (who) => `${matchId}:switch-nudge:${who}`,
            notice: {
              nextPath: `/admin/matches/${matchId}/switch-format`,
              text: (signInUrl, audience) =>
                minPlayersCopy(lang).lowNumbers({
                  confirmed: confirmed.length,
                  maxPlayers,
                  activityName: activity.name,
                  switchTo: candidate.sport.name,
                  switchPlayers: candidate.sport.playersPerTeam * 2,
                  signInUrl,
                  pageUrl: appUrl(`/admin/matches/${matchId}/switch-format`),
                  audience,
                }),
            },
          })),
        );
      }
    }

    // 18:00 — cancel nudge if even the smallest format can't fill.
    //         Again one DM per admin.
    if (
      isDayBefore &&
      hour >= 18 &&
      hour < 19 &&
      m.status === "UPCOMING"
    ) {
      // An open squad's only number is its own minimum: no other format.
      const minViable = openSquad
        ? minimum
        : await findMinimumToPlay(activity.orgId, activity.sportId, {
            minPlayers: activity.minPlayers ?? null,
            playersPerTeam: sport.playersPerTeam,
          });
      const channel = confirmed.length < minViable ? await admin.getChannel() : null;
      if (channel) {
        // Same door, same keys (`…:cancel-nudge:<adminId>`), and "Tap to
        // open the cancel page" opens it.
        out.push(
          ...(await adminNoticeInstructions({
            channel,
            piCaps: admin.piCaps,
            sentKeys,
            now,
            matchId,
            key: (who) => `${matchId}:cancel-nudge:${who}`,
            notice: {
              nextPath: `/admin/matches/${matchId}/cancel`,
              text: (signInUrl, audience) =>
                minPlayersCopy(lang).matchInTrouble({
                  confirmed: confirmed.length,
                  minimum: minViable,
                  activityName: activity.name,
                  signInUrl,
                  pageUrl: appUrl(`/admin/matches/${matchId}/cancel`),
                  audience,
                }),
            },
          })),
        );
      }
    }
  }

  // ── 4c. Replacement chase cadence ─────────────────────────────────────
  //       When the squad is short and kickoff is approaching, post a
  //       fresh chase message at two more points so the "step in?"
  //       ask doesn't go stale. Each chase has its own idempotency key.
  //       Chases run on UPCOMING matches only; once the squad is full
  //       again they naturally stop firing.
  //       TWO QUESTIONS (2026-11-04). The players' group is asked while a
  //       place is open (`placesOpen`, unchanged). The organisers' notice
  //       says "the squad is still short", so it goes only while the squad
  //       IS short (`isShort`, squad-short.ts): FNF at 12 of 18 with a
  //       minimum of 12 is on and hears nothing. Its key is not claimed,
  //       so a drop below the minimum later in the window still sends it.
  {
    const placesOpen = confirmed.length < maxPlayers;
    const need = maxPlayers - confirmed.length;
    const inLive = m.status === "UPCOMING" || m.status === "TEAMS_GENERATED" || m.status === "TEAMS_PUBLISHED";

    // Chase A: morning of match day, 8-9am London. ONE MORNING MESSAGE
    // (2026-11-09, `matchMorningMessageSent`): the players' group gets one
    // message about the game on match morning. When the list was already
    // shown that morning (or goes out on this poll), it says how many
    // places are open, so "Still N short" is not posted after it: the
    // month's list, or a weekly club's final list while the squad is
    // unchanged since. The other way round, the month's morning list and
    // a weekly club's match-day final list stay quiet once this chase has
    // gone, unless the list changed.
    {
      const dayKey = londonDateKey(now);
      const matchDayKey = londonDateKey(m.date);
      const isMatchDay = dayKey === matchDayKey;
      const hour = londonHour(now);
      const inMorningWindow = hour >= 8 && hour < 9;
      const key = morningChaseKey(dayKey);
      if (
        !sentKeys.has(key) &&
        placesOpen &&
        inLive &&
        isMatchDay &&
        inMorningWindow &&
        // Sign-up, held, or not seeded: the regulars are not on the match.
        !monthRegularsNotOn &&
        // 2026-10-06: the group was told "On it, DM'd N recent players"
        // for this same need in the last three hours, so a second ask
        // for the same place says nothing new. The key is NOT claimed:
        // every later poll in this window asks again, and the chase goes
        // out if the need has changed by then (a different need is a
        // different marker).
        !recruitAckRecently(await loadQuietRows(), { matchId, need, now })
      ) {
        // The organisers announce: the short squad goes to them. (An admin
        // GROUP's hours start at 09:00, so there it waits for the 3h chase.)
        if (organisers) {
          if (isShort) await toOrganisers(key, "chase", { partnerOffer: await partnerOffer(), poolBand: await poolBand() });
        } else if (noMonthYet) {
          // A monthly club with no month yet: "N more needed" would ask
          // the paid-up regulars to say IN.
        } else if (
          matchMorningMessageSent({
            now,
            matchDate: m.date,
            lastListShownAt: monthly ? monthListShownAt : await weeklyListShownAt(),
            quiet: features.quietHours,
          })
        ) {
          // The list (the month's, or a weekly club's final list with the
          // squad unchanged) was the morning message. The key is not
          // claimed; a later poll in the window reads the same rule.
        } else {
          const chase = await chaseText(
            "match-day-morning",
            key,
            // No "Morning all": the slot is 8-9am but the post can land
            // late (see buildMatchDayChaseFallback's docblock).
            () => buildMatchDayChaseFallback({ need, activityName: activity.name, lang }),
          );
          out.push({ kind: "group-message", key, matchId, ...chase });
        }
      }
    }

    // Chase B: 3-4h before kickoff.
    {
      const key = `${matchId}:chase-pre-kickoff`;
      if (
        !sentKeys.has(key) &&
        placesOpen &&
        inLive &&
        !monthRegularsNotOn &&
        hoursUntilMatch <= 4 &&
        hoursUntilMatch >= 3
      ) {
        if (organisers) {
          if (isShort) await toOrganisers(key, "chase", { partnerOffer: await partnerOffer(), poolBand: await poolBand() });
        } else if (noMonthYet) {
          // As the morning chase above.
        } else {
          const chase = await chaseText("chase-pre-kickoff", key, () =>
            buildChasePreKickoffFallback({
              need,
              activityName: activity.name,
              timeLabel: format(m.date, "HH:mm"),
              lang,
            }),
          );
          out.push({ kind: "group-message", key, matchId, ...chase });
        }
      }
    }
  }

  // ── 5. 2h before kickoff: squad-short last-chance plea ONLY ──────────
  //       When squad is FULL we used to post a "see you there" — removed
  //       on 2026-04-21 because it duplicated info everyone already knew
  //       and added noise. Now this block ONLY fires when we're still
  //       short 2h before kickoff, as a last call.
  {
    const key = `${matchId}:pre-kickoff`;
    const need = maxPlayers - confirmed.length;
    if (
      !sentKeys.has(key) &&
      need > 0 &&
      !monthRegularsNotOn &&
      hoursUntilMatch <= 2 &&
      hoursUntilMatch > 0.5 &&
      (m.status === "TEAMS_PUBLISHED" || m.status === "TEAMS_GENERATED" || m.status === "UPCOMING")
    ) {
      // The organisers' notice only while the squad is short (see 4c).
      if (organisers) {
        if (isShort) await toOrganisers(key, "chase", { partnerOffer: await partnerOffer(), poolBand: await poolBand() });
      } else if (noMonthYet) {
        // As the chases above.
      } else {
        const chase = await chaseText("pre-kickoff-short", key, () =>
          buildPreKickoffShortFallback({
            timeLabel: format(m.date, "HH:mm"),
            venue: activity.venue,
            confirmed: confirmed.length,
            maxPlayers,
            need,
            lang,
          }),
        );
        out.push({ kind: "group-message", key, matchId, ...chase });
      }
    }
  }

  // ── 5a. Football gear reminder ────────────────────────────────────────
  //       Football-only. 2h before kickoff, post a one-off reminder to
  //       bring goalie gloves + a ball so nobody shows up empty-handed.
  //       Detection: we match on the sport name starting with "football"
  //       so this covers 5-a-side, 7-a-side, 11-a-side etc. — but not
  //       Basketball / other sports.
  //       A CLUB SETTING (Kemal, 2026-10-15, `OrgFeatures.gearReminder`):
  //       off for a new club, on for every club that existed before it,
  //       whoever announces the list. Off: not sent anywhere.
  //       A HELD month (review of 097ae71a, 4 Dec 2026): not sent, as the
  //       chases. The organisers were told nothing is posted for its games.
  //       A month in sign-up still gets it: its game is on, and the reminder
  //       counts nobody.
  //       GUESTS (Kemal, 8 Dec 2026): a guest is not in the group, so each
  //       live confirmed guest who has not opted out of match DMs gets the
  //       same words by DM, in his language, on his own claim
  //       `<matchId>:football-gear-reminder:<userId>` (guest-matchday.ts),
  //       whether or not the group's post has gone yet.
  {
    const key = `${matchId}:football-gear-reminder`;
    const isFootball = sport.name.trim().toLowerCase().startsWith("football");
    const gearDue =
      features.gearReminder !== false &&
      !heldMonth &&
      isFootball &&
      hoursUntilMatch <= 2 &&
      hoursUntilMatch >= 1.5 &&
      (m.status === "UPCOMING" || m.status === "TEAMS_GENERATED" || m.status === "TEAMS_PUBLISHED");
    const gearText = (l: Lang | string | null) => buildGearReminder({ timeLabel: format(m.date, "HH:mm"), venue: activity.venue, lang: l });
    if (gearDue && !sentKeys.has(key)) {
      out.push({ kind: "group-message", key, matchId, text: gearText(lang) });
    }
    if (gearDue) {
      out.push(...(await guestGearReminderDms(m, { now, sentKeys, quiet: features.quietHours, text: gearText })));
    }
  }

  // ── 5c. The guests' match-day DM (Kemal, 8 Dec 2026) ─────────────────
  //       A guest (a live guest membership for this match: partner, pool,
  //       friend link or an organiser's guest) is not in the club's group,
  //       so he never sees the match-day posts or the team sheet. Each
  //       CONFIRMED guest gets ONE DM, `<matchId>:guest-matchday:<userId>`,
  //       at 17:00 London on match day (the evening before for a kickoff
  //       before 18:00), outside quiet hours, until kickoff. Not the bench,
  //       not a dropped guest, not a member. All of it in guest-matchday.ts;
  //       the window is checked before any read, so most polls cost nothing.
  //       The team sheet goes to him only once the players' group has been
  //       shown it (guest-matchday-rules.ts `groupShownTeams`).
  out.push(...(await guestMatchdayDms(m, { now, sentKeys, quiet: features.quietHours, organisersAnnounce: organisers })));

  // ── 5b. Ask for the score 1h after the match ends ────────────────────
  //       Fires whether status is already COMPLETED (auto-completed by
  //       cron) or still TEAMS_PUBLISHED. We rely on Match.maxPlayers and
  //       activity.matchDurationMins to compute the "ended" timestamp.
  {
    const key = `${matchId}:ask-score`;
    const endedAt = new Date(m.date.getTime() + activity.matchDurationMins * 60 * 1000);
    const askAt = new Date(endedAt.getTime() + 60 * 60 * 1000); // +1h
    const alreadyScored = m.redScore !== null && m.yellowScore !== null;
    if (
      !sentKeys.has(key) &&
      !alreadyScored &&
      now >= askAt &&
      now.getTime() < askAt.getTime() + 24 * 60 * 60 * 1000 // only within 24h window
    ) {
      // A club with a linked admin group asks THERE (2026-10-16, Kemal):
      // the organisers report the score in HQ (`admin-group-score.ts`).
      // Same key, so it is asked once, wherever it goes. Every other club,
      // and an admin group MatchTime cannot post in, keeps the players'
      // group post. A score said in the players' group is read either way.
      const hq = adminGroupPost({
        channel: await admin.getChannel(),
        piCaps: admin.piCaps,
        now,
        key,
        matchId,
        text: buildAskScoreHqPost({ activityName: activity.name, lang, momLabel: momByOrganisers ? sport.mvpLabel : null }),
      });
      if (hq.to === "admin-group") {
        if (hq.instruction) out.push(hq.instruction);
      } else {
        out.push({
          kind: "group-message",
          key,
          matchId,
          text: buildAskScorePost({ activityName: activity.name, lang }),
        });
      }
    }
  }

  // ── 6a. Payment poll — fires as soon as the match ENDS (kickoff +
  //        duration), regardless of whether the score is recorded yet.
  //        Players pay right after the final whistle on the pitch, so
  //        the poll needs to be waiting in the group by the time they
  //        check their phones — not hours later when the score trickles
  //        in. Gated by postMatchEndFlow so first-match-after-launch
  //        can opt out while things stabilise.
  //        MONTHLY SQUAD (slice 5, plan 5.6): not for a match of a
  //        running month. The poll asks everybody who played to pay, and
  //        the regulars have paid for the month.
  if (m.postMatchEndFlow !== false && !monthly) {
    const endedAt = new Date(m.date.getTime() + activity.matchDurationMins * 60 * 1000);
    const key = `${matchId}:payment-poll`;
    if (
      !sentKeys.has(key) &&
      now >= endedAt &&
      // Explicit deadline. This block had no upper bound of its own and
      // relied on the scheduler's lookback dropping the match; see
      // POST_MATCH_END_FLOW_MAX_AGE_DAYS.
      hoursSinceMatch <= POST_MATCH_END_FLOW_MAX_AGE_DAYS * 24 &&
      (m.status === "UPCOMING" ||
        m.status === "TEAMS_GENERATED" ||
        m.status === "TEAMS_PUBLISHED" ||
        m.status === "COMPLETED")
    ) {
      const [redLabel, yellowLabel] = resolveTeamLabels(m, activity.org, sport, lang);
      out.push({
        kind: "group-poll",
        key,
        matchId,
        question: buildPaymentPollQuestion(activity.name, lang),
        options: [redLabel, yellowLabel],
      });
    }
  }

  // ── 6a-unpaid. The unpaid reminder on its own, for a weekly-rhythm
  //    club (2026-10-01, decided by Kemal). D4 switched such a club's
  //    17:00 post off except on match day, and the unpaid tail only ever
  //    rode on that post (and never on match day or the day before), so
  //    the group lost its "please pay" nudge. This posts its own reminder
  //    (row UNP2: names the match by day, points at "the payment poll"
  //    rather than row 73's "last week's match" and "the poll above"),
  //    once, at 10:00 London two days after the COMPLETED
  //    match (`unpaidFollowUpDue`), counted by the same rule
  //    (`summariseUnpaid`), keyed `<matchId>:unpaid-group`. The organisers'
  //    named list (U1) is a separate notice, `unpaid-list.ts`.
  //    `hasWeeklyRhythm` is false for a club without both deadlines, so
  //    Sutton FC gets nothing new: its tail stays on the 17:00 post.
  //    MONTHLY SQUAD (2026-10-06): not for a match of a month. The words
  //    send people to "the payment poll", and a month's game has none
  //    (6a above). Its per-game players have their pay link and the daily
  //    pay chase, and the organisers their unpaid list (`unpaid-list.ts`).
  {
    const key = `${matchId}:unpaid-group`;
    if (
      !monthly &&
      m.status === "COMPLETED" &&
      m.postMatchEndFlow !== false &&
      activity.org?.paymentTrackingEnabled &&
      hasWeeklyRhythm(activity.org) &&
      !sentKeys.has(key) &&
      unpaidFollowUpDue(now, m.date)
    ) {
      const summary = summariseUnpaid({
        // A regular's row is paid for by the month (slice 5): never unpaid.
        confirmed: confirmed.filter((a) => !isMonthlyRow(a)).map((a) => ({ userId: a.userId, paidAt: a.paidAt, feeWaivedAt: a.feeWaivedAt })),
        payerId: activity.org.paymentHolderId ?? null,
        creditCount: (m.paymentCredits ?? []).reduce((s, c) => s + c.count, 0),
      });
      if (summary) {
        out.push({
          kind: "group-message",
          key,
          matchId,
          text: buildUnpaidGroupReminder({ unpaid: summary.unpaid, dayName: weekdayLabel(lang, m.date), lang }),
        });
      }
    }
  }

  // ── 6a-bis. Ask the money collector for the per-player fee ──────────
  //    When the org collects fees (Stripe) and no fee is set yet, DM the
  //    money collector (Organisation.paymentHolderId) once at match-end:
  //    "how much per player?". Their reply (handled in dm-reply →
  //    handleCollectorFeeReply) sets the fee + releases the pay links.
  //    Gated inline on paymentCollectionEnabled so non-paying orgs never
  //    see it; the post-compute filter also classifies `fee-ask` →
  //    paymentCollection for defence in depth.
  //    MONTHLY SQUAD (slice 5, plan 5.6): on a match of a running month
  //    only the per-game players owe a fee, so they are the headcount, and
  //    with none of them nobody is asked. When the club has a PAYG price
  //    the question is "£8 each for N players, yes?" (the existing confirm
  //    prompt) instead of "how much?". NOTHING IS STAGED HERE: the amount
  //    becomes `feePendingConfirm` only when the Pi acks this DM
  //    (`stagePaygFeeOnAsk`, from /api/whatsapp/ack), because a pending
  //    amount must mean "the collector has been shown this number", as it
  //    does in the weekly flow (`stage` in payment-flow.ts runs on the
  //    collector's own reply). `monthlyPayers` is null for a weekly club,
  //    which leaves the condition and the message exactly as they were.
  //    FREE PLACES (2026-10-16): a player on a free place owes nothing,
  //    so they are not in either count, and the question says how many
  //    were left out (`freeCount`). With no free place both numbers are
  //    exactly what they were.
  const monthlyPayers = monthly
    ? confirmed.filter((a) => !isMonthlyRow(a) && a.userId !== activity.org?.paymentHolderId && !isFeeWaived(a)).length
    : null;
  const freePlaces = confirmed.filter((a) => isFeeWaived(a) && !a.paidAt && !isMonthlyRow(a)).length;
  const paygFeeToConfirm = monthly && monthly.paygPricePence != null ? monthly.paygPricePence / 100 : null;
  if (
    m.postMatchEndFlow !== false &&
    activity.org?.paymentCollectionEnabled &&
    activity.org.paymentHolderId &&
    m.feePerPlayer == null &&
    m.feePendingConfirm == null &&
    monthlyPayers !== 0
  ) {
    const endedAt = new Date(m.date.getTime() + activity.matchDurationMins * 60 * 1000);
    // MONTHLY SQUAD: the PAYG fee question is asked ONCE MORE when its
    // first send never reported a message id (the DM failed, or the ack
    // was lost) and half an hour has passed: until one is sent, the amount
    // is not staged and the collector's yes would have nothing to confirm.
    // A weekly club always uses the first key, as before.
    let key = `${matchId}:fee-ask`;
    if (paygFeeToConfirm !== null && sentKeys.has(key)) {
      const { again, declined } = feeAskKeys(matchId);
      // Never after the collector said no: the fee is theirs to type.
      const first = sentKeys.has(again) || sentKeys.has(declined)
        ? null
        : await db.sentNotification.findUnique({ where: { key }, select: { waMessageId: true, createdAt: true } });
      if (first && !first.waMessageId && now.getTime() - first.createdAt.getTime() >= FEE_REASK_AFTER_MS) key = again;
    }
    // The age bound is the same explicit deadline the payment poll now
    // carries: asking a collector for a fee is only useful while the
    // match is recent (POST_MATCH_END_FLOW_MAX_AGE_DAYS).
    // QUIET HOURS (2026-10-21): the question waits for the end of the
    // club's quiet hours, like every per-match payment DM MatchTime sends on
    // its own; a later tick asks it.
    if (
      !sentKeys.has(key) &&
      now >= endedAt &&
      hoursSinceMatch <= POST_MATCH_END_FLOW_MAX_AGE_DAYS * 24 &&
      inMessageHours(now, features.quietHours)
    ) {
      const collectorId = activity.org.paymentHolderId;
      // Prefer a phone already loaded on the squad; else look it up.
      let collectorPhone =
        m.attendances.find((a) => a.userId === collectorId)?.user.phoneNumber ?? null;
      let collectorName =
        m.attendances.find((a) => a.userId === collectorId)?.user.name ?? null;
      if (!collectorPhone) {
        const c = await db.user.findUnique({
          where: { id: collectorId },
          select: { name: true, phoneNumber: true },
        });
        collectorPhone = c?.phoneNumber ?? null;
        collectorName = c?.name ?? collectorName;
      }
      if (collectorPhone) {
        // A newcomer's first game at a club that gives it free (Kemal,
        // 8 Dec 2026) owes nothing: out of the count, into the free ones,
        // as the split reads it (`collectorFeeCounts`). A failed read asks
        // with the counts as they were.
        const firstGames = (
          await firstGameFreeAmong({ orgId: activity.orgId, matchId, matchDate: m.date, collectorId, rows: confirmed }).catch(() => new Set<string>())
        ).size;
        out.push({
          kind: "dm",
          key,
          matchId,
          targetUser: collectorId,
          phone: collectorPhone.replace(/^\+/, ""),
          text:
            paygFeeToConfirm !== null
              ? buildFeeConfirmPrompt({
                  perPlayer: paygFeeToConfirm,
                  headcount: Math.max(0, (monthlyPayers ?? 0) - firstGames),
                  matchName: activity.name,
                  wasTotal: false,
                  freeCount: freePlaces + firstGames,
                  lang,
                })
              : buildFeeAskDm({
                  collectorName,
                  activityName: activity.name,
                  headcount: Math.max(0, (monthlyPayers ?? confirmed.length - freePlaces) - firstGames),
                  freeCount: freePlaces + firstGames,
                  lang,
                }),
        });
      }
    }
  }

  // ── 6a-ter. Daily payment chaser (method-aware) ────────────────────
  //    Once links are released, chase the unpaid daily at 18:00 London,
  //    capped at 10 days so we never nag forever.
  //      • Card / Pay-by-Bank (or no method yet) → DM the player their
  //        pay link again.
  //      • Chose "pay directly" (directPendingAt) → don't pester the
  //        player (they've committed); instead nudge the COLLECTOR once
  //        a day to confirm receipt.
  if (
    activity.org?.paymentCollectionEnabled &&
    m.paymentLinksReleasedAt != null &&
    m.feePerPlayer != null
  ) {
    const daysSinceRelease =
      (now.getTime() - m.paymentLinksReleasedAt.getTime()) / (24 * 60 * 60 * 1000);
    const hourNow = londonHour(now);
    // Two caps, and the kickoff one is the binding one. "capped at 10
    // days" above has never been reachable: the scheduler stopped
    // loading the match at 6 days, so the chase always died there. That
    // deadline is now stated (POST_MATCH_END_FLOW_MAX_AGE_DAYS) instead
    // of being a side effect of the lookback, so widening the lookback
    // for the MoM announcement does not quietly add four more days of
    // chasing people for money.
    // QUIET HOURS (2026-10-21): the chase keeps its own hour, and a club
    // whose quiet hours cover it gets no chase (player DMs or collector
    // nudge) that day.
    if (
      daysSinceRelease <= 10 &&
      hoursSinceMatch <= POST_MATCH_END_FLOW_MAX_AGE_DAYS * 24 &&
      hourNow >= 18 &&
      hourNow < 19 &&
      inMessageHours(now, features.quietHours)
    ) {
      const dayKey = londonDateKey(now);
      const dayNum = Math.max(1, Math.ceil(daysSinceRelease));
      // The chase names only the ways the club can take payment, and the
      // collector by name (FNF, 2026-10-16). The name is looked up once,
      // only when somebody is actually chased.
      const payMethods = availablePayMethods(activity.org);
      const payInstructions = directPayInstructions(activity.org);
      let chaseCollectorName: string | null | undefined;
      // A newcomer's first game at a club that gives it free (Kemal, 8 Dec
      // 2026) is never chased, even if its free place was never stamped.
      // A failed read chases nobody today rather than risk charging him.
      const chaseFirstGames = await firstGameFreeAmong({
        orgId: activity.orgId,
        matchId,
        matchDate: m.date,
        collectorId: activity.org.paymentHolderId,
        rows: confirmed,
      }).catch(() => null);

      // Players paying electronically (or undecided) — re-send the link.
      for (const a of chaseFirstGames ? confirmed : []) {
        if (a.userId === activity.org.paymentHolderId) continue; // collector doesn't pay
        if (isMonthlyRow(a)) continue; // a regular: the month paid for it (slice 5)
        if (a.paidAt) continue;
        if (isFeeWaived(a)) continue; // a free place owes nothing (fee-waiver.ts)
        if (chaseFirstGames!.has(a.userId)) continue; // first game free: owes nothing
        if (a.directPendingAt) continue; // handled via collector nudge below
        if (!a.user.phoneNumber) continue;
        const key = `${matchId}:pay-chase:${a.userId}:${dayKey}`;
        if (sentKeys.has(key)) continue;
        const token = signMagicLinkToken({
          userId: a.userId,
          purpose: "sign-in",
          nextPath: `/pay/${matchId}`,
          ttlSeconds: MAGIC_LINK_TTL.bookmark,
        });
        if (chaseCollectorName === undefined) {
          const holderId = activity.org.paymentHolderId;
          chaseCollectorName =
            m.attendances.find((x) => x.userId === holderId)?.user.name?.trim() ||
            (await payCollectorName(holderId).catch(() => null));
        }
        out.push({
          kind: "dm",
          key,
          matchId,
          targetUser: a.userId,
          phone: a.user.phoneNumber.replace(/^\+/, ""),
          text: buildPayChaseDm({
            playerName: a.user.name,
            dayNum,
            fee: m.feePerPlayer,
            activityName: activity.name,
            url: await buildShortMagicLinkUrl(token),
            methods: payMethods,
            collectorName: chaseCollectorName,
            instructions: payInstructions,
            lang,
          }),
        });
      }

      // Direct-pending → one daily nudge to the collector to confirm.
      // A free place is not waiting on the collector, even if the player
      // had said they would pay directly before it was given.
      const pendingDirect = (chaseFirstGames ? confirmed : []).filter(
        (a) => !a.paidAt && a.directPendingAt && !isMonthlyRow(a) && !isFeeWaived(a) && !chaseFirstGames!.has(a.userId),
      );
      if (pendingDirect.length > 0 && activity.org.paymentHolderId) {
        const ckey = `${matchId}:pay-chase-collector:${dayKey}`;
        if (!sentKeys.has(ckey)) {
          const collectorId = activity.org.paymentHolderId;
          let collectorPhone =
            m.attendances.find((a) => a.userId === collectorId)?.user.phoneNumber ?? null;
          if (!collectorPhone) {
            const c = await db.user.findUnique({
              where: { id: collectorId },
              select: { phoneNumber: true },
            });
            collectorPhone = c?.phoneNumber ?? null;
          }
          if (collectorPhone) {
            const token = signMagicLinkToken({
              userId: collectorId,
              purpose: "sign-in",
              nextPath: `/collect/${matchId}`,
              ttlSeconds: MAGIC_LINK_TTL.actionNudge,
            });
            out.push({
              kind: "dm",
              key: ckey,
              matchId,
              targetUser: collectorId,
              phone: collectorPhone.replace(/^\+/, ""),
              text: buildDirectPayCollectorNudge({
                count: pendingDirect.length,
                activityName: activity.name,
                url: await buildShortMagicLinkUrl(token),
                lang,
              }),
            });
          }
        }
      }
    }
  }

  // ── 6b/c/d/e below are gated on COMPLETED because they concern the
  //    outcome of the match (rating DMs, MoM announcement). Payment
  //    above is gated on *ended*, which is earlier.
  if (m.status === "COMPLETED" && m.postMatchEndFlow !== false) {

    // Per-category opt-out: players who texted "stop messaging me about
    // ratings" (or a broad "only payment" request) have subRatingDm=false
    // on their Membership. Build the set once for this match's org and skip
    // them in BOTH personal DM loops below (rate-dm + rate-reminder).
    // Group-wide messages (rate-promo, MoM announcement) are intentionally
    // NOT gated — they aren't personal DMs. (subRatingDm supersedes the
    // deprecated ratingDmOptOut column.)
    const optedOut = new Set(
      (
        await db.membership.findMany({
          where: { orgId: activity.orgId, subRatingDm: false },
          select: { userId: true },
        })
      ).map((mem) => mem.userId),
    );

    // Who has already done the thing the rating DM asks for.
    //
    // ENGAGED = at least one Rating row for this match, OR a MoMVote.
    // Either half counts, deliberately: 6d has always stopped reminding
    // on that test and 6e has always counted a player as engaged on it,
    // so a third, stricter definition here would mean the first DM
    // nagging someone the reminder has already written off and the MoM
    // announcement has already counted. One definition, three readers.
    //
    // A player who did exactly half is therefore left alone. The DM asks
    // for both in one breath, so there is no message that asks only for
    // the missing half, and re-sending the whole ask to someone who has
    // rated all 13 teammates is precisely the 2026-09-22 complaint.
    //
    // COST: one pair of indexed reads per match per tick, and only when
    // a section below actually needs the answer. Memoised here rather
    // than queried per player, and never touched at all once the rating
    // DMs and the promo are done for this match.
    let engagementCache: { engaged: Set<string>; momVoteCount: number } | null = null;
    const loadRatingEngagement = async () => {
      if (engagementCache) return engagementCache;
      const [momVoters, ratingVoters] = await Promise.all([
        // An organisers' pick is one MoMVote cast by an organiser
        // (mom-pick.ts): it is not that organiser rating, so it counts for
        // nobody here.
        momByOrganisers
          ? Promise.resolve([] as Array<{ voterId: string }>)
          : db.moMVote.findMany({ where: { matchId }, select: { voterId: true } }),
        db.rating.findMany({
          where: { matchId },
          select: { raterId: true },
          distinct: ["raterId"],
        }),
      ]);
      engagementCache = {
        engaged: new Set<string>([
          ...momVoters.map((v) => v.voterId),
          ...ratingVoters.map((r) => r.raterId),
        ]),
        momVoteCount: momVoters.length,
      };
      return engagementCache;
    };

    // 6b + 6c. Rating DMs + group promo — HOLD until 08:00 London, then
    //          fire any time from 08:00 onward the morning/day AFTER match
    //          day (no upper bound). Previously these
    //          fired the moment the match flipped to COMPLETED, which for
    //          a 21:30 kickoff meant midnight DMs — players asleep, worst
    //          possible time to ask for a rating. Now we wait for a
    //          civilised hour the next morning. Idempotency keys unchanged
    //          so this is a one-time shift, not a retroactive resend.
    {
      const matchDayKey = londonDateKey(m.date);
      const todayKey = londonDateKey(now);
      const hourNow = londonHour(now);
      // No upper bound on the hour: the DMs (and the promo, which can
      // only fire AFTER all rate DMs have landed — see below) fire at any
      // time from 08:00 London onward the morning/day after the match.
      // We previously capped this at 10:00, but on a slow squad (Pi DM
      // rate-limit = 1/min, so 14 players = 14min) or a bot that started
      // mid-morning the window could expire before the promo got runway.
      // Dropping the cap removes that race. The per-user idempotency key
      // (`${matchId}:rate-dm:${userId}`, persisted in SentNotification)
      // prevents any resend across the wider window AND across subsequent
      // mornings still inside the 36h band, so widening is safe.
      const isMorningAfter =
        todayKey !== matchDayKey &&
        hoursSinceMatch >= 6 &&
        hoursSinceMatch <= 36 &&
        hourNow >= 8;

      // Everyone this match could DM about ratings, before asking the
      // database anything. The engagement lookup below is skipped
      // entirely once every one of them has a breadcrumb and the promo
      // has gone out, so a match sitting out the rest of its 36h window
      // costs no queries at all.
      const promoKey = `${matchId}:rate-promo`;
      const reachable = confirmed.filter(
        (a) => a.user.phoneNumber && !optedOut.has(a.userId),
      );
      // A partner guest (8 Dec 2026): his home club's language and his home
      // club's rating opt-out, as his match-day DM. Read only in the window
      // and only for those not yet DMed; one opted out at home is no
      // candidate at all, so he holds up neither the promo nor this block.
      const notYetDmed = reachable.filter((a) => !sentKeys.has(`${matchId}:rate-dm:${a.userId}`));
      const guestCtx =
        isMorningAfter && notYetDmed.length > 0
          ? await guestRatingContext(activity.orgId, matchId, notYetDmed.map((a) => a.userId))
          : new Map<string, { lang: Lang; optedOut: boolean }>();
      const rateDmCandidates = reachable.filter((a) => !guestCtx.get(a.userId)?.optedOut);
      const anyRateDmOutstanding = rateDmCandidates.some(
        (a) => !sentKeys.has(`${matchId}:rate-dm:${a.userId}`),
      );

      if (isMorningAfter && (anyRateDmOutstanding || !sentKeys.has(promoKey))) {
        // One lookup for the whole match, in the style of `optedOut`
        // above. Players rate through the web app at any hour, so by
        // 08:00 some of the squad is typically already done: on
        // 2026-09-22 Kemal finished at 23:42 and Sait at 23:10, and both
        // were DMed at 08:06 anyway.
        const { engaged } = await loadRatingEngagement();

        for (const a of confirmed) {
          if (!a.user.phoneNumber) continue;
          if (optedOut.has(a.userId)) continue;
          // Already rated, or already voted: nothing left to ask them for.
          if (engaged.has(a.userId)) continue;
          const key = `${matchId}:rate-dm:${a.userId}`;
          if (sentKeys.has(key)) continue;
          const guest = guestCtx.get(a.userId);
          if (guest?.optedOut) continue;
          const dmLang = guest?.lang ?? lang;
          const token = signMagicLinkToken({
            userId: a.userId,
            purpose: "rate-match",
            matchId,
            ttlSeconds: MAGIC_LINK_TTL.rateMatch,
          });
          // Permanent personal-stats link rides along on the rating DM
          // every player already gets — so they can open their season
          // stats any time without asking in the group (Kemal 2026-06-01).
          const statsToken = signMagicLinkToken({
            userId: a.userId,
            purpose: "sign-in",
            nextPath: "/profile/stats",
            ttlSeconds: MAGIC_LINK_TTL.bookmark,
          });
          out.push({
            kind: "dm",
            key,
            matchId,
            targetUser: a.userId,
            phone: a.user.phoneNumber.replace(/^\+/, ""),
            text: buildRatingDm({
              activityName: activity.name,
              dateLabel: dayLabel(dmLang, m.date),
              lang: dmLang,
              mvpLabel: sport.mvpLabel,
              rateUrl: await buildShortMagicLinkUrl(token),
              statsUrl: await buildShortMagicLinkUrl(statsToken),
              ...(momByOrganisers ? { momVote: false } : {}),
            }),
          });
        }

        // Promo gating: the Pi rate-limits DMs to 1/min so a 14-player
        // squad takes ~14min to finish. The promo says "I just DM'd
        // every player" — when it posted at 08:00 alongside the first
        // DM (old behaviour), 13 players would check their chats, see
        // nothing, and conclude the bot lied. Now hold the promo until
        // every CONFIRMED-with-phone player has a rate-dm SentNotification
        // breadcrumb. The promo then fires on the NEXT tick after the
        // last DM lands — typically 08:13-08:14 for a 14-player squad
        // — by which point all DMs really are in players' chats.
        //
        // Players who had already rated are excluded from the wait as
        // well as from the DM: they never get a breadcrumb, so counting
        // them would hold the promo back for ever. If that leaves nobody
        // (the whole squad rated overnight) the promo does not post at
        // all, which is right: it announces DMs that in that case nobody
        // received.
        const expectedRateDmKeys = rateDmCandidates
          .filter((a) => !engaged.has(a.userId))
          .map((a) => `${matchId}:rate-dm:${a.userId}`);
        const allRateDmsSent =
          expectedRateDmKeys.length > 0 &&
          expectedRateDmKeys.every((k) => sentKeys.has(k));
        if (allRateDmsSent && !sentKeys.has(promoKey)) {
          // Neither "Morning" nor "last night" is safe here: the promo
          // waits for the last rating DM to land, so it fires at any
          // hour from 08:00 onward, 6-36h after kickoff. It said
          // "Morning all" at 16:05 on 2026-09-16 after an outage.
          // Copy lives in group-copy.ts so it can be tested without
          // Prisma.
          // THE FIRST ONE EXPLAINS ITSELF (Kemal, 2026-11-03): a club that
          // has never had this post (no rating post key on any of its
          // matches, nor one already queued this poll) is told what the
          // ratings are for. Only when MatchTime picks the club's teams,
          // since that is the reason it gives; every later post is short.
          const firstTime =
            features.teamBalancing &&
            isFirstRatePromo(sentKeys) &&
            !out.some((i) => isRatePromoKey(i.key ?? ""));
          const text = buildRatePromoPost({
            activityName: activity.name,
            matchDateLabel: dayLabel(lang, m.date),
            lang,
            ...(firstTime ? { firstTime: { mvpLabel: sport.mvpLabel, momVote: !momByOrganisers } } : {}),
          });
          // Organisers announce (Kemal, 2026-10-14): the notice goes to
          // the admins; the players still got their DMs above.
          if (organisers) await relayToOrganisers(promoKey, text);
          else out.push({ kind: "group-message", key: promoKey, matchId, text });
        }
      }
    }

    // 6d. Rating reminder DMs: AT MOST TWO after the first DM (Kemal,
    //     2026-10-18). Reminder 1 at 18:00 London on a day after the
    //     first DM's day, reminder 2 (the last, its copy says so) two
    //     days after reminder 1 while the rating window is open, then
    //     nothing. The schedule is `dueRatingReminder`
    //     (rating-reminder-schedule.ts), counted from the reminder keys
    //     actually sent, so a missed run shifts it and never doubles it.
    //     Before this the reminder went every day of the 5-day window.
    //     Stops as before when the player rated, opted out or has no phone.
    {
      const windowHours = activity.ratingWindowHours ?? DEFAULT_RATING_WINDOW_HOURS;
      const isReminderHour = londonHour(now) === RATING_REMINDER_HOUR;
      const withinWindow = hoursSinceMatch <= windowHours;
      // Only players who already had the first DM, have not had both
      // reminders, and are reachable. Worked out from `sentKeys` before
      // any query, so a match whose reminders are done costs none.
      const candidates = !(isReminderHour && withinWindow)
        ? []
        : confirmed.filter(
            (a) =>
              a.user.phoneNumber &&
              !optedOut.has(a.userId) &&
              sentKeys.has(`${matchId}:rate-dm:${a.userId}`) &&
              sentRatingReminderDays(sentKeys, matchId, a.userId).length < RATING_REMINDER_MAX,
          );
      if (candidates.length > 0) {
        // Who has already rated (MoMVote OR at least 1 Rating). Shared
        // with the first DM in 6b and the early trigger in 6e, so the
        // three paths cannot disagree about the same player.
        const { engaged: rated } = await loadRatingEngagement();
        // When each first DM went: reminder 1 is never on that same day.
        const rateDmPrefix = `${matchId}:rate-dm:`;
        const firstDmRows = await db.sentNotification.findMany({
          where: { matchId, key: { startsWith: rateDmPrefix } },
          select: { key: true, createdAt: true },
        });
        const firstDmAt = new Map<string, Date>();
        for (const r of firstDmRows) {
          if (r.key.startsWith(rateDmPrefix) && r.createdAt) {
            firstDmAt.set(r.key.slice(rateDmPrefix.length), new Date(r.createdAt));
          }
        }
        // A partner guest's reminder in his home club's language, as his first DM.
        const reminderGuests = await guestRatingContext(activity.orgId, matchId, candidates.map((a) => a.userId));
        for (const a of candidates) {
          if (!a.user.phoneNumber) continue;
          if (rated.has(a.userId)) continue;
          if (reminderGuests.get(a.userId)?.optedOut) continue;
          const due = dueRatingReminder({
            matchAt: m.date,
            windowHours,
            firstDmAt: firstDmAt.get(a.userId) ?? null,
            sentReminderDays: sentRatingReminderDays(sentKeys, matchId, a.userId),
            now,
          });
          if (due === null) continue;
          const key = ratingReminderKey(matchId, a.userId, now);
          if (sentKeys.has(key)) continue;
          const token = signMagicLinkToken({
            userId: a.userId,
            purpose: "rate-match",
            matchId,
            ttlSeconds: MAGIC_LINK_TTL.rateMatch,
          });
          const text = buildRatingReminderDm({
            reminder: due === 1 ? "first" : "last",
            playerName: a.user.name,
            activityName: activity.name,
            mvpLabel: sport.mvpLabel,
            url: await buildShortMagicLinkUrl(token),
            lang: reminderGuests.get(a.userId)?.lang ?? lang,
            ...(momByOrganisers ? { momVote: false } : {}),
          });
          out.push({
            kind: "dm",
            key,
            matchId,
            targetUser: a.userId,
            phone: a.user.phoneNumber.replace(/^\+/, ""),
            text,
          });
        }
      }
    }

    // 6e. MoM announcement. Two triggers and two stops.
    //
    //   TRIGGERS (whichever comes first)
    //   • EARLY — as soon as every confirmed player with a phone has
    //     engaged (cast a MoM vote OR submitted ratings). No point making
    //     the group wait 5 days once everyone's voted (Kemal 2026-06-02).
    //     Civil hours only (09:00–21:00 London) so we never announce
    //     overnight.
    //   • BACKSTOP: from MOM_BACKSTOP_DAYS after the match, on ANY tick
    //     between 15:00 and 21:00 London, every day until a stop below
    //     bites. This used to be the single hour 15:00 to 16:00, which
    //     gave a match one or two chances in its whole life; the bot was
    //     down across the only one on 2026-09-21 and Sutton FC never
    //     heard who won. A recovery now catches the same afternoon or
    //     the next one, and 15:00 is still the earliest it will speak.
    //
    //   STOPS (after either, we stop carrying it, deliberately and for
    //   good; a result nobody can place is worse than silence)
    //   • the result is older than MOM_ANNOUNCE_MAX_AGE_DAYS;
    //   • the club's NEXT fixture has already been played, so this would
    //     read as that match's result.
    {
      const key = `${matchId}:mom-announcement`;
      const lh = londonHour(now);
      const ageDays = hoursSinceMatch / 24;

      // THE STOPS. Too old to be news (see MOM_ANNOUNCE_MAX_AGE_DAYS for the
      // number and why it sits where it does relative to the lookback), or
      // the club's next fixture has kicked off: the club plays weekly, so
      // after it "here is your Man of the Match" reads as tonight's result.
      // A sibling only counts when it starts at least a day later: a format
      // switch can leave a co-timed ghost match under the other format's
      // activity (the 2026-06-27 ghost bug), and a ghost must never silence
      // a real announcement. Fixture identity is the same one the
      // announce/evening rollover guard uses, so a format-switched successor
      // still counts. Both stops are `momAnnouncementStopped`
      // (mom-announce-rules.ts), shared with the "last Man of the Match"
      // answer so the two can never disagree about whether a post is coming.
      const stopped = momAnnouncementStopped(m.date, nextFixtureKickoff(m, siblingMatches), now);

      const canAnnounce = !sentKeys.has(key) && !stopped;

      const backstopWindow =
        canAnnounce &&
        ageDays >= MOM_BACKSTOP_DAYS &&
        lh >= MOM_BACKSTOP_FROM_HOUR &&
        lh < MOM_BACKSTOP_TO_HOUR;

      // The organisers picked (mom-chooser.ts): there is no vote to wait
      // for. Announced from the pick, in the same civil hours, under the
      // same key and the same stops, and never as a vote count.
      if (momByOrganisers) {
        if (canAnnounce && isMomCivilHour(now)) {
          const picks = await db.moMVote.findMany({ where: { matchId }, select: { playerId: true } });
          const winners = [...new Set(picks.map((p) => p.playerId))];
          // One pick, one name. Anything else is not an organisers' pick
          // (rows left from before the switch): say nothing rather than
          // announce a tally as if somebody chose it.
          if (winners.length === 1) {
            const u = await db.user.findUnique({ where: { id: winners[0] }, select: { name: true } });
            const name = u?.name ?? "?";
            out.push({
              kind: "group-message",
              key,
              matchId,
              text: buildMomPickedAnnouncement({ mvpLabel: sport.mvpLabel, activityName: activity.name, name, lang }),
              momResult: { v: 1, kind: "pick", winner: { userId: winners[0], name } },
            });
          }
        }
      }

      let earlyReady = false;
      if (!momByOrganisers && canAnnounce && !backstopWindow && lh >= MOM_EARLY_FROM_HOUR && lh < MOM_EARLY_TO_HOUR) {
        const expected = confirmed.filter((a) => a.user.phoneNumber);
        if (expected.length > 0) {
          // Same engagement set the rating DM in 6b and the reminder in
          // 6d read, loaded once per match per tick.
          const { engaged, momVoteCount } = await loadRatingEngagement();
          // Everyone we asked has engaged, AND at least one real MoM vote
          // exists (players can rate without picking MoM).
          earlyReady =
            momVoteCount > 0 && expected.every((a) => engaged.has(a.userId));
        }
      }

      if (!momByOrganisers && canAnnounce && (backstopWindow || earlyReady)) {
        const votes = await db.moMVote.groupBy({
          by: ["playerId"],
          where: { matchId },
          _count: { playerId: true },
        });
        if (votes.length > 0) {
          const allUsers = await db.user.findMany({
            where: { id: { in: votes.map((v) => v.playerId) } },
            select: { id: true, name: true },
          });
          const nameById = new Map(allUsers.map((u) => [u.id, u.name ?? "?"]));
          const tally = votes
            .map((v) => ({
              userId: v.playerId,
              name: nameById.get(v.playerId) ?? "?",
              votes: v._count.playerId,
            }))
            .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
          out.push({
            kind: "group-message",
            key,
            matchId,
            text: buildMomAnnouncement({
              mvpLabel: sport.mvpLabel,
              activityName: activity.name,
              tally,
              lang,
            }),
            // The same tally the words above were built from, and the
            // winners they announce (stored, never re-derived later).
            momResult: { v: 1, kind: "vote", tally, winners: announcedWinnersOf(tally) },
          });
        }
        // If 0 votes, skip silently.
      }
    }
  }
}

// ─────────────────────── Bench-confirmation sweeper ───────────────────────

/**
 * CLOSE any BenchSlotOffer whose match has already kicked off — nobody
 * can claim a slot for a game that has started. Called at the top of
 * /due-posts so a stale offer never outlives its match.
 *
 * NOBODY IS EVER DROPPED OR ELIMINATED HERE, and there is no expiry of
 * people. The bench redesign (2026-05-19) replaced the sequential
 * `PendingBenchConfirmation` chain — one named bencher at a time, on a
 * timer, dropped when it ran out — with ONE offer broadcast to the whole
 * bench until somebody claims it. The export name was kept so
 * /due-posts's call site did not have to change, and the doc comment
 * that used to stand here still described the deleted chain ("mark the
 * user as DROPPED and create a new PendingBenchConfirmation"). Corrected
 * 2026-09-14: a comment that contradicts the function underneath it is
 * how a live feature comes to read as demolished.
 */
export async function sweepExpiredBenchConfirmations(orgId: string): Promise<void> {
  const now = new Date();
  await db.benchSlotOffer.updateMany({
    where: {
      resolvedAt: null,
      match: { activity: { orgId }, date: { lte: now } },
    },
    data: { resolvedAt: now, outcome: "closed-at-kickoff" },
  });
}

/*
 * ⚰️ REMOVED 2026-09-14: a doc comment reading "Create a
 * PendingBenchConfirmation when someone drops AND the match is already
 * full … Call this from the dropout flow (lib/attendance.ts)" stood
 * here, dangling above `slotEmoji`, which is not that function and never
 * was. The function it described was replaced by
 * `requestBenchConfirmationOnDrop` (further down this file, correctly
 * documented) in the 2026-05-19 bench redesign, and the comment outlived
 * it by four months attached to an unrelated helper.
 *
 * It is deleted rather than corrected because there is nothing here to
 * correct: `slotEmoji` has its own doc comment below. It is called out
 * because it did real damage — reading this file, the bench system looks
 * demolished, when in fact the whole path (auto-bench on a full squad,
 * BenchSlotOffer broadcast, group tag, per-bencher DM, first claim wins)
 * is live and `featureBench` is on for Sutton FC.
 */

/**
 * Slot-emoji helper. Used to be a 1️⃣–🔟 keycap map but Kemal flagged
 * those as confusing (read as reaction counts, go stale on drops,
 * required this whole RetroReaction queue just to keep them current).
 * Now: every CONFIRMED player gets ✅ regardless of slot. The
 * queueSlotEmojiRefresh callers still call us for compat — they're
 * effectively no-ops now since the emoji never changes after a
 * shuffle (everyone's already on ✅).
 */
function slotEmoji(_slot: number): string {
  return "✅";
}

/**
 * Walk the current squad and queue retroactive reacts for any player
 * whose IN message in this match should now show a different slot
 * emoji. Used after a drop to reflect the shift-up; cheap to call
 * eagerly because it's idempotent (the bot just calls msg.react()
 * with the new emoji, replacing any prior reaction it set).
 *
 * Lower bound for "messages in this match": match.createdAt — the
 * scheduler creates the next match in the same week, so this captures
 * everyone's IN messages between attendance opening and the drop.
 */
export async function queueSlotEmojiRefresh(matchId: string): Promise<void> {
  const match = await db.match.findUnique({
    where: { id: matchId },
    include: {
      activity: { select: { orgId: true } },
      attendances: {
        where: { status: { in: ["CONFIRMED", "BENCH"] } },
        orderBy: { position: "asc" },
      },
    },
  });
  if (!match) return;

  const orgId = match.activity.orgId;
  const confirmed = match.attendances.filter((a) => a.status === "CONFIRMED");
  const bench = match.attendances.filter((a) => a.status === "BENCH");

  const userSlotEmoji = new Map<string, string>();
  confirmed.forEach((a, i) => userSlotEmoji.set(a.userId, slotEmoji(i + 1)));
  // Bench players keep the chair emoji regardless of their bench rank.
  bench.forEach((a) => userSlotEmoji.set(a.userId, "🪑"));

  for (const [userId, emoji] of userSlotEmoji) {
    const lastIn = await db.analyzedMessage.findFirst({
      where: {
        orgId,
        authorUserId: userId,
        intent: "in",
        createdAt: { gte: match.createdAt },
      },
      orderBy: { createdAt: "desc" },
      select: { waMessageId: true },
    });
    if (!lastIn) continue;

    // Skip if there's already an unsent retro for this exact
    // (message, emoji) combination — no point queueing the same
    // refresh twice if the bot hasn't picked it up yet.
    const dup = await db.retroReaction.findFirst({
      where: {
        waMessageId: lastIn.waMessageId,
        emoji,
        sentAt: null,
      },
      select: { id: true },
    });
    if (dup) continue;

    await db.retroReaction.create({
      data: {
        orgId,
        waMessageId: lastIn.waMessageId,
        emoji,
        reason: `slot refresh for match ${matchId}`,
      },
    });
  }
}

/**
 * A CONFIRMED player has dropped: what happens to his place. Kept under
 * its old name so `cancelAttendance`'s call site is unchanged.
 *
 *   organiser-pick club   nothing here: the admins pick
 *                         (`organiser-pick.ts`), and only their fallback
 *                         offers the place to the waiting list.
 *   first-come club       (2026-11-17) the first player on the bench takes
 *                         the place at once and is told by DM
 *                         (`bench-fill.ts`). No BenchSlotOffer, no public
 *                         "first to claim" race: the Sutton FC incident of
 *                         17 Nov raced ONE bench player for a place that
 *                         was plainly his, while the list said "need 1
 *                         more". With nobody on the bench a monthly club
 *                         offers the place to its pay-as-you-go players,
 *                         as before; a weekly club's chase covers it.
 *   bench switched off    as before 2026-11-17: an offer row is opened and
 *                         the scheduler's feature gate keeps it quiet.
 *
 * The 2026-05-19 lessons still hold for the bench: nobody is ever dropped
 * for silence and nothing has a timer; the DM waits for quiet hours.
 */
export async function requestBenchConfirmationOnDrop(
  matchId: string,
  replacingUserId?: string | null,
): Promise<void> {
  const match = await db.match.findUnique({
    where: { id: matchId },
    include: {
      attendances: true,
      activity: { select: { org: { select: { benchPickMode: true, squadMode: true, featureBench: true, openSquad: true } } } },
    },
  });
  if (!match) return;

  // An open squad (2026-11-17, open-squad.ts) has no places to open and
  // no bench to fill them from: a drop just makes the squad smaller.
  // Nothing is offered, to the bench or to the pay-as-you-go players.
  if (match.activity?.org?.openSquad === true) return;

  // An organiser-pick club (slice 2b) opens no offer on a drop: the admins
  // pick (`organiser-pick.ts`), and only their fallback, when nobody picks
  // in time, offers the place to the waiting list.
  if (match.activity?.org?.benchPickMode === "organiser") return;

  // A first-come club with the bench on: the bench fills the place itself.
  // `featureBench` is read strictly (`=== true`): a test double without it
  // keeps the offer path it was written for.
  if (match.activity?.org?.featureBench === true) {
    const { fillOpenPlacesFromBench } = await import("./bench-fill");
    await fillOpenPlacesFromBench(matchId, {
      actorKind: "system",
      sourceRef: `drop:${replacingUserId ?? "unknown"}`,
      vacatedByUserId: replacingUserId ?? null,
    });
    const stillWaiting = await db.attendance.count({ where: { matchId, status: "BENCH" } });
    if (stillWaiting === 0 && match.activity.org.squadMode === "monthly") {
      try {
        const { ensureOpenPlaceOffers } = await import("./monthly-week");
        await ensureOpenPlaceOffers(matchId);
      } catch (err) {
        console.error(`[scheduler] PAYG pool offer for ${matchId} failed:`, err);
      }
    }
    return;
  }

  const hasBench = match.attendances.some((a) => a.status === "BENCH");
  if (!hasBench) {
    // MONTHLY SQUAD (slice 5, 2026-10-06): bench first, then the PAYG
    // pool. With nobody waiting, a monthly club's open place is offered
    // to its pay-as-you-go players through the same BenchSlotOffer (one
    // per open slot). A weekly club returns here exactly as before: the
    // chase handles it.
    if (match.activity?.org?.squadMode === "monthly") {
      try {
        const { ensureOpenPlaceOffers } = await import("./monthly-week");
        await ensureOpenPlaceOffers(matchId);
      } catch (err) {
        console.error(`[scheduler] PAYG pool offer for ${matchId} failed:`, err);
      }
    }
    return; // nobody on the bench — chase handles it
  }

  // One offer PER open slot. If two confirmed players drop there are
  // two distinct offers (each carries its own replacingUserId for the
  // TA swap). Don't duplicate an offer that's already open for THIS
  // dropped player.
  const existing = await db.benchSlotOffer.findFirst({
    where: {
      matchId,
      resolvedAt: null,
      replacingUserId: replacingUserId ?? null,
    },
  });
  if (existing) return;

  await db.benchSlotOffer.create({
    data: { matchId, replacingUserId: replacingUserId ?? null },
  });
}
