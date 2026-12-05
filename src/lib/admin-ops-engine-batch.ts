/**
 * §10 STEP 7 PART 2 — THE `admin_ops` ROUTE, END TO END.
 *
 *   router → admin extractor → engine → APPLY → composer
 *
 * The last route on the mega-prompt, and the one part 1 was most careful
 * about. `answer-batch.ts`'s header states why it was held back:
 *
 *   *"`admin_ops` is real money on a live club (S21 — `PaymentCredit`,
 *    `Attendance.paidAt`) plus a reminder whose time phrase still has to
 *    become a datetime. The engine models the phrase exactly as §3.2 S22
 *    asks and hands it on; nothing resolves it yet, and `date-fns-tz`
 *    doing that resolution is new code on a path that queues a DM. It
 *    also has four guards the engine does not carry — the `reminders`
 *    feature gate, the `subReminderDm` opt-out, the missing-phone branch
 *    and the 60-day window (`route.ts:3925-3995`)."*
 *
 * All four guards are accounted for, and two of them are answered by
 * OWNING LESS rather than by re-implementing a sentence:
 *
 *   | guard                | where it lives now                        |
 *   |----------------------|-------------------------------------------|
 *   | `reminders` feature  | `engine.ts` — `state.features.reminders`  |
 *   | 60-day window        | `engine.ts` — the shipped grace and bound |
 *   | `subReminderDm`      | HERE, as a carve-out: a muted player's    |
 *   |                      | message is DECLINED — see the correction  |
 *   | missing phone        | `engine.ts` degrades → declined, same     |
 *
 * ── THE LAST TWO ROWS SAID SOMETHING THAT STOPPED BEING TRUE ─────────
 *
 * Until 2026-09-06 they read "handed back so the analyzer sends the
 * shipped 🔕 sentence" and "handed back, so the analyzer sends the
 * shipped 🤔 line", and the paragraph under them ended:
 *
 *   "Both shipped branches answer the player with a specific sentence
 *    and a specific react, and inventing a second wording for a shipped
 *    sentence is how two bots start disagreeing with each other in the
 *    same group. Handing the message back costs one analyzer call and
 *    gives the player the exact words they get today."
 *
 * §10 step 8 deleted `analyzeBatch`, the 19,850-token `SYSTEM_PROMPT`
 * and `executeVerdict`. NOBODY SENDS THOSE TWO SENTENCES NOW. A player
 * who muted reminder DMs and then asks for one gets silence instead of
 * the 🔕 line; a reminder for somebody with no phone number on record
 * gets silence instead of the 🤔 line. Both land on the operator DM
 * (`lib/operator-note.ts`) and neither reaches the player.
 *
 * THE ARGUMENT FOR NOT REIMPLEMENTING THEM IS UNCHANGED AND STILL GOOD —
 * a second wording of a shipped sentence is how two bots start
 * disagreeing — but the price went from "one analyzer call" to "the
 * player is told nothing". These are the two clearest candidates in this
 * file for a follow-up that composes the shipped sentences
 * deterministically, in the shape of §10 step 8's four peels
 * (`bench-prompt-answer.ts`, `pasted-roster-registration.ts`). That is a
 * behaviour change and belongs in its own PR, not smuggled into a
 * deletion. Recorded here so the next reader does not have to rediscover
 * it from a silent group.
 *
 * ─────────────────────────────────────────────────────────────────────
 * IT OWNS NOTHING RATHER THAN GUESSING, AND SINCE 2026-09-06 "OWNS
 * NOTHING" MEANS SILENCE
 * ─────────────────────────────────────────────────────────────────────
 * This table used to sit under "FAIL OPEN, ALWAYS", with every "handed
 * back" meaning "the analyzer decides it, which is today's behaviour and
 * therefore cannot be a regression". §10 step 8 deleted the analyzer.
 * A declined message reaches `route.ts`'s "NOBODY OWNED IT" branch unowned: SILENCE in the
 * group, an `AnalyzedMessage` row, and one line on the deduped operator
 * DM (`lib/operator-note.ts`).
 *
 * It is a real behaviour change, accepted in §11.5's own words — "a
 * router with nine routes and an engine with explicit rules will do
 * nothing instead… the club will experience it as 'the bot got dumber'
 * before they experience it as 'the bot stopped being wrong'" — and on
 * this route it is money-adjacent, so read the rows rather than the
 * heading.
 *
 *   • `ADMIN_OPS_ENGINE_ENABLED` is off      → owns nothing → SILENCE +
 *                                              note. The flag is KEPT
 *                                              and now defaults ON; only
 *                                              0/false/no/off turn it
 *                                              off (`route-flags.ts`).
 *   • step 5's gate skipped it               → owns nothing, and NO
 *                                              note: `composeOperatorNote`
 *                                              drops every `none` route
 *   • the router never mentioned the id      → owns nothing → SILENCE +
 *                                              note
 *   • the state load threw                   → owns nothing → SILENCE +
 *                                              note
 *   • the opt-out lookup threw               → owns nothing → SILENCE +
 *                                              note
 *   • the extractor call threw               → THAT message goes SILENT
 *                                              and onto the note. ONE
 *                                              attempt: `extractors.ts`
 *                                              retries the four
 *                                              attendance routes only.
 *   • the facts are not admin facts          → SILENCE + note
 *   • admin action `other`, TAGGED           → owned; one line, "Sorry,
 *                                              I can't do that one yet."
 *                                              (2026-09-29, Kemal: never
 *                                              fail silently; "delete
 *                                              these teams" went silent
 *                                              here on 24 Sep)
 *   • admin action `other`, untagged         → SILENCE + note. This row
 *                                              used to add "the
 *                                              mega-prompt still has
 *                                              intents this route does
 *                                              not model", which was the
 *                                              whole reason declining
 *                                              was safe. Those intents
 *                                              are now modelled by
 *                                              nobody — §14.3's "least
 *                                              designed part of this
 *                                              document", with the note
 *                                              as its only backstop.
 *   • payment tracking is off for the org    → SILENCE. The club said
 *                                              no; nothing failed.
 *   • no genuinely COMPLETED, non-historical
 *     match to credit against                → SILENCE + note. A payment
 *                                              nobody credited, and the
 *                                              note is the only notice.
 *   • the sender muted reminder DMs          → SILENCE + note, where it
 *                                              used to be the shipped 🔕
 *                                              sentence. See the
 *                                              correction above.
 *   • the engine threw                       → owns nothing → SILENCE +
 *                                              note, no retry
 *                                              (`decide()` is pure)
 *   • the engine proposed a write this path
 *     cannot apply                           → owns nothing, loudly →
 *                                              SILENCE + note
 *   • an apply threw                         → owned, but SILENT, and
 *                                              the failure is reported.
 *                                              NOTE: owned means
 *                                              `operator-note.ts` never
 *                                              sees it — an owner
 *                                              claimed the id — so
 *                                              `describeAdminOpsBatch`'s
 *                                              log line is the signal.
 *
 * ─────────────────────────────────────────────────────────────────────
 * WHY THE TAG IS NOT A PRE-FILTER HERE
 * ─────────────────────────────────────────────────────────────────────
 * `answer-batch.ts` refuses an untagged message before the extractor
 * runs, which is free and strictly conservative for its two routes.
 *
 * ⚠️ THIS PARAGRAPH SAID THE OPPOSITE UNTIL 2026-09-06. It read: "two of
 * `admin_ops`'s three actions require a tag and the third does NOT — PR
 * #33's recruit waiver (retired 2026-11-02) makes an admin's recruit
 * command a direct instruction to MatchTime on its own". That waiver was
 * scope creep from the attendance path onto this one, and it made an
 * untagged 20-person mass DM turn on a router coin flip (measured
 * `admin_ops` 13/20 on one real phrasing). All FOUR `admin_ops` actions
 * now require a tag — see `RECRUIT_BLAST_REQUIRES_TAG`, and
 * `STATS_BLAST_REQUIRES_TAG` for the fourth, which arrived on
 * 2026-09-10 and requires an EXPLICIT @-mention rather than the loose
 * `messageTagsBot` test. Read `lib/stats-blast.ts` for why the loose one
 * is not a gate in front of a mass DM: the message that queued 69 of
 * them says "Matchtime" in the middle of a sentence and is therefore
 * `tagged`.
 *
 * IT IS STILL NOT A PRE-FILTER, and that is deliberate rather than
 * leftover. Refusing untagged `admin_ops` messages before extraction
 * would take them out of `ownedIds`, and an unowned id falls through to
 * `route.ts`'s "NOBODY OWNED IT" branch, i.e. an operator DM per
 * untagged admin-shaped line — trading one extractor call for a paging
 * channel full of noise. Which action a message carries is only knowable
 * AFTER extraction anyway, so the tag stays enforced per action, in the
 * engine, exactly where the contract's own `ACTIONY_INTENTS` split lives.
 * The cost is one extractor call on an untagged `admin_ops` message.
 *
 * ─────────────────────────────────────────────────────────────────────
 * THE TWO BLASTS ARE DECIDED HERE AND RUN LATER
 * ─────────────────────────────────────────────────────────────────────
 * `recruitRequest` on the outcome is the same field
 * `attendance-engine-batch.ts` already reports, read by the same
 * batch-final pass at `route.ts:2436`, which fires the blast AFTER every
 * write in the batch has landed. That ordering IS the fix for
 * 2026-09-01, where a regex ran the blast first, against a 10/10 squad,
 * and MatchTime told the owner his squad was full one line after he said
 * Najib was out. Applying `recruit_blast` here would rebuild that bug.
 *
 * `statsBlastRequest` (2026-09-10) is the same field for the other mass
 * DM, deferred the same way. It has no ordering argument of its own —
 * the stats blast reads no squad state — but it goes down the same road
 * so there is ONE place in the codebase where a bulk DM is performed,
 * and one shape to review when the next one arrives.
 */
import { type QuotedGroupMessage } from "./reply-context";
import type { SilenceFacts } from "./tagged-silence";
import type { QuotedRef } from "./quoted-message";
import { requestNotHandledAdminReply, requestNotHandledReply } from "./team-ops-engine";
import {
  ADMIN_OPS_APPLY_DEGRADED_PREFIX,
  ADMIN_OPS_HANDLED_BY,
  applyPaymentCredit,
  applyReminder,
  composePaymentAck,
  type AdminOpsApplyDeps,
  type EnginePaymentWrite,
  type EngineReminderWrite,
} from "./admin-ops-engine";
import { compose } from "./pipeline/compose";
import { matchChangeOrFirst } from "./pipeline/multi-route";
import { mergeOneReply } from "./pipeline/clause-peel";
import { actionsNotDoneLine, letsNextActionRun } from "./multi-instruction-reply";
import { decide as decideDefault } from "./pipeline/engine";
import { identifyPeople, personPickerFor } from "./pipeline/identify-batch";
import type { PersonPicker } from "./pipeline/who-is-who";
// Traced: the extractor's facts are kept on the message's AnalyzedMessage
// row (`pipelineTrace`). Identical to `extractForRoute` outside a request.
import { extractForRouteTraced } from "./pipeline/trace";
import { extractorStubFromEnv } from "./pipeline/extractor-stub";
import { anthropicModel, type PipelineModel } from "./pipeline/llm";
import { ADMIN_OPS_ENGINE_ROUTES, stepSevenOwnsRoute } from "./pipeline/route-flags";
import type {
  AdminFacts,
  EngineInput,
  EngineMessage,
  EngineResult,
  Facts,
  Route,
  SquadState,
} from "./pipeline/types";
import { extractorCacheKey, fanOutWarmFirst } from "./pipeline/fan-out";
import { adminVenueCopy } from "./i18n/admin-venue";
import { latestAskFromRecords, retryFactsOf, type LatestAskForRetry } from "./refused-ask-retry";
import type { VenueFromWordsResult } from "./venue-from-words";
import { perSideOf, playerRangeWordsOf } from "./flex-format-rules";
import type { PlayerRangeWords } from "./player-range-words";
import { organisersOnlyKindOfAction, type OrganisersOnlyKind } from "./organisers-only-kind";
import { gamesToComeLines, moveGameWordsOf, type GameToCome, type MoveGameWords } from "./game-move-rules";

export { ADMIN_OPS_APPLY_DEGRADED_PREFIX, ADMIN_OPS_HANDLED_BY };

/** The routes this module can own. From `route-flags.ts`, so the flag
 *  and the owner cannot disagree about the list. */
export const ADMIN_OPS_ROUTES = ADMIN_OPS_ENGINE_ROUTES;

export interface AdminOpsBatchMessage {
  waMessageId: string;
  body: string;
  authorName: string | null;
  senderUserId: string | null;
  senderName: string | null;
  tagged: boolean;
  /** `piMentionsBot` (the Pi's mention flag) — the STRICTER tag test, read only by
   *  the bulk-DM commands. Omitted → the engine derives it from the body.
   *  See `EngineMessage.taggedExplicitly` and `lib/stats-blast.ts`. */
  taggedExplicitly?: boolean;
  /** A WhatsApp reply quoting MatchTime's own post (the Pi's fact). An
   *  organiser's yes to MatchTime's offer to switch a game's size is acted
   *  on with it, as a reply (2026-11-03). */
  repliesToMatchTime?: boolean;
  /** From the router. `undefined` when it never mentioned this id. */
  route: Route | undefined;
  /** Did step 5's gate skip this message? Then this never sees it. */
  gated: boolean;
  /** The message this one is a WhatsApp reply to, whoever wrote it
   *  (quoted-reply context, slice S4). Absent when it is not a reply. */
  reply?: QuotedGroupMessage | null;
  /** The quoted post's id (a fact from WhatsApp): a reply to a partner
   *  club's ask never recruits for this club's own match (2026-10-22). */
  quoted?: QuotedRef | null;
}

/** Why the admin extractor's "other" was not done, for the unified answer
 *  (`dead-end-answer.ts`): the players' group and HQ say the same. */
export const ADMIN_NO_ACTION_WHY = "MatchTime has no action for what it asks: it is none of the things MatchTime does when tagged (its help menu)";

export interface AdminOpsMessageOutcome {
  waMessageId: string;
  route: Route;
  reply: string | null;
  react: string | null;
  /** `AnalyzedMessage.intent`, in the vocabulary the admin log speaks —
   *  and derived from what HAPPENED, never from a model. */
  intent: string;
  /** `AnalyzedMessage.action`. */
  action: string;
  /** Machine reasons, one per rule that fired. Never prose for a regex
   *  to parse — nothing in this codebase parses it. */
  reasoning: string;
  /**
   * An admin asked for a recruit blast in this message. The SAME field
   * `attendance-engine-batch.ts` reports, for the same batch-final pass
   * at `route.ts:2436`. The blast must run after the batch's writes.
   */
  recruitRequest: boolean;
  /** The clamped lookback for that blast, or null for the default of 5.
   *  `inviteRecentPlayers` takes it as its second argument. */
  recruitLookbackMatches: number | null;
  /** That ask named no place to find players (2026-10-28): the route asks
   *  the organiser which, when the club has partner clubs or the pool. */
  recruitSourceUnsaid: boolean;
  /**
   * An admin asked, with an @-tag, for every active member to be DM'd
   * their personal stats link. Same shape as `recruitRequest` and same
   * batch-final pass: this path applies NOTHING, the route performs the
   * blast. It carries no parameters — the recipient list is "every
   * active member with a phone", read from the database by the route,
   * so there is no number here for a model to widen.
   *
   * The gate is `pipeline/engine.ts`'s `stats_blast` branch (admin +
   * an explicit @-mention); this field is what it decided.
   */
  statsBlastRequest: boolean;
  /**
   * An admin asked, with a tag, for the club's partner clubs to be asked
   * for a player (slice S6, 2026-10-21). Same shape and same batch-final
   * pass as `recruitRequest`: this path asks nobody, the route calls
   * `askPartnersFromWords` after every write in the batch has landed.
   * `clubRef` is the club named, as written, or null for every partner.
   */
  partnerAskRequest: { clubRef: string | null; matchId: string | null } | null;
  /**
   * An admin asked, with a tag, for the MatchTime player pool to be asked
   * (local player pool L10). Same batch-final pass as `partnerAskRequest`:
   * the route calls `askPoolFromWords`.
   */
  poolAskRequest: { matchId: string | null } | null;
  /**
   * An admin asked, with a tag, for the people tagged to be DM'd the
   * club's invite (2026-11-09, "@Match Time DM these people"). Same
   * batch-final pass: the route calls `dmNamedPeople` (`named-invite.ts`),
   * which reads who was tagged from WhatsApp's mention data.
   */
  namedInviteRequest: boolean;
  /** A write threw. The caller must not say anything cheerful. */
  writeFailed: boolean;
  /** The reply without "the teams are cleared, tag me to make them
   *  again", for a message whose own teams part then makes them
   *  (several instructions, 2026-11-16). Absent otherwise. */
  replyIfTeamsMade?: string;
  /** The match a size switch changed (2026-11-17): a switch done with
   *  `partOfSeveral` sent the organisers nothing, and the route sends them
   *  that match's list after the batch's claims. Absent otherwise. */
  switchedMatchId?: string;
  /** A dead end (`request_not_handled`): why nothing was done, in plain
   *  words, for the unified answer that replaces the one line
   *  (`dead-end-answer.ts`, 2026-11-18). */
  deadEndWhy?: string;
}

export interface AdminOpsBatchResult {
  ownedIds: Set<string>;
  outcomes: Map<string, AdminOpsMessageOutcome>;
  degradations: string[];
  cost: { usd: number; calls: number; ms: number };
  /** With `applyNow`: the messages read here but not applied, with what the
   *  extractor read of them and the games it was shown, for the pass after
   *  the attendance engine (`preRead`). Absent without `applyNow`. */
  deferred?: AdminOpsPreRead;
}

/**
 * What the admin extractor already read of some messages (Sutton FC,
 * 2026-11-17): the route reads a batch's admin messages before the
 * attendance engine and applies only its match changes there; the rest are
 * applied after the engine from this, never read twice.
 */
export interface AdminOpsPreRead {
  facts: ReadonlyMap<string, Facts>;
  /** The games to come the extractor was shown: a game number it chose is
   *  checked against this same list. */
  games: readonly GameToCome[];
}

export interface AdminOpsBatchDeps extends AdminOpsApplyDeps {
  /** Members who have turned reminder DMs off (`Membership.subReminderDm
   *  = false`). See the carve-out table in the header. */
  reminderMutedUserIds: () => Promise<string[]>;
  /** Injected so tests can drive the whole batch without a key. */
  model?: PipelineModel;
  /** Who the names in the facts are (`who-is-who.ts`). Injected by tests;
   *  otherwise `personPickerFor`. */
  identify?: PersonPicker;
  /** Injected so tests can load a state without a database. */
  loadState?: (orgId: string, now: Date) => Promise<SquadState>;
  /** Injected so a test can prove the write assertion and the
   *  throw-safety without a fabricated rule in the real engine. */
  decide?: (input: EngineInput) => EngineResult;
  /** A tagged cancel or "back on" (2026-10-23). Defaults to
   *  `match-cancel.ts`'s `playersGroupCancelOrRestore`, the one core HQ and
   *  the web page use; injected so tests need no database. */
  cancelOrRestore?: (a: {
    orgId: string;
    lang: string | null;
    mode: "cancel" | "restore";
    dayPhrase: string | null;
    pastGame?: boolean;
    organiser: boolean;
    now: Date;
    /** Every game up to a date, or the break over (2026-12-05). */
    range?: { everyGame: boolean; untilDate: string | null; backFrom: string | null } | null;
  }) => Promise<{ outcome: string; replyText: string | null; react: string | null }>;
  /** "Only Kemal or Hamzah can ask for players." for a player who tagged
   *  MatchTime asking for players (2026-10-28), or for anything else only
   *  an organiser may do, named by `kind` from the extractor's action
   *  (2026-11-08). Defaults to HQ's own `onlyOrganisersLine`; injected so
   *  tests need no database. */
  onlyOrganisersLine?: (orgId: string, lang: string | null, kind: OrganisersOnlyKind) => Promise<string>;
  /** "Try again" (2026-10-28): the organisers' last ask, as stored.
   *  Defaults to `refused-ask-retry.ts`'s interim reader; the stored
   *  refused asks of feat/retry-refused-ask replace it when merged. */
  latestAskForRetry?: LatestAskForRetry;
  /** "Our pitch is Goals Sutton" (2026-10-28). Defaults to
   *  `venue-from-words.ts`; injected so tests need no Google. */
  setVenueFromWords?: (a: {
    orgId: string;
    userId: string;
    words: string | null;
    choice: number | null;
    lang: string | null;
    now: Date;
  }) => Promise<VenueFromWordsResult>;
  /** MatchTime's numbered list of places, logged as its question so the
   *  pick is found (`venue-list-log.ts`). Injected so tests need no DB. */
  recordVenueList?: (a: { orgId: string; words: string; text: string; now: Date }) => Promise<void>;
  /** "Turn off quiet hours" (2026-10-31). Defaults to
   *  `quiet-hours-words.ts`, the settings page's own save core; injected so
   *  tests need no database. */
  applyQuietHoursWords?: (a: {
    orgId: string;
    off: boolean;
    from: string | null;
    to: string | null;
    lang: string | null;
    now: Date;
  }) => Promise<{ outcome: string; replyText: string }>;
  /** "No limit on the squad" (2026-11-17). Defaults to `open-squad-save.ts`,
   *  the settings page's own core; injected so tests need no database. */
  applyOpenSquad?: (a: { orgId: string; on: boolean; actorUserId: string | null; now: Date }) => Promise<{ outcome: string; replyText: string }>;
  /** "We play 12 to 16" (2026-11-03). Defaults to `player-range-words.ts`,
   *  the activities page's own save core; injected so tests need no database. */
  applyPlayerRangeWords?: (a: {
    orgId: string;
    minPlayers: number | null;
    maxPlayers: number | null;
    fullTeams: boolean;
    matchDay: string | null;
    lang: string | null;
  }) => Promise<{ outcome: string; replyText: string }>;
  /** "Make it 8 aside", or an organiser's yes to MatchTime's offer
   *  (2026-11-03). Defaults to `format-switch-words.ts`, the switch page's
   *  own core; injected so tests need no database. */
  applySwitchFormatWords?: (a: {
    orgId: string;
    perSide: number;
    matchDay: string | null;
    actorUserId: string;
    via: string;
    lang: string | null;
    now: Date;
    /** The quoted post, when the message replies to MatchTime's own. */
    quotedId: string | null;
    explicit: boolean;
    /** False: no list queued for the players' group (`partOfSeveral`). */
    groupList?: boolean;
  }) => Promise<{ outcome: string; replyText: string | null; replyIfTeamsMade?: string; matchId?: string }>;
  /** The club's games to come, shown to the admin extractor as GAMES TO
   *  COME (2026-11-10, move_game). Defaults to `game-move-words.ts`;
   *  injected so tests need no database. */
  gamesToCome?: (orgId: string, now: Date) => Promise<GameToCome[]>;
  /** "Move Monday's game to 8:15", "from now on we kick off at 8:15"
   *  (2026-11-10). Defaults to `game-move-words.ts`, the door HQ uses;
   *  injected so tests need no database. */
  applyMoveGameWords?: (a: {
    orgId: string;
    words: MoveGameWords;
    games: readonly GameToCome[];
    lang: string | null;
    now: Date;
  }) => Promise<{ outcome: string; replyText: string }>;
}

function empty(degradations: string[] = []): AdminOpsBatchResult {
  return {
    ownedIds: new Set(),
    outcomes: new Map(),
    degradations,
    cost: { usd: 0, calls: 0, ms: 0 },
  };
}

/** What `runAdminOpsBatch` is called with. */
export interface AdminOpsBatchArgs {
  orgId: string;
  now: Date;
  messages: AdminOpsBatchMessage[];
  history: Array<{ author: string | null; body: string }>;
  enabled: Set<Route>;
  deps: AdminOpsBatchDeps;
  /** Where this batch reports the silences it chose (`tagged-silence.ts`),
   *  so the route does not call them "not understood". Absent: unreported. */
  silence?: SilenceFacts;
  /**
   * Every message here is one part of a message with several instructions
   * (2026-11-16), or a match change done before its batch's attendance
   * claims (2026-11-17): a size switch queues no list of its own for the
   * players' group, because that message's one reply carries the list or
   * the team sheet, built from the database after every part and claim.
   */
  partOfSeveral?: boolean;
  /**
   * SEVERAL MESSAGES IN ONE BATCH (Sutton FC, 2026-11-17). Given each read
   * message's admin action (the extractor's fact), the ids to apply NOW.
   * Every other message read here is not applied and is handed back in
   * `deferred`, with its facts, for the pass after the attendance engine
   * (`pipeline/multi-route.ts`'s `matchChangesFirst` says which). Absent:
   * every message is applied, as always.
   */
  applyNow?: (actions: ReadonlyMap<string, string>) => ReadonlySet<string>;
  /** What an earlier pass of this batch already read (`deferred`): those
   *  messages are not read again, and the games shown are the same. */
  preRead?: AdminOpsPreRead;
  /** Internal (`runAdminOpsBatch`): the messages whose facts here are one
   *  later action of several. An action MatchTime has no handler for here
   *  is then named in the message's one reply, never answered on its own. */
  actionsOfSeveral?: ReadonlySet<string>;
}

/** One pass's result, with what the steps after it need. */
interface AdminOpsPassResult extends AdminOpsBatchResult {
  /** Every action of each message applied in this pass that asked for
   *  more than one (`AdminFacts.then`), in order, the first included. */
  steps?: Map<string, AdminFacts[]>;
  /** The games to come the extractor was shown, for the steps after. */
  games?: readonly GameToCome[];
  /** The club's language, for the line naming a step not done. */
  lang?: string | null;
}

/**
 * SEVERAL ACTIONS IN ONE MESSAGE, CARRIED OUT IN ORDER (Sutton FC,
 * 2026-11-23 14:44: "@Match Time switch to 5aside, then invite local player
 * pool for the remaining slots" switched the game and never asked the pool,
 * and said nothing about it).
 *
 * The admin extractor reports every action a message asks for, in the order
 * asked (`AdminFacts.then`, the model's list; nothing here reads words).
 * The first pass below reads and does each message's FIRST action, exactly
 * as a message with one action always was. Each later action is then done
 * by its own pass over the same code, from what was read (`preRead`, no
 * second extractor call): every gate it has alone (the tag, organiser
 * rights, the engine's own refusals) applies to it, and the state is read
 * again, so it sees what the action before it changed (the pool is asked
 * for the places left at the NEW size; the ask itself runs in the route's
 * batch-final pass, after every write, as every ask does).
 *
 * The message keeps ONE outcome (`mergeActionOutcomes`): one reply, the
 * actions' lines in order, joined by `mergeOneReply`, and one plain line
 * naming any action that did nothing, in the sender's words. A message
 * with one action is exactly one pass, as before.
 */
export async function runAdminOpsBatch(args: AdminOpsBatchArgs): Promise<AdminOpsBatchResult> {
  const first = await runAdminOpsPass(args);
  const { steps, games, lang, ...result } = first;
  if (!steps || steps.size === 0) return result;

  const outcomesById = new Map<string, Array<AdminOpsMessageOutcome | undefined>>();
  for (const id of steps.keys()) outcomesById.set(id, [result.outcomes.get(id)]);
  // A later action runs only on what the ones before it did: once one did
  // not go through (it asked a question back, found no game, threw), the
  // rest of that message is not run, and is named as not done. An "other"
  // neither runs anything nor holds anything back.
  const held = new Set<string>();
  const holdIfNotThrough = (id: string, k: number) => {
    const o = outcomesById.get(id)![k];
    if (steps.get(id)![k].action !== "other" && !nextMayRun(o)) held.add(id);
  };
  for (const id of steps.keys()) holdIfNotThrough(id, 0);
  const longest = Math.max(...[...steps.values()].map((s) => s.length));
  for (let k = 1; k < longest; k++) {
    // Held, or an "other" (nothing to run): no outcome, named as not done.
    for (const [id, s] of steps) if (s.length > k && (held.has(id) || s[k].action === "other")) outcomesById.get(id)!.push(undefined);
    const ids = [...steps].filter(([id, s]) => s.length > k && !held.has(id) && s[k].action !== "other").map(([id]) => id);
    if (ids.length === 0) continue;
    const pass = await runAdminOpsPass({
      ...args,
      messages: args.messages.filter((m) => ids.includes(m.waMessageId)),
      preRead: { facts: new Map(ids.map((id) => [id, steps.get(id)![k]])), games: games ?? [] },
      applyNow: undefined,
      actionsOfSeveral: new Set(ids),
    });
    result.degradations.push(...pass.degradations);
    result.cost = { usd: result.cost.usd + pass.cost.usd, calls: result.cost.calls + pass.cost.calls, ms: result.cost.ms + pass.cost.ms };
    for (const id of ids) {
      outcomesById.get(id)!.push(pass.outcomes.get(id));
      holdIfNotThrough(id, k);
    }
  }

  for (const [id, outcomes] of outcomesById) {
    const m = args.messages.find((x) => x.waMessageId === id)!;
    const merged = mergeActionOutcomes({
      actions: steps.get(id)!,
      outcomes,
      tagged: m.tagged && m.taggedExplicitly === true,
      partOfSeveral: args.partOfSeveral === true,
      lang: lang ?? null,
    });
    if (merged) {
      result.ownedIds.add(id);
      result.outcomes.set(id, merged);
    }
  }
  return result;
}

/**
 * PURE. May the message's next action run after this outcome? When this
 * one went through: its core's code says so (`letsNextActionRun`), it was
 * acted on with a tick (a cancel, a payment, a reminder), or its ask was
 * handed to the batch-final pass. A write that threw, or no outcome at all,
 * holds the rest back.
 */
function nextMayRun(o: AdminOpsMessageOutcome | undefined): boolean {
  if (!o || o.writeFailed) return false;
  return (
    o.react !== null ||
    o.recruitRequest ||
    o.statsBlastRequest ||
    o.partnerAskRequest !== null ||
    o.poolAskRequest !== null ||
    o.namedInviteRequest ||
    letsNextActionRun(o.intent)
  );
}

/** PURE. Did this action's outcome do or say anything? */
function actionDid(o: AdminOpsMessageOutcome | undefined): o is AdminOpsMessageOutcome {
  return (
    !!o &&
    !o.writeFailed &&
    o.intent !== "request_not_handled" &&
    !!(o.reply || o.react || o.recruitRequest || o.statsBlastRequest || o.partnerAskRequest || o.poolAskRequest || o.namedInviteRequest)
  );
}

/**
 * PURE. The ONE outcome of a message whose actions were done one after the
 * other (`runAdminOpsBatch`). Each action that did something says what it
 * says, in order (a line already said is said once); its asks go to the
 * batch-final pass. An action that did nothing (no outcome, a write that
 * threw, or one MatchTime has no action for) is named in one plain line,
 * in the sender's words, when the message really tagged MatchTime (the
 * interaction contract: an untagged message is never told what was not
 * done). An "other" that is one part of a message with several routes is
 * another owner's part (who plays, the teams), never named here. When no
 * action did anything, the first outcome there is stands as it would alone
 * (a dead end stays a dead end), or the message has none.
 */
export function mergeActionOutcomes(p: {
  actions: readonly AdminFacts[];
  outcomes: ReadonlyArray<AdminOpsMessageOutcome | undefined>;
  tagged: boolean;
  partOfSeveral: boolean;
  lang: string | null;
}): AdminOpsMessageOutcome | undefined {
  // An ask after a size switch is for the game the switch changed (review
  // of #629: "make Thursday 5 a side, then ask the pool", the next game a
  // Monday). The engine's ask names the club's next game; it is moved to
  // the switched one. A recruit names no game of its own.
  let switched: string | undefined;
  const aimed = p.outcomes.map((o) => {
    if (!o) return o;
    const out =
      switched && (o.poolAskRequest || o.partnerAskRequest)
        ? {
            ...o,
            ...(o.poolAskRequest ? { poolAskRequest: { ...o.poolAskRequest, matchId: switched } } : {}),
            ...(o.partnerAskRequest ? { partnerAskRequest: { ...o.partnerAskRequest, matchId: switched } } : {}),
          }
        : o;
    if (actionDid(o) && o.switchedMatchId) switched = o.switchedMatchId;
    return out;
  });
  const did = aimed.filter(actionDid);
  if (did.length === 0) return p.outcomes.find((o) => o !== undefined);
  const notDone = p.actions.filter((a, i) => !actionDid(p.outcomes[i]) && !(p.partOfSeveral && a.action === "other"));
  const join = (pick: (o: AdminOpsMessageOutcome) => string | null): string | null =>
    did.reduce<string | null>((text, o) => {
      const line = pick(o);
      return line && (text ?? "").includes(line.trim()) ? text : mergeOneReply(text, line);
    }, null);
  const notDoneLine = p.tagged ? actionsNotDoneLine(notDone.map((a) => a.words), p.lang) : null;
  const reply = mergeOneReply(join((o) => o.reply), notDoneLine);
  const teamsMade = did.some((o) => o.replyIfTeamsMade !== undefined)
    ? mergeOneReply(join((o) => o.replyIfTeamsMade ?? o.reply), notDoneLine)
    : null;
  const first = did[0];
  const switchedId = did.find((o) => o.switchedMatchId)?.switchedMatchId;
  return {
    waMessageId: first.waMessageId,
    route: first.route,
    reply,
    react: did.find((o) => o.react)?.react ?? null,
    intent: [...did.map((o) => o.intent), ...(notDoneLine ? ["part-not-done"] : [])].join("+"),
    action: did.map((o) => o.action).join("+"),
    reasoning: p.outcomes
      .map((o, i) => `[action ${i + 1}: ${p.actions[i]?.action ?? "?"}] ${o?.reasoning ?? "nothing done"}`)
      .join(" | "),
    recruitRequest: did.some((o) => o.recruitRequest),
    recruitLookbackMatches: did.find((o) => o.recruitRequest)?.recruitLookbackMatches ?? null,
    recruitSourceUnsaid: did.some((o) => o.recruitSourceUnsaid),
    statsBlastRequest: did.some((o) => o.statsBlastRequest),
    partnerAskRequest: did.find((o) => o.partnerAskRequest)?.partnerAskRequest ?? null,
    poolAskRequest: did.find((o) => o.poolAskRequest)?.poolAskRequest ?? null,
    namedInviteRequest: did.some((o) => o.namedInviteRequest),
    writeFailed: false,
    ...(teamsMade ? { replyIfTeamsMade: teamsMade } : {}),
    ...(switchedId ? { switchedMatchId: switchedId } : {}),
  };
}

async function runAdminOpsPass(args: AdminOpsBatchArgs): Promise<AdminOpsPassResult> {
  const { orgId, now, messages, history, enabled, deps } = args;
  const t0 = Date.now();

  // ── Ownership, part 1: everything knowable without a model ─────────
  let candidates = messages.filter(
    (m) => !m.gated && stepSevenOwnsRoute(m.route, enabled, ADMIN_OPS_ROUTES),
  );
  if (candidates.length === 0) return empty();

  const degradations: string[] = [];

  let state: SquadState;
  try {
    state = deps.loadState
      ? await deps.loadState(orgId, now)
      : await (await import("./pipeline/load-state")).loadSquadState(orgId, now);
  } catch (err) {
    const detail = `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} state load failed (${
      err instanceof Error ? err.message : String(err)
    }); nobody handles these messages — they go silent and onto this note`;
    console.error("[admin-ops-engine] state load failed:", err);
    return empty([detail]);
  }

  let muted: Set<string>;
  try {
    muted = new Set(await deps.reminderMutedUserIds());
  } catch (err) {
    // The opt-out is a promise MatchTime made to a player who asked it
    // to stop messaging them. A lookup that failed is not permission to
    // DM them anyway, so own nothing.
    //
    // It used to add "and let the analyzer, which does its own lookup,
    // decide". §10 step 8 deleted the analyzer and its lookup with it,
    // so this is now the only decision: no reminder is set, nobody is
    // DM'd, and an admin is told on the note. The promise is still kept
    // — which was always the point of the branch — but nothing else
    // happens either.
    const detail = `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} the reminder opt-out lookup failed (${
      err instanceof Error ? err.message : String(err)
    }); nobody handles these messages — they go silent and onto this note`;
    console.error("[admin-ops-engine] opt-out lookup failed:", err);
    return empty([detail]);
  }

  // ── Stage 2: extractors: the cache warmed first, then in parallel ──
  // (`pipeline/fan-out.ts`: one call per cacheable prompt runs alone so
  // the rest READ the prompt cache rather than all writing it)
  const model = deps.model ?? extractorStubFromEnv() ?? anthropicModel();
  const lastBotPost =
    [...history].reverse().find((h) => (h.author ?? "").toLowerCase() === "matchtime")?.body ??
    state.lastBotPost ??
    null;
  state = { ...state, lastBotPost };
  // The club's games to come (2026-11-10, move_game): shown to the model,
  // numbered, and its game number checked against this same list. A failed
  // read shows "none", so no game can be named and nothing is moved.
  const gamesShown: readonly GameToCome[] = args.preRead
    ? args.preRead.games
    : (await (deps.gamesToCome ?? (async (o: string, n: Date) => (await import("./game-move-words")).loadGamesToCome(o, n)))(orgId, now).catch(
      (err: unknown) => {
        console.error("[admin-ops-engine] reading the games to come failed:", err instanceof Error ? err.message : "failed");
        return null;
      },
    )) ?? [];
  const gameLines = gamesToComeLines(gamesShown);

  let cost = { usd: 0, calls: 0, ms: 0 };
  const factsById = new Map<string, Facts>();
  // Read once (2026-11-17): what an earlier pass of this batch read is used
  // as read, with no second extractor call.
  for (const m of candidates) {
    const read = args.preRead?.facts.get(m.waMessageId);
    if (read) factsById.set(m.waMessageId, read);
  }
  await fanOutWarmFirst(
    candidates.filter((m) => !factsById.has(m.waMessageId)),
    (m) => extractorCacheKey(m.route as Route),
    async (m) => {
      const res = await extractForRouteTraced("admin_ops", model, m.route as Route, {
        id: m.waMessageId,
        body: m.body,
        authorName: m.authorName,
        tagged: m.tagged,
        history,
        lastBotPost,
        reply: m.reply ?? null,
        games: gameLines,
        now,
      });
      for (const d of res.degradations) {
        degradations.push(`extractor ${m.waMessageId}: ${d.detail}`);
      }
      if (res.usage) {
        cost = {
          usd: cost.usd + (res.usage.costUsd ?? 0),
          calls: cost.calls + 1,
          ms: Math.max(cost.ms, res.usage.ms),
        };
      }
      const failure = res.degradations.find((d) => /failed|could not be parsed/i.test(d.detail));
      if (failure) {
        // ONE attempt: `extractors.ts` retries the four attendance
        // routes and not this one. Until §10 step 8 this line said
        // "handing this message back to the analyzer" — it named a
        // deleted function, and it told an operator reading the DM that
        // the message was safe at the moment it was lost.
        degradations.push(
          `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${m.waMessageId}: ${failure.detail} — ` +
            `nobody handles this message: no reply in the group, and it is on this note`,
        );
        args.silence?.readFailed.add(m.waMessageId);
        return;
      }
      factsById.set(m.waMessageId, res.facts);
    },
  );

  // ── Applied now, or after the attendance engine (2026-11-17) ───────
  // Only what `applyNow` names goes on below; every other message read is
  // handed back with its facts. A message whose read failed is not: it was
  // reported above, once, and nothing would read it differently later.
  let deferred: AdminOpsPreRead | undefined;
  if (args.applyNow) {
    const actions = new Map<string, string>();
    for (const m of candidates) {
      const f = factsById.get(m.waMessageId);
      // Several actions (review of #629): a match change anywhere among
      // them makes the message a match change for the batch's order.
      if (f?.kind === "admin") actions.set(m.waMessageId, matchChangeOrFirst([f, ...(f.then ?? [])].map((a) => a.action)));
    }
    const now_ = args.applyNow(actions);
    const later = candidates.filter((m) => factsById.has(m.waMessageId) && !now_.has(m.waMessageId));
    deferred = { facts: new Map(later.map((m) => [m.waMessageId, factsById.get(m.waMessageId)!])), games: gamesShown };
    for (const m of later) factsById.delete(m.waMessageId);
    candidates = candidates.filter((m) => now_.has(m.waMessageId));
  }

  // ── Several actions (2026-11-23): what the steps after this pass do ─
  // Each message applied here whose facts list more than one action; the
  // first is done below, the rest by `runAdminOpsBatch`, in order.
  const steps = new Map<string, AdminFacts[]>();
  for (const m of candidates) {
    const f = factsById.get(m.waMessageId);
    if (f?.kind === "admin" && (f.then?.length ?? 0) > 0) {
      const { then, ...firstAction } = f;
      steps.set(m.waMessageId, [firstAction, ...(then ?? [])]);
      factsById.set(m.waMessageId, firstAction);
    }
  }

  // ── The payment target, decided once, before anything is owned ─────
  //
  // EXACTLY the shipped selector (`route.ts:3801-3803`): the most recent
  // genuinely COMPLETED, non-historical match. `SquadState.completedMatch`
  // is now WIDER than that — it also holds a match that has been played
  // but never scored — because the `score` route needs it to be. Money
  // does not: crediting a payment against a match nobody has recorded a
  // result for, or against a seeded backfill row, is not a shape this
  // owns.
  //
  // WHAT HAPPENS WHEN THE TWO DISAGREE, corrected 2026-09-06. This used
  // to end: "the analyzer keeps the message and its own query picks the
  // older COMPLETED match, exactly as today." §10 step 8 deleted the
  // analyzer AND its query. Nobody picks the older match: the payment is
  // not credited, the group is told nothing, and the admin gets a line
  // on the operator DM naming the message and the reason. The
  // conservative choice is unchanged and still right — money credited
  // against the wrong match is the failure §13 calls unrecoverable — but
  // it is now paid for in uncredited payments rather than in one
  // analyzer call, and this is real money on Sutton FC.
  const completed = state.completedMatch;
  const paymentMatchId =
    completed && completed.status === "COMPLETED" && !completed.isHistorical
      ? completed.id
      : null;

  // ── Ownership, part 2: shapes only visible after extraction ────────
  //
  // ON THE `continue`s. Three defects in one week came from a terminal
  // `continue` silently skipping every guard below it, so, explicitly:
  // the ONLY effect of a full pass through this loop body is
  // `ownedIds.add(...)`. There is no write, no send, no state mutation
  // and no later guard inside it, so a `continue` can skip exactly one
  // thing — ownership — which is the intent. Everything a skipped
  // message still needs happens OUTSIDE the loop: it reaches `decide()`
  // with `facts: {kind:"none"}` (so `assertCoverage` still sees one
  // outcome per input id and the window is intact for its neighbours),
  // it gets no entry in `outcomes` (so the analyze route finds no owner
  // and records it as unowned — silence plus the operator note, since
  // §10 step 8 deleted the verdict it used to leave alone), and its
  // reason is already in `degradations` before the `continue` runs.
  // "Try again" (2026-10-28): the organisers' last ask, read ONCE, before
  // the loop, and only when a message in the batch asks for it. A failed
  // read is "nothing to repeat": never a guess at what was meant.
  const wantsRetry = candidates.some((m) => {
    const f = factsById.get(m.waMessageId);
    return (
      f?.kind === "admin" &&
      f.action === "retry_ask" &&
      m.tagged &&
      (m.taggedExplicitly === true) &&
      state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin)
    );
  });
  const askAgain = wantsRetry
    ? retryFactsOf(
        await (deps.latestAskForRetry ?? latestAskFromRecords)({ orgId, where: "group", now }).catch((err) => {
          console.error("[admin-ops-engine] reading the last ask failed:", err instanceof Error ? err.message : "failed");
          return null;
        }),
        now,
      )
    : null;

  const ownedIds = new Set<string>();
  /** Tagged `other`: answered in one line, outside the engine. */
  const unhandled = new Set<string>();
  /** Tagged cancel / back on: done outside the engine, after this loop. */
  const cancelAsks = new Map<
    string,
    { mode: "cancel" | "restore"; dayPhrase: string | null; pastGame: boolean; range: { everyGame: boolean; untilDate: string | null; backFrom: string | null } | null }
  >();
  // A player who is not an owner or admin tagging MatchTime for players
  // (2026-10-28): the one line naming who can, as HQ says it. Nothing asked.
  const recruitNotOrganiser = new Map<string, string>();
  /** "Our pitch is Goals Sutton": looked up and set after this loop. */
  const venueAsks = new Map<string, { words: string | null; choice: number | null }>();
  /** season_break (2026-10-29): an organiser's months off, or back on. */
  const breakAsks = new Map<string, { breakMonths: string[]; playMonths: string[] }>();
  /** quiet_hours (2026-10-31): an organiser's quiet hours off, on, or new times. */
  const quietAsks = new Map<string, { off: boolean; from: string | null; to: string | null }>();
  /** player_numbers (2026-11-03): an organiser's fewest and most players. */
  const rangeAsks = new Map<string, PlayerRangeWords>();
  /** open_squad (2026-11-17): an organiser's squad limit off, or back on. */
  const openSquadAsks = new Map<string, { on: boolean; actorUserId: string | null }>();
  /** switch_format (2026-11-03): an organiser's one game to another size. */
  const switchAsks = new Map<string, { perSide: number; matchDay: string | null; actorUserId: string; quotedId: string | null; explicit: boolean }>();
  /** move_game (2026-11-10): an organiser's game to another day or time. */
  const moveAsks = new Map<string, MoveGameWords>();
  /** "Try again" with nothing stored to repeat: one short line. */
  const nothingToRetry = new Set<string>();
  /** "Try again" acted on as the stored ask (for the reasoning row). */
  const retried = new Set<string>();
  for (const m of candidates) {
    let facts = factsById.get(m.waMessageId);
    if (!facts) continue; // extraction failed; already reported above.
    // NAMED `hand` FOR A HAND-BACK IT NO LONGER PERFORMS. The name is
    // kept because every call site below reads `hand("why")`, and
    // renaming a helper inside a documentation-correction pass is how
    // such a pass acquires a bug. The SENTENCE is corrected: an operator
    // reads it on their phone, and "handing this message back to the
    // analyzer" named a function deleted in §10 step 8.
    const hand = (why: string) =>
      degradations.push(
        `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${m.waMessageId}: ${why} — ` +
          `nobody handles this message: no reply in the group, and it is on this note`,
      );

    if (facts.kind !== "admin") {
      hand(`the admin extractor returned "${facts.kind}" facts`);
      continue;
    }

    // Cancelling a match, or putting it back on (2026-10-23, Kemal): only
    // with an explicit tag, and then `playersGroupCancelOrRestore` decides
    // (an owner or admin of a club with no admin group does it here; a club
    // with one is pointed there). Outside the engine, like `unhandled`.
    // Untagged, it is the players talking: nothing done, nothing said.
    if (facts.action === "cancel_match" || facts.action === "restore_match") {
      if (m.tagged && (m.taggedExplicitly === true)) {
        cancelAsks.set(m.waMessageId, {
          mode: facts.action === "cancel_match" ? "cancel" : "restore",
          dayPhrase: facts.matchDay?.trim() || null,
          pastGame: facts.pastGame === true,
          // Every game up to a date (2026-12-05, cancel-until.ts).
          range: facts.everyGame ? { everyGame: true, untilDate: facts.untilDate ?? null, backFrom: facts.backFrom ?? null } : null,
        });
      } else {
        hand(`${facts.action} without an explicit MatchTime tag`);
      }
      continue;
    }

    // Setting the pitch, or "try again" after a refusal (2026-10-28, Kemal:
    // every admin feature by WhatsApp, an owner or admin only). Only with an
    // explicit tag: untagged it is the players talking, nothing done or said.
    // A tagged player hears who can. "Try again" becomes the organisers'
    // stored ask, and goes on below exactly as that ask did; with nothing
    // to repeat it is one short line.
    // A season break (2026-10-29, Kemal: every admin feature by tagging):
    // "no football in December", "we're back mid January". Only with an
    // explicit tag and from an organiser, as the pitch is.
    // Quiet hours (2026-10-31, MT Test: "@Match Time turn off quiet hours
    // now" got "I can't change that by message"): the same gates.
    // A game's fewest and most players (2026-11-03, the Vets play 6, 7 or 8
    // a side): the same gates.
    // A game's day or time (2026-11-10, "@Match Time move Monday's game to
    // 8:15"): the same gates, through the door HQ uses.
    // The squad limit off, or back (2026-11-17, the Vets): the same gates.
    if (
      facts.action === "season_break" ||
      facts.action === "quiet_hours" ||
      facts.action === "player_numbers" ||
      facts.action === "move_game" ||
      facts.action === "open_squad"
    ) {
      if (!(m.tagged && (m.taggedExplicitly === true))) {
        hand(`${facts.action} without an explicit MatchTime tag`);
        continue;
      }
      if (!state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin)) {
        recruitNotOrganiser.set(m.waMessageId, facts.action);
        continue;
      }
      if (facts.action === "quiet_hours") {
        quietAsks.set(m.waMessageId, { off: facts.quietOff === true, from: facts.quietFrom ?? null, to: facts.quietTo ?? null });
      } else if (facts.action === "player_numbers") {
        rangeAsks.set(m.waMessageId, playerRangeWordsOf(facts));
      } else if (facts.action === "open_squad") {
        openSquadAsks.set(m.waMessageId, { on: facts.openSquadOff !== true, actorUserId: m.senderUserId ?? null });
      } else if (facts.action === "move_game") {
        moveAsks.set(m.waMessageId, moveGameWordsOf(facts));
      } else {
        breakAsks.set(m.waMessageId, { breakMonths: facts.breakMonths ?? [], playMonths: facts.playMonths ?? [] });
      }
      continue;
    }

    // One game to another size (2026-11-03): an organiser's, with an
    // explicit tag, or as a reply to MatchTime's own post. A reply is acted
    // on only when the post it quotes is one of MatchTime's suggestions to
    // go up a size, and then for THAT match and size (review of #517,
    // `format-switch-words.ts`). Anybody else's yes is the players talking:
    // nothing done, nothing said. A tagged player hears who can.
    if (facts.action === "switch_format") {
      const organiser = state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin);
      const explicit = m.tagged && m.taggedExplicitly === true;
      const quotedId = m.quoted?.fromMatchTime === true || m.repliesToMatchTime === true ? (m.quoted?.id ?? null) : null;
      if (!explicit && !(organiser && quotedId)) {
        hand(`switch_format without an explicit MatchTime tag${organiser ? " or a reply to MatchTime's suggestion" : " from someone who is not an organiser"}`);
        continue;
      }
      if (!organiser) {
        recruitNotOrganiser.set(m.waMessageId, facts.action);
        continue;
      }
      switchAsks.set(m.waMessageId, { perSide: perSideOf(facts), matchDay: facts.matchDay?.trim() || null, actorUserId: m.senderUserId!, quotedId, explicit });
      continue;
    }

    if (facts.action === "set_venue" || facts.action === "retry_ask") {
      if (!(m.tagged && (m.taggedExplicitly === true))) {
        hand(`${facts.action} without an explicit MatchTime tag`);
        continue;
      }
      if (!state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin)) {
        recruitNotOrganiser.set(m.waMessageId, facts.action);
        continue;
      }
      if (facts.action === "set_venue") {
        venueAsks.set(m.waMessageId, { words: facts.venueName ?? null, choice: facts.venueChoice ?? null });
        continue;
      }
      if (!askAgain) {
        nothingToRetry.add(m.waMessageId);
        continue;
      }
      facts = askAgain;
      factsById.set(m.waMessageId, askAgain);
      retried.add(m.waMessageId);
    }

    // Players asked for by someone who is not an owner or admin of the
    // club, with an explicit tag (2026-10-28): every admin feature acts
    // only for an organiser, and a tagged player hears who can. Untagged it
    // is the players' chat: the engine's own refusal, silent.
    if (
      facts.action === "recruit" &&
      m.tagged &&
      (m.taggedExplicitly === true) &&
      !state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin)
    ) {
      recruitNotOrganiser.set(m.waMessageId, "recruit");
      continue;
    }

    // A free place (2026-10-16, `fee_waiver`) is given in the organisers'
    // group only (`admin-group-understand.ts` → `fee-waiver.ts`); in the
    // players' group it is answered exactly as `other` is. So is what a
    // monthly regular covers (2026-11-16, `month_coverage`): HQ and the
    // months page change it (`month-coverage-words.ts`).
    if (facts.action === "other" || facts.action === "fee_waiver" || facts.action === "month_coverage") {
      // This used to read: "The mega-prompt still models admin intents
      // this route does not: `show_teams_request` phrasings that land
      // here, stats asks, and anything §14.3 calls 'the least designed
      // part of this document'. A silent shrug is the failure this
      // design exists to remove."
      //
      // §10 step 8 deleted the mega-prompt, so nothing models them and
      // the shrug is what happens — with the operator note as the thin
      // thing separating it from §9's signature failure. `other` is the
      // widest hole this file has, and it is deliberately a wide hole
      // rather than a guess.
      //
      // CHANGED 2026-09-29: A TAGGED `other` IS ANSWERED IN ONE LINE.
      // "@Match Time delete these teams, early to form them, there is
      // still 5 days" (Sutton FC, 24 Sep 22:52 BST) landed here and the
      // admin heard nothing while the early teams stood. Kemal: never
      // fail silently. The note line is still written (the operator
      // still learns what was not modelled); the group now hears
      // "Sorry, I can't do that one yet." An UNTAGGED `other` stays
      // silent: the interaction contract does not answer banter.
      // The STRICT tag (`piMentionsBot` (the Pi's mention flag)), not the loose
      // one: "rate the players via the link from Matchtime DM'ed to you"
      // (2026-09-10) names MatchTime without addressing it, and must not
      // be answered with "I can't do that".
      //
      // ONE ACTION OF SEVERAL (review of #629): not answered on its own and
      // not on the note; the message's one reply names it as not done
      // (`mergeActionOutcomes`).
      if (steps.has(m.waMessageId) || args.actionsOfSeveral?.has(m.waMessageId)) continue;
      if (m.tagged && (m.taggedExplicitly === true)) {
        degradations.push(
          `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${m.waMessageId}: admin action "other" has no ` +
            `deterministic handler on this path — the group was told in one line that it cannot be done`,
        );
        unhandled.add(m.waMessageId);
      } else {
        hand("admin action \"other\" has no deterministic handler on this path");
      }
      continue;
    }

    if (facts.action === "bulk_payment") {
      if (!state.features.paymentTracking) {
        // The org-level kill switch (`route.ts:3779-3786`). The bot is
        // silent either way, which is the club's own choice.
        //
        // It used to add that "going through the analyzer keeps the
        // `AnalyzedMessage` trail identical to today's". Since §10 step
        // 8 the row is written by `route.ts`'s "NOBODY OWNED IT" branch instead, tagged
        // `ignored` with `no owner: route=admin_ops` and this reason
        // appended — a different row, same question answerable from it.
        hand("payment tracking is off for this org");
        continue;
      }
      if (!paymentMatchId) {
        hand(
          `no genuinely COMPLETED, non-historical match to credit against ` +
            `(last played: ${completed ? `${completed.id} (${completed.status})` : "none"})`,
        );
        continue;
      }
    }

    if (facts.action === "reminder" && m.senderUserId && muted.has(m.senderUserId)) {
      // The per-category opt-out (`route.ts:3955-3967`). The player
      // asked MatchTime to stop DMing them, so no DM is queued — and
      // that half of the behaviour is intact and is the half that
      // matters legally.
      //
      // WHAT IS LOST, PLAINLY. The shipped path "answers that out loud
      // with a 🔕 rather than swallowing the request", and this comment
      // used to justify declining on the grounds that "that sentence
      // lives in the analyzer; a second wording of it here is how two
      // bots start disagreeing in one group". §10 step 8 deleted the
      // analyzer, so the 🔕 sentence is not sent by anybody: the player
      // asks for a reminder and MatchTime says nothing at all. The
      // no-second-wording argument is still right; the price is now a
      // confused player rather than one analyzer call. See the header
      // for why the fix is its own PR.
      hand("the sender has muted reminder DMs (subReminderDm=false)");
      continue;
    }

    ownedIds.add(m.waMessageId);
  }

  // ── Cancel / back on, through the one core (2026-10-23) ────────────
  // Independent of the engine and of every other write in the batch, so
  // done here and reported on EVERY path below (see `finish`).
  const cancelOutcomes: AdminOpsMessageOutcome[] = [];
  for (const [id, ask] of cancelAsks) {
    const m = messages.find((x) => x.waMessageId === id)!;
    const organiser = state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin);
    const doCancel =
      deps.cancelOrRestore ?? (async (a) => (await import("./match-cancel")).playersGroupCancelOrRestore(a));
    const base = {
      waMessageId: id,
      route: m.route as Route,
      recruitRequest: false,
      recruitLookbackMatches: null,
      recruitSourceUnsaid: false,
      statsBlastRequest: false,
      partnerAskRequest: null,
      poolAskRequest: null,
      namedInviteRequest: false,
    };
    const action = ask.mode === "cancel" ? "cancel_match" : "restore_match";
    try {
      const r = await doCancel({ orgId, lang: state.features.language, mode: ask.mode, dayPhrase: ask.dayPhrase, pastGame: ask.pastGame, organiser, now, ...(ask.range ? { range: ask.range } : {}) });
      const done = r.react !== null && r.replyText === null;
      cancelOutcomes.push({
        ...base,
        reply: r.replyText,
        react: r.react,
        intent: r.outcome,
        action: done ? action : r.replyText ? "reply" : "none",
        reasoning: `${ADMIN_OPS_HANDLED_BY} (${m.route}): ${action} (${organiser ? "organiser" : "not an organiser"}): ${r.outcome}`,
        writeFailed: false,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: ${action} threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: ${action} threw (${detail}); nothing was said`);
      cancelOutcomes.push({
        ...base,
        reply: null,
        react: null,
        intent: "noise",
        action: "none",
        reasoning: `${ADMIN_OPS_HANDLED_BY} (${m.route}): ${action} threw (${detail}); the write FAILED and nothing was said`,
        writeFailed: true,
      });
    }
  }

  for (const [id, what] of recruitNotOrganiser) {
    const m = messages.find((x) => x.waMessageId === id)!;
    const line =
      deps.onlyOrganisersLine ??
      (async (o: string, l: string | null, k: OrganisersOnlyKind) => (await import("./admin-group-understand")).onlyOrganisersLine(o, l, k));
    // `what` is the extractor's action, so the line names what was asked
    // ("ask for players" for the 2026-11-08 Monday night vets request).
    const reply = await line(orgId, state.features.language, organisersOnlyKindOfAction(what)).catch(() => null);
    cancelOutcomes.push({
      waMessageId: id,
      route: m.route as Route,
      reply,
      react: null,
      intent: "organisers_only",
      action: reply ? "reply" : "none",
      reasoning: `${ADMIN_OPS_HANDLED_BY} (${m.route}): ${what} asked by someone who is not an organiser: the one line naming who can`,
      recruitRequest: false,
      recruitLookbackMatches: null,
      recruitSourceUnsaid: false,
      statsBlastRequest: false,
      partnerAskRequest: null,
      poolAskRequest: null,
      namedInviteRequest: false,
      writeFailed: false,
    });
  }

  // ── The pitch, set from words (2026-10-28) ─────────────────────────
  // Independent of the engine, like the cancels. The last one in the batch
  // only would be the same thing; each is answered, in order.
  const replyOnly = (id: string, reply: string | null, intent: string, reasoning: string, writeFailed = false): AdminOpsMessageOutcome => ({
    waMessageId: id,
    route: messages.find((x) => x.waMessageId === id)!.route as Route,
    reply,
    react: null,
    intent,
    action: reply ? "reply" : "none",
    reasoning: `${ADMIN_OPS_HANDLED_BY} (admin_ops): ${reasoning}`,
    recruitRequest: false,
    recruitLookbackMatches: null,
    recruitSourceUnsaid: false,
    statsBlastRequest: false,
    partnerAskRequest: null,
    poolAskRequest: null,
    namedInviteRequest: false,
    writeFailed,
  });
  for (const [id, ask] of venueAsks) {
    const m = messages.find((x) => x.waMessageId === id)!;
    const setVenue = deps.setVenueFromWords ?? (async (a) => (await import("./venue-from-words")).setVenueFromWords(a));
    try {
      const r = await setVenue({ orgId, userId: m.senderUserId!, words: ask.words, choice: ask.choice, lang: state.features.language, now });
      // A pool ask refused for want of a venue is asked again by the venue
      // write itself (`setClubVenueToPlace` -> `retryAsksAwaitingVenue`, #445).
      if (r.outcome === "venue-which" && ask.words) {
        const record = deps.recordVenueList ?? (async (a) => (await import("./venue-list-log")).recordVenueList(a));
        await record({ orgId, words: ask.words, text: r.replyText, now }).catch(() => undefined);
      }
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `set_venue by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: set_venue threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: set_venue threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `set_venue threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, ask] of breakAsks) {
    try {
      const { applySeasonBreakWords } = await import("./season-break-words");
      const r = await applySeasonBreakWords({ orgId, ...ask, lang: state.features.language, now });
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `season_break by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: season_break threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: season_break threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `season_break threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, ask] of openSquadAsks) {
    try {
      const apply = deps.applyOpenSquad ?? (async (a) => (await import("./open-squad-save")).setOpenSquad(a));
      const r = await apply({ orgId, ...ask, now });
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `open_squad by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: open_squad threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: open_squad threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `open_squad threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, ask] of quietAsks) {
    try {
      const apply = deps.applyQuietHoursWords ?? (async (a) => (await import("./quiet-hours-words")).applyQuietHoursWords(a));
      const r = await apply({ orgId, ...ask, lang: state.features.language, now });
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `quiet_hours by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: quiet_hours threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: quiet_hours threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `quiet_hours threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, ask] of rangeAsks) {
    try {
      const apply = deps.applyPlayerRangeWords ?? (async (a) => (await import("./player-range-words")).applyPlayerRangeWords(a));
      const r = await apply({ orgId, ...ask, lang: state.features.language });
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `player_numbers by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: player_numbers threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: player_numbers threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `player_numbers threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, ask] of switchAsks) {
    try {
      const apply = deps.applySwitchFormatWords ?? (async (a) => (await import("./format-switch-words")).applySwitchFormatWords(a));
      const r = await apply({ orgId, ...ask, via: "whatsapp", lang: state.features.language, now, ...(args.partOfSeveral ? { groupList: false } : {}) });
      const o = replyOnly(id, r.replyText, r.outcome, `switch_format by an organiser: ${r.outcome}${args.partOfSeveral ? "; done with other parts or claims, no list of its own" : ""}`);
      cancelOutcomes.push({
        ...o,
        ...(r.replyIfTeamsMade ? { replyIfTeamsMade: r.replyIfTeamsMade } : {}),
        ...(r.matchId && r.outcome.startsWith("format-switched") ? { switchedMatchId: r.matchId } : {}),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: switch_format threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: switch_format threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `switch_format threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const [id, words] of moveAsks) {
    try {
      const apply = deps.applyMoveGameWords ?? (async (a) => (await import("./game-move-words")).applyMoveGameWords(a));
      const r = await apply({ orgId, words, games: gamesShown, lang: state.features.language, now });
      cancelOutcomes.push(replyOnly(id, r.replyText, r.outcome, `move_game by an organiser: ${r.outcome}`));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[admin-ops-engine] ${id}: move_game threw:`, err);
      degradations.push(`${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${id}: move_game threw (${detail}); nothing was said`);
      cancelOutcomes.push(replyOnly(id, null, "noise", `move_game threw (${detail}); the write FAILED and nothing was said`, true));
    }
  }
  for (const id of nothingToRetry) {
    cancelOutcomes.push(replyOnly(id, adminVenueCopy(state.features.language).nothingToRetry, "retry_nothing", "retry_ask with no stored ask to repeat: one short line"));
  }

  /** Adds the one-line answers for tagged `other`s, and the cancels, to
   *  whatever the rest of this function returns, on EVERY path below:
   *  they depend on nothing the engine or the apply layer does. */
  const finish = (r: AdminOpsBatchResult): AdminOpsPassResult => {
    if (deferred) r.deferred = deferred;
    const pass: AdminOpsPassResult = r;
    if (steps.size > 0) Object.assign(pass, { steps, games: gamesShown, lang: state.features.language ?? null });
    for (const o of cancelOutcomes) {
      r.ownedIds.add(o.waMessageId);
      r.outcomes.set(o.waMessageId, o);
    }
    for (const id of unhandled) {
      const m = messages.find((x) => x.waMessageId === id)!;
      r.ownedIds.add(id);
      r.outcomes.set(id, {
        waMessageId: id,
        route: m.route as Route,
        // An admin is pointed at the admin page (2026-09-30); a player
        // keeps the one line. Same verdict, no extra model call.
        reply: state.roster.some((r) => r.userId === m.senderUserId && r.isAdmin)
          ? requestNotHandledAdminReply(state.features.language)
          : requestNotHandledReply(state.features.language),
        react: null,
        // A dead end (`dead-end-answer.ts`): the analyze route hands it to
        // the unified answer, and this line is only its fallback
        // (2026-11-17), told why (2026-11-18).
        intent: "request_not_handled",
        deadEndWhy: ADMIN_NO_ACTION_WHY,
        action: "reply",
        reasoning:
          `${ADMIN_OPS_HANDLED_BY} (${m.route}): admin action "other" has no handler; ` +
          `said so in one line rather than going silent`,
        recruitRequest: false,
        recruitLookbackMatches: null,
        recruitSourceUnsaid: false,
        statsBlastRequest: false,
        partnerAskRequest: null,
        poolAskRequest: null,
        namedInviteRequest: false,
        writeFailed: false,
      });
    }
    return pass;
  };
  if (ownedIds.size === 0) return finish({ ...empty(degradations), cost: { ...cost, ms: Date.now() - t0 } });

  // ── Stage 3: the engine, over the WHOLE window ─────────────────────
  const engineMessages: EngineMessage[] = messages.map((m) => ({
    id: m.waMessageId,
    body: m.body,
    senderUserId: m.senderUserId,
    senderName: m.senderName ?? m.authorName,
    tagged: m.tagged,
    ...(m.taggedExplicitly === undefined ? {} : { taggedExplicitly: m.taggedExplicitly }),
    ...(m.quoted ? { quoted: m.quoted } : {}),
    route: m.route ?? "none",
    facts: ownedIds.has(m.waMessageId)
      ? (factsById.get(m.waMessageId) ?? { kind: "none" })
      : { kind: "none" },
    degraded: null,
  }));

  // Who the names in the facts are (a payment's payer and who it covers):
  // the model's picks from the club's members, one call (`who-is-who.ts`).
  const identified = await identifyPeople({
    picker: personPickerFor({ identify: deps.identify, model }),
    messages: engineMessages,
    roster: state.roster,
    where: "the players' group",
  });
  if (identified.calls > 0) cost = { usd: cost.usd + identified.costUsd, calls: cost.calls + identified.calls, ms: cost.ms };
  degradations.push(...identified.degradations);

  let result: EngineResult;
  try {
    result = (deps.decide ?? decideDefault)({ messages: identified.messages, state, now });
  } catch (err) {
    // No retry: `decide()` is pure over `{messages, state, now}`, so the
    // same input throws the same way. (It used to be safe to be terse
    // here because the analyzer picked the batch up; since §10 step 8
    // this is the end of the line for every `admin_ops` message in the
    // window.)
    const detail = `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} the engine threw (${
      err instanceof Error ? err.message : String(err)
    }); nobody handles these messages — they go silent and onto this note`;
    console.error("[admin-ops-engine] the engine threw:", err);
    return finish(empty([...degradations, detail]));
  }
  for (const d of result.degradations) {
    degradations.push(`[${d.stage}${d.messageId ? ` ${d.messageId}` : ""}] ${d.detail}`);
  }

  // ── THE WRITE ASSERTION ────────────────────────────────────────────
  //
  // This path applies exactly three kinds and refuses the batch over
  // anything else. A write it does not understand would have no
  // authorisation pass and nowhere to land, and it would be LOST rather
  // than refused — the shape four dead seatbelts had on 2026-08-31.
  const payments: EnginePaymentWrite[] = [];
  const reminders: EngineReminderWrite[] = [];
  const recruitByMessage = new Map<string, number | null>();
  const recruitUnsaidIds = new Set<string>();
  const statsBlastIds = new Set<string>();
  const partnerAskByMessage = new Map<string, { clubRef: string | null; matchId: string | null }>();
  const poolRequestByMessage = new Map<string, { matchId: string | null }>();
  const namedInviteIds = new Set<string>();
  const foreign: string[] = [];
  for (const w of result.writes) {
    if (!ownedIds.has(w.sourceMessageId)) {
      foreign.push(`${w.kind} (from an unowned message)`);
      continue;
    }
    if (w.kind === "payment_credit") payments.push(w);
    else if (w.kind === "reminder") reminders.push(w);
    else if (w.kind === "recruit_blast") {
      recruitByMessage.set(w.sourceMessageId, w.lookbackMatches);
      if (w.sourceUnsaid) recruitUnsaidIds.add(w.sourceMessageId);
    }
    // Deferred to the route's batch-final pass, exactly like
    // `recruit_blast` and for the same reason — see the header, and
    // `lib/stats-blast.ts` for why the classification moved here at all.
    else if (w.kind === "stats_blast") statsBlastIds.add(w.sourceMessageId);
    // Deferred the same way (slice S6): the partner clubs are asked after
    // the batch's writes, so the places asked for count this batch's drops.
    else if (w.kind === "partner_ask") partnerAskByMessage.set(w.sourceMessageId, { clubRef: w.clubRef, matchId: w.matchId });
    // And the MatchTime player pool (L10), the same way.
    else if (w.kind === "pool_ask") poolRequestByMessage.set(w.sourceMessageId, { matchId: w.matchId });
    // And the invite to the people tagged (2026-11-09), the same way.
    else if (w.kind === "named_invite") namedInviteIds.add(w.sourceMessageId);
    else foreign.push(w.kind);
  }
  if (foreign.length > 0) {
    const detail =
      `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} the engine proposed ${foreign.length} write(s) this ` +
      `path cannot apply (${[...new Set(foreign)].join(", ")}); owning nothing — these ` +
      `messages go silent and onto this note`;
    console.error(`[admin-ops-engine] ${detail}`);
    return finish(empty([...degradations, detail]));
  }

  // ── Stage 3b: APPLY ────────────────────────────────────────────────
  //
  // `recruit_blast` is deliberately absent. See the header.
  const replyByMessage = new Map<string, string>();
  const failedIds = new Set<string>();
  const actedIds = new Set<string>();

  for (const w of payments) {
    if (!paymentMatchId) {
      // Unreachable: ownership refused a bulk_payment without a target.
      // Asserted anyway, because "unreachable" is what the comments on
      // four dead seatbelts said.
      degradations.push(
        `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${w.sourceMessageId}: a payment credit reached ` +
          `the apply layer with no target match; refused`,
      );
      failedIds.add(w.sourceMessageId);
      continue;
    }
    const sender = messages.find((m) => m.waMessageId === w.sourceMessageId);
    const applied = await applyPaymentCredit({
      matchId: paymentMatchId,
      write: w,
      // The ADMIN who typed it, never the payer. `handleAdmin` has
      // already established that the sender is one.
      recordedByUserId: sender?.senderUserId ?? w.payerUserId,
      deps,
    });
    if (!applied.ok) {
      degradations.push(
        `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${w.sourceMessageId}: crediting ` +
          `${w.count} payment(s) to ${w.payerName} on match ${paymentMatchId} failed ` +
          `(${applied.error})`,
      );
      failedIds.add(w.sourceMessageId);
      continue;
    }
    // The ack is built from what LANDED, not from what was asked for —
    // and it REPLACES the composer's generic `payment_ack`, because the
    // shipped sentence carries the unpaid count the chase depends on and
    // the composer cannot see payment state at all.
    replyByMessage.set(w.sourceMessageId, composePaymentAck(applied, w.payerName, state.features.language));
    actedIds.add(w.sourceMessageId);
  }

  for (const w of reminders) {
    const sender = messages.find((m) => m.waMessageId === w.sourceMessageId);
    const applied = await applyReminder({
      write: w,
      name: sender?.senderName ?? sender?.authorName ?? null,
      note: w.note,
      deps,
      lang: state.features.language,
    });
    if (!applied.ok) {
      degradations.push(
        `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} ${w.sourceMessageId}: queueing the reminder for ` +
          `${w.whenLabel} failed (${applied.error})`,
      );
      failedIds.add(w.sourceMessageId);
      continue;
    }
    actedIds.add(w.sourceMessageId);
  }

  // ── Stage 4: composition, AFTER the apply ──────────────────────────
  const composed = compose(result);
  const composedByMessage = new Map<string, string[]>();
  for (const u of composed.utterances) {
    if (u.messageId === null) {
      degradations.push(
        `${ADMIN_OPS_APPLY_DEGRADED_PREFIX} a batch-level post was composed on the admin path; dropped`,
      );
      continue;
    }
    if (!ownedIds.has(u.messageId)) continue;
    const list = composedByMessage.get(u.messageId) ?? [];
    list.push(u.text);
    composedByMessage.set(u.messageId, list);
  }
  // A payment ack computed from what the apply layer ACTUALLY DID wins
  // over the composer's `payment_ack`, which knows nothing about payment
  // state and so cannot carry the unpaid count the chase depends on.
  // Everything else the composer produced stands.
  for (const [id, list] of composedByMessage) {
    if (replyByMessage.has(id)) continue;
    replyByMessage.set(id, list.join("\n\n"));
  }
  const reactByMessageId = new Map(composed.reacts.map((r) => [r.messageId, r.emoji]));
  for (const n of composed.operatorNotes) {
    if (!degradations.includes(n)) degradations.push(n);
  }

  // ── Per-message outcomes ───────────────────────────────────────────
  const outcomes = new Map<string, AdminOpsMessageOutcome>();
  for (const m of messages) {
    if (!ownedIds.has(m.waMessageId)) continue;
    const engineOutcome = result.outcomes.find((o) => o.messageId === m.waMessageId);
    const facts = factsById.get(m.waMessageId);
    const action = facts?.kind === "admin" ? (facts as AdminFacts).action : "other";
    // A player's admin-only ask, refused on purpose: silence is the answer.
    if (engineOutcome?.refused) args.silence?.refused.add(m.waMessageId);
    const failed = failedIds.has(m.waMessageId);
    const machineReasons = (engineOutcome?.reasons ?? []).join("; ");
    const isRecruit = recruitByMessage.has(m.waMessageId);
    const isStatsBlast = statsBlastIds.has(m.waMessageId);
    const partnerAsk = partnerAskByMessage.get(m.waMessageId) ?? null;
    const poolRequest = poolRequestByMessage.get(m.waMessageId) ?? null;

    // §3.2 S7: a write that threw says nothing at all.
    const reply = failed ? null : (replyByMessage.get(m.waMessageId) ?? null);
    const react = failed
      ? null
      : (reactByMessageId.get(m.waMessageId) ??
        // The shipped reacts, carried rather than moved into the engine:
        // losing them would be a visible change on a flag advertised as
        // a like-for-like move. `route.ts:3911` (payment) and `:3990`
        // (reminder).
        (actedIds.has(m.waMessageId) && action === "bulk_payment"
          ? "👍"
          : actedIds.has(m.waMessageId) && action === "reminder"
            ? "⏰"
            : null));

    outcomes.set(m.waMessageId, {
      waMessageId: m.waMessageId,
      route: m.route as Route,
      reply,
      react,
      // The vocabulary `AnalysisIntent` already uses, so the admin log
      // and the nightly sweeps need no new cases.
      intent:
        action === "bulk_payment"
          ? "bulk_payment_credit"
          : action === "reminder"
            ? "reminder_request"
            : isRecruit
              ? "recruit_recent"
              : // The label the deleted fast path wrote, kept so the
                // admin log's vocabulary and every sweep over it are
                // unchanged by the move from regex to model.
                isStatsBlast
                ? "stats_blast"
                : partnerAsk
                  ? "partner_ask"
                  : poolRequest
                    ? "pool_ask"
                    : namedInviteIds.has(m.waMessageId)
                      ? "recruit_named"
                      : "noise",
      action: failed ? "none" : actedIds.has(m.waMessageId) ? action : react ? "react" : reply ? "reply" : "none",
      reasoning:
        `${ADMIN_OPS_HANDLED_BY} (${m.route}): ` +
        (retried.has(m.waMessageId) ? "retry_ask, repeating the organisers' last ask; " : "") +
        `${machineReasons || "no rule fired"}` +
        (failed ? "; the write FAILED and nothing was said" : ""),
      recruitRequest: isRecruit,
      recruitLookbackMatches: recruitByMessage.get(m.waMessageId) ?? null,
      recruitSourceUnsaid: recruitUnsaidIds.has(m.waMessageId),
      statsBlastRequest: isStatsBlast,
      partnerAskRequest: partnerAsk,
      poolAskRequest: poolRequest,
      namedInviteRequest: namedInviteIds.has(m.waMessageId),
      writeFailed: failed,
    });
  }

  return finish({ ownedIds, outcomes, degradations, cost: { ...cost, ms: Date.now() - t0 } });
}

/**
 * WHAT THE ADMIN-OPS ENGINE DID, AND WHAT IT LOST, for the operator.
 *
 * Pure and exported for the reason `describeEngineBatch` is: the same
 * lines were once composed behind `if (ownedIds.size > 0)`, which
 * silences them in exactly the case they exist for.
 */
export function describeAdminOpsBatch(
  batch: AdminOpsBatchResult,
  batchSize: number,
): { warns: string[]; info: string | null } {
  const warns = batch.degradations.map((d) => `[analyze] admin-ops-engine degraded: ${d}`);
  const info =
    batch.ownedIds.size > 0 || batch.degradations.length > 0
      ? `[analyze] admin-ops-engine: decided ${batch.ownedIds.size}/${batchSize} message(s), ` +
        `$${batch.cost.usd.toFixed(5)} across ${batch.cost.calls} extractor call(s) ` +
        `in ${batch.cost.ms}ms`
      : null;
  return { warns, info };
}
