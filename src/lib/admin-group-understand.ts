/**
 * AN ORGANISER'S MESSAGE IN THE ADMIN GROUP, READ BY THE SHARED PIPELINE
 * (Kemal, 2026-10-16).
 *
 * "There has to be a general module which analyzes the messages coming
 * from multiple groups and then processes accordingly." Every WhatsApp
 * group goes through the same front door: the router (`pipeline/gate.ts`,
 * `pipeline/router.ts`), then the same extractors and owners. A message
 * from a club's admin group (HQ) arrives with the context only HQ has,
 * under the router's organisers' header:
 *
 *   - what MatchTime is waiting to hear from the organisers (teams waiting
 *     for YES, a pasted list waiting for YES);
 *   - the message it replies to, when it is a WhatsApp reply, and whether
 *     that was MatchTime's;
 *   - the last few messages in HQ (`admin-group-log.ts`).
 *
 * The route decides who acts, with the code the rest of MatchTime uses:
 *
 *   self_att, other_att   the attendance engine (`admin-group-squad-change.ts`),
 *                         for any member of the club (2026-10-20); a question
 *                         to MatchTime in the same message (the attendance
 *                         extractor's "question" side request) is answered
 *                         after it, in the same reply (2026-10-24)
 *   balancer              the teams extractor, then `team-proposal.ts`
 *   approve               the safe-YES rule (`admin-group-confirm-rules.ts`),
 *                         then `answerTeamsYes` / `answerSquadPasteYes` (or
 *                         the pool, for the short-squad notice's pool line,
 *                         or the invite link, for a guest who wants to
 *                         join, L10); a
 *                         member who is not an organiser says YES to the
 *                         list they pasted only (2026-10-20)
 *   poster, team_sheet    `admin-group-graphics.ts`
 *   question, help        the players' group's question answering, for the
 *                         organisers (`admin-group-question.ts`); the HQ
 *                         menu (`admin-group-help.ts`) for how-it-works,
 *                         and for help it does not answer
 *   ask_group             one place-open ask in the players' group
 *                         (`admin-group-ask-group.ts`); the admin extractor
 *                         first says whether another club is meant, and then
 *                         the partners are asked (`partner-ask-words.ts`,
 *                         S6), or the MatchTime player pool ("ask the pool",
 *                         "find someone nearby"), which is asked through the
 *                         match page tick's own function
 *                         (`pool-ask-words.ts`, local player pool L10).
 *                         Players asked for with no source named, from a
 *                         club with partner clubs or the pool: ONE question,
 *                         "who shall I ask?", and the organiser's answer is
 *                         read by the same extractor (`ask-source-rules.ts`,
 *                         Kemal 2026-10-28: "stricter"). Several places
 *                         named ("partner clubs and the pool", "everywhere"):
 *                         each is asked, partners before the pool, in one
 *                         reply (2026-10-28)
 *   admin_ops             the shared admin extractor: players from a
 *                         partner club ("ask Sutton if anyone can play",
 *                         slice S6) are asked for by `partner-ask-words.ts`,
 *                         and the MatchTime player pool by
 *                         `pool-ask-words.ts` (L10), an organiser's alone;
 *                         a free place
 *                         ("Bilal washed the bibs, he's free this week",
 *                         action fee_waiver, or one taken back) is ASKED
 *                         about by `fee-waiver.ts` and given on the YES
 *                         (approve, like a pasted list). The money
 *                         collector may do this one, admin or not. A
 *                         game's day or time ("move Monday's game to
 *                         8:15", "from now on we kick off at 8:15",
 *                         move_game, 2026-11-10) goes through
 *                         `game-move-words.ts`, quietly; an organiser's
 *                         alone. Any
 *                         other instruction: one line, not from this group
 *                         (an organiser clearly asked MatchTime; never
 *                         silent on that)
 *   score                 the players' group's score handling, with HQ's
 *                         context (`admin-group-score.ts`, 2026-10-16):
 *                         anyone reports, only an organiser changes it
 *   unsure                the attendance engine, as in the players' group
 *                         (a member of the club), then the question
 *                         answering (2026-10-18), else one line saying it
 *                         did not catch that (2026-10-16)
 *   none, offer           nothing
 *
 * ONLY A REAL TAG (Kemal, 2026-10-31: "It should get quiet for HQ unless it
 * is tagged", then "real tag pls"). Before any of the above, a message that
 * does not carry the Pi's real mention flag for MatchTime is the
 * organisers' own conversation: no model reads it, nothing is done or said,
 * no tick. A WhatsApp reply to MatchTime's own message needs the tag too
 * (a YES, the score, Man of the Match, the pairing answer); the message it
 * quotes is still shown as context. The model's judgement that a message is
 * spoken to MatchTime (`toMatchTime`) no longer decides anything here. FNF
 * HQ 2026-10-30 23:56 UTC: Raihan's untagged "FNF refresh needed 👀" got
 * "I can't do that from this group." MatchTime's own posts in HQ (the team
 * sheet, deadlines, asks) are sent by the scheduler, not by this door.
 * ONE EXCEPTION, STILL SILENT (Kemal, 2026-11-27): an organiser's untagged
 * message of a weekly club with a game coming is read by the teams
 * extractor, and when it writes out both teams they become that game's
 * teams, with no reply and no tick (`hq-teams-posted.ts`). FNF make their
 * teams by hand in HQ.
 *
 * The caller (`admin-group.ts`) has found the club live, claimed the
 * message id, and, for a member of the club, tried MatchTime's numbered
 * pick list first (tagged only, the same rule). It says whether the sender
 * is an organiser (an owner or admin) and whether they are a member of the
 * club. Anyone else in HQ (2026-10-16, Kemal: "Anyone in that group should
 * be able to ask questions") gets question, help, poster and team_sheet
 * exactly as an organiser does. WHO PLAYS is open to every member of the
 * club there (2026-10-20, Kemal and FNF's Raihan, after a player's "Naim is
 * out" did nothing): self_att, other_att, an HQ name list and the unsure
 * attendance try, with an organiser's standing, recorded as the sender.
 * A member pastes a whole squad list and answers the bench pick too, and
 * says YES to the list they pasted. approve (of anything else), balancer,
 * ask_group and admin_ops still change the club and are an organiser's
 * alone (a free place: also the money collector's). Asked of MatchTime by
 * anyone else, one line naming the club's owners and admins and what was
 * asked ("Only Hamzah or Raihan can ask for players.", `organisers-only-kind.ts`).
 * The next game's list is not changed before the rolling squad is carried
 * over (`rollingSeedPendingAt`). Logs carry ids and counts only.
 */
import { ORDINARY_MEMBER_WHERE } from "@/lib/guest-membership";
import { organisersOnlyKindOfAction, type OrganisersOnlyKind } from "./organisers-only-kind";
import { loadGroupReplyContexts, parseGroupQuote, type QuotedGroupMessage } from "./reply-context";
import { rosterMemberByPhone } from "./roster-name-by-phone";
import { db } from "./db";
import { rosterLabels } from "./group-chat-history";
import { withOrgAiBudget, getAiBudgetStatus } from "./ai-budget";
import { gateBatch } from "./pipeline/gate";
import { extractForRouteTraced, persistPipelineTraces, traceRouting, withPipelineTrace, type PipelineTrace } from "./pipeline/trace";
import { extractorStubFromEnv } from "./pipeline/extractor-stub";
import { anthropicModel, type PipelineModel } from "./pipeline/llm";
import type { AdminFacts, Route } from "./pipeline/types";
import { dayLabel } from "./i18n/dates";
import { t } from "./i18n/t";
import { handleAdminSquadChange, nameMentions, type AdminSquadChangeResult } from "./admin-group-squad-change";
import { answerTeamsYes, compareQuotedSheet, handleTeamCommand, replaceOnPlayedGame, setAsideTeamProposal } from "./team-proposal";
import { quotedTeamSheet } from "./team-sheet-history";
import { membersNamedIn } from "./pipeline/identity";
import { teamCommandFromFacts } from "./team-proposal-rules";
import { formNoteReplyFor } from "./form-note";
import { answerSquadPasteYes, changedListNotice, proposeSquadPaste, readHqSquad, type HqSquadRead } from "./admin-group-paste";
import { answerGraphicRequest } from "./admin-group-graphics";
import { hqHelpGates, hqHelpMenu } from "./admin-group-help";
import { NOT_HERE_ID_PREFIX, hqLogSince, listAskRef, recordMatchTimeLine, recordMatchTimeQuestion, teamsAskRef } from "./admin-group-log";
import { hqCancelOrRestore } from "./match-cancel";
import { WHICH_ASK_REF, decideApproval, lateQuestionRef, quotedLogRow, type QuotedMessage } from "./admin-group-confirm-rules";
import { organisersContext, type PendingWithLabel } from "./admin-group-context";
import { piMentionsBot } from "./interaction-contract";
import { readPostedTeams } from "./hq-teams-posted";
import { answerClosedPartnerAskYes, answerPartnerAskYes, parsePartnerAskRef, partnerAskRef, partnerAsksAwaitingApproval } from "./partner-ask";
import { askPlayersGroup } from "./admin-group-ask-group";
import { answerHqQuestion } from "./admin-group-question";
import { hqAlsoDonePart, type AlsoDonePart } from "./also-done";
import { ADMIN_NO_ACTION_WHY } from "./admin-ops-engine-batch";
import { joinAdminNames } from "./seed-nudge-rules";
import { answerFeeProposalYes, feeProposalsAwaiting, proposeFeeFreeInHq } from "./fee-waiver";
import { parseFeeAskRef } from "./fee-waiver-rules";
import { answerHqScore, hqScoreRouting } from "./admin-group-score";
import { organisersPickMom } from "./mom-chooser";
import { answerPairingInHq, pairingsAwaitingOwner } from "./pairing-reply";
import { parsePairingNoticeKey } from "./club-partnership-rules";
import { activePartnerChoices, askPartnersFromWords } from "./partner-ask-words";
import { answerJoinRequestInHq, askPoolFromWords, joinRequestsAwaiting, poolNoticesAwaiting } from "./pool-ask-words";
import { confirmQuestion } from "./admin-group-confirm-copy";
import { parseJoinRequestRef, parsePoolAskRef } from "./admin-group-pool-refs";
import { decideRecruitSource, namedSources, sourcesFromAnswer, sourceQuestionAnswered, type RecruitSource } from "./ask-source-rules";
import { mergeOneReply } from "./pipeline/clause-peel";
import { isAttendanceRoute, orderedRoutes } from "./pipeline/multi-route";
import { actionsNotDoneLine, letsNextActionRun, notDoneLine } from "./multi-instruction-reply";
import { askWhichSource, sourcesAvailable } from "./ask-source";
import { RETRY_FOLLOWUP_MS, latestAskFromRecords, retryFactsOf, type LatestAskForRetry } from "./refused-ask-retry";
import { applyQuietHoursWords } from "./quiet-hours-words";
import { applyPlayerRangeWords } from "./player-range-words";
import { applySwitchFormatWords } from "./format-switch-words";
import { perSideOf, playerRangeWordsOf } from "./flex-format-rules";
import { setVenueFromWords } from "./venue-from-words";
import { parseVenuePickRef, venueListAnswered } from "./venue-from-words-rules";
import { recordHqVenueList } from "./venue-list-log";
import type { HqLogRow } from "./admin-group-log";
import { adminVenueCopy } from "./i18n/admin-venue";
import { dmNamedPeople } from "./named-invite";
import { namedInviteReply } from "./named-invite-rules";
import { applyMoveGameWords, loadGamesToCome } from "./game-move-words";
import { coverageAnswerTarget, type CoverageRead } from "./month-coverage-rules";
import {
  answerCoverageChangeYes,
  answerCoverageQuestion,
  applyMonthCoverageWords,
  askCoverageChangeInHq,
  askCoverageInHq,
  askWhichCoveragePlayer,
  coverageChangesAwaiting,
} from "./month-coverage-words";
import { gamesToComeLines, moveGameWordsOf, type GameToCome } from "./game-move-rules";

/** MatchTime's "which game?" in HQ, recorded so the answer is read with it. */
const GAME_MOVE_LINE_PREFIX = "mt:said:game-move:";

/** How far back the router's "earlier here" lines reach, and how many. */
const RECENT_MS = 30 * 60 * 1000;
const RECENT_MAX = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Why a tagged HQ score message that is not a score was not done, for the
 *  unified answer (review of #626: HQ passes its reason as the players'
 *  group does). */
export const SCORE_NOT_READ_WHY = "it reads as a score, but MatchTime could not read a score from it (two numbers, and which side each is)";

/** "I can't do that from this group" is said once in this long, per group
 *  (2026-10-22, Kemal: the repeated help advert was noise). */
export const NOT_HERE_QUIET_MS = 6 * 60 * 60 * 1000;

export interface UnderstandInput {
  org: {
    id: string;
    language: string | null;
    squadMode: string | null;
    benchPickMode?: string | null;
    /** The HQ help's free-place line: a club that takes match fees. */
    paymentCollectionEnabled?: boolean | null;
    paymentTrackingEnabled?: boolean | null;
    /** The money collector: may ask for and approve a free place in HQ. */
    paymentHolderId?: string | null;
    /** Who chooses Man of the Match (mom-chooser.ts). */
    momChosenBy?: string | null;
    /** The HQ help's pool line (2026-10-28), with `poolEnv`. */
    featurePlayerPool?: boolean | null;
    /** Who announces the teams (`list-announcer.ts`): the HQ help's line
     *  on posted teams (2026-11-27). */
    listAnnouncer?: string | null;
  };
  messageId: string;
  text: string;
  /** The Pi's real mention flag for the bot (a fact, 2026-10-30). */
  botMentioned?: boolean;
  mentionNames?: Array<{ jid: string; name?: string; phone?: string; pushname?: string }>;
  quoted: QuotedMessage | null;
  /** Who sent it, when MatchTime knows them; null for someone it does not. */
  senderUserId: string | null;
  /** An owner or admin of the club. Only an organiser changes the club. */
  organiser: boolean;
  /** A current member of the club, whatever their role. In HQ anyone in
   *  the club changes who plays (2026-10-20); an organiser is one too. */
  member?: boolean;
  senderName: string | null;
  sentAt: Date | null;
  now: Date;
  /** The HQ group's WhatsApp id, where "the people above" are looked for
   *  ("@Match Time DM these people", 2026-11-09). */
  chatId?: string;
  /** Every mentioned JID, raw, the bot's included (2026-11-09): a tag the
   *  Pi could not name still counts. Absent from older Pi builds. */
  mentions?: string[];
  /** The pool switch as the request read it (`pool/switch-env.ts`):
   *  the platform switch row, or the e2e seam under MT_TEST_MODE=1. */
  poolEnv?: Record<string, string | undefined>;
  /** Injected in tests only. */
  deps?: {
    routerModel?: PipelineModel;
    extractorModel?: PipelineModel;
    /** "Try again" (2026-10-28): the organisers' last ask, as stored. */
    latestAskForRetry?: LatestAskForRetry;
    /** "Our pitch is Goals Sutton" (2026-10-28). */
    setVenueFromWords?: typeof setVenueFromWords;
    /** "DM these people" (2026-11-09). */
    dmNamedPeople?: typeof dmNamedPeople;
  };
}

export interface Understood {
  route: Route | null;
  outcome: string;
  replyText: string | null;
}

/** What MatchTime is waiting to hear from the organisers. */
export async function loadPending(
  orgId: string,
  now: Date,
  lang: string | null,
  poolEnv?: Record<string, string | undefined>,
): Promise<PendingWithLabel[]> {
  const out: PendingWithLabel[] = [];
  const teams = await db.adminTeamProposal.findFirst({
    where: { orgId, state: { in: ["proposed", "uneven-asked"] } },
    orderBy: { askedAt: "desc" },
  });
  if (teams) {
    const match = await db.match.findUnique({ where: { id: teams.matchId }, select: { date: true, status: true } });
    // The same "still a live question" test as `answerTeamsYes`.
    if (match && ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"].includes(match.status) && match.date.getTime() >= now.getTime() - 6 * 60 * 60 * 1000) {
      out.push({ ref: teamsAskRef(teams.matchId), kind: "teams", day: dayLabel(lang, match.date), askedAt: teams.askedAt });
    }
  }
  const list = await db.adminSquadProposal.findFirst({
    // A list past its 30 minutes still counts for a day: its YES is
    // answered "too old" (`answerSquadPasteYes`), as before, not ignored.
    where: { orgId, resolvedAt: null, expiresAt: { gte: new Date(now.getTime() - DAY_MS) } },
    orderBy: { createdAt: "desc" },
  });
  if (list) out.push({ ref: listAskRef(list.waMessageId), kind: "list", day: null, by: list.proposedByUserId, askedAt: list.createdAt });
  // A partner club's ask for a player, waiting for this club's YES
  // (cross-club ask, slice S2). Before its cut-off only.
  // Never fails HQ: before the migration, or on a read error, nothing waits.
  const asks = await partnerAsksAwaitingApproval(orgId, now).catch(() => []);
  for (const a of asks) {
    out.push({ ref: partnerAskRef(a.askId), kind: "partner-ask", day: dayLabel(lang, a.matchDate), club: a.askerName, askedAt: a.askedAt });
  }
  // A free place question waiting for YES (2026-10-16, fee-waiver.ts).
  // Never fails HQ: before the migration, or on a read error, nothing waits.
  const fees = await feeProposalsAwaiting(orgId, now, lang).catch(() => []);
  for (const f of fees) out.push({ ref: f.ref, kind: "fee", day: f.day, names: f.names, undo: f.undo, askedAt: f.askedAt });
  // A partner-club pairing waiting for this club's owner to answer
  // (2026-10-21, `pairing-reply.ts`). Never fails HQ.
  const pairings = await pairingsAwaitingOwner(orgId).catch(() => []);
  for (const p of pairings) out.push({ ref: p.ref, kind: "pairing", day: null, club: p.other, ownClub: p.club, askedAt: p.askedAt });
  // The short-squad notice's MatchTime player pool line, posted here and
  // still askable (local player pool L10, `pool-ask-words.ts`). Never
  // fails HQ.
  out.push(...(await poolNoticesAwaiting(orgId, now, lang, poolEnv).catch(() => [])));
  // A guest who wants to join, his notice posted here (L8's notice, L10).
  // Never fails HQ.
  out.push(...(await joinRequestsAwaiting(orgId, now).catch(() => [])));
  // A change of what a monthly regular covers that affects money, waiting
  // for YES (Kemal, 2026-11-18, `month-coverage-words.ts`). Never fails HQ.
  const covers = await coverageChangesAwaiting(orgId, now, lang).catch(() => []);
  for (const c of covers) out.push({ ref: c.ref, kind: "coverage", day: c.month, names: c.names, askedAt: c.askedAt });
  return out;
}

/**
 * "Only Hamzah or Raihan can ask for players." The club's current owners
 * and admins by first name, in the club's language (`joinAdminNames`, the
 * seed nudge's join), for someone who asked MatchTime for something only
 * they can do. `kind` names what was asked, from what the caller knows
 * (`organisers-only-kind.ts`); unset is the generic "do that".
 */
export async function onlyOrganisersLine(orgId: string, lang: string | null, kind: OrganisersOnlyKind = "other"): Promise<string> {
  const rows =
    (await db.membership.findMany({
      where: { orgId, leftAt: null, role: { in: ["OWNER", "ADMIN"] }, ...ORDINARY_MEMBER_WHERE },
      select: { user: { select: { name: true } } },
      orderBy: [{ role: "asc" }, { id: "asc" }],
    })) ?? [];
  return t(lang).hq_only_organisers({ names: joinAdminNames(rows.map((r) => r.user?.name ?? null), lang), kind });
}

/**
 * The message an HQ reply quotes, resolved (`loadGroupReplyContexts`), or
 * null when it is not a reply. Never throws.
 */
async function quotedHqMessage(
  orgId: string,
  messageId: string,
  quoted: QuotedMessage | null,
  now: Date,
): Promise<QuotedGroupMessage | null> {
  const quote = quoted
    ? parseGroupQuote({
        quotedMessageId: quoted.messageId,
        quotedText: quoted.text,
        quotedFromMatchTime: quoted.fromMatchTime,
        quotedAuthorName: quoted.authorName,
        quotedAuthorPhone: quoted.authorPhone,
      })
    : null;
  if (!quote) return null;
  const out = await loadGroupReplyContexts(db, {
    orgId,
    channel: "hq",
    now,
    messages: [{ id: messageId, quote }],
    batch: [],
    memberByPhone: (phone) => rosterMemberByPhone(orgId, phone),
  });
  return out.get(messageId) ?? null;
}

/** Who may change who plays from HQ: anyone in the club (2026-10-20). */
function squadActorOf(input: Pick<UnderstandInput, "organiser" | "member" | "senderUserId">): string | null {
  return input.organiser || input.member === true ? input.senderUserId : null;
}

/**
 * The trace this request collected for an HQ message (`pipeline/trace.ts`:
 * the router's route, each extractor's facts) and what HQ did with it, an
 * outcome or "silent", onto its `AdminGroupMessage` row (2026-10-24, FNF
 * "Glazers OUT": HQ messages are not AnalyzedMessage rows, so a silent one
 * could not be explained from the database). Never throws: a failed save is
 * logged and HQ carries on. Also used by the HQ doors in front of the
 * pipeline (`admin-group.ts`: the bench pick, the guest card), so every
 * message HQ acted on has its outcome on its row.
 */
export async function recordHqDecision(orgId: string, waMessageId: string, outcome: string, reading: HqReadingTrace | null): Promise<void> {
  let trace: PipelineTrace | null = null;
  await persistPipelineTraces(async (id, t) => {
    if (id === waMessageId) trace = t;
  });
  // The HQ squad reader's reading beside the router's (2026-10-30): it is
  // HQ's reader for who plays, in place of the attendance extractor.
  const stored = trace || reading ? { ...((trace as PipelineTrace | null) ?? { v: 1, extractions: [] }), ...(reading ? { hqSquadReader: reading } : {}) } : null;
  try {
    await db.adminGroupMessage.updateMany({
      where: { orgId, waMessageId },
      data: { hqOutcome: outcome.slice(0, 64), ...(stored ? { pipelineTrace: stored as unknown as object } : {}) },
    });
  } catch (err) {
    console.error(`[admin-group] ${waMessageId}: saving the decision failed (HQ is unaffected):`, err instanceof Error ? err.message : "unknown");
  }
}

/** What the HQ squad reader read, as kept on the HQ row. */
export interface HqReadingTrace {
  kind: HqSquadRead["reading"]["kind"];
  why?: string;
  changes?: Array<{ name: string; userId: string | null; to: string; replaces: string }>;
  alsoAsks?: boolean;
  lines?: number;
  out?: number;
}

function readingTrace(r: HqSquadRead["reading"]): HqReadingTrace {
  if (r.kind === "change") return { kind: r.kind, changes: r.changes.map((c) => ({ ...c })), alsoAsks: r.alsoAsks };
  if (r.kind === "squad") return { kind: r.kind, lines: r.lines.length, out: r.out.length };
  if (r.kind === "other") return { kind: r.kind, why: r.why };
  return { kind: r.kind };
}

/**
 * The club's members whose names appear in a teams message, from the
 * roster (`membersNamedIn`, the identity lookup the attendance extractor is
 * shown): a pasted sheet names many, so up to 30. Never throws.
 */
async function teamsMembersNamed(orgId: string, body: string): Promise<string[]> {
  try {
    const [members, aliases] = await Promise.all([
      db.membership.findMany({ where: { orgId, leftAt: null }, select: { user: { select: { id: true, name: true } } } }),
      db.userAlias.findMany({ where: { orgId }, select: { alias: true, userId: true } }),
    ]);
    const roster = (members ?? [])
      .map((m) => m.user)
      .filter((u): u is { id: string; name: string } => !!u?.name)
      .map((u) => ({ name: u.name, aliases: (aliases ?? []).filter((a) => a.userId === u.id).map((a) => a.alias) }));
    return membersNamedIn(body, roster, 30);
  } catch {
    return [];
  }
}

export async function understandAdminMessage(input: UnderstandInput): Promise<Understood | null> {
  return withPipelineTrace(async () => {
    const seen: { reading: HqReadingTrace | null } = { reading: null };
    const understood = await understandInTrace(input, seen);
    await recordHqDecision(input.org.id, input.messageId, understood?.outcome ?? "silent", seen.reading);
    return understood;
  });
}

/**
 * The message an HQ reply quotes and HQ's log for the last day, for the
 * context every reader is shown (quoted-reply context, slice S4). The quoted
 * message is resolved by its WhatsApp id first: MatchTime's own post (its
 * exact words, from the send) or another organiser's message (who, from
 * HQ's log), else what the Pi saw. The logged line it quotes is found BY ITS
 * ID first, by its words only when the club knows nothing of the id (review
 * of #341, findings 4 and 5); an id that resolved to an organiser's message
 * is never relabelled MatchTime's by a text match. Context only: it never
 * decides whether MatchTime answers (Kemal, 2026-10-31, the gate below).
 */
async function hqQuoteContext(p: { orgId: string; messageId: string; quoted: QuotedMessage | null; now: Date }) {
  const [logAll, reply] = await Promise.all([
    hqLogSince(p.orgId, new Date(p.now.getTime() - DAY_MS)),
    quotedHqMessage(p.orgId, p.messageId, p.quoted, p.now),
  ]);
  const log = logAll.filter((r) => r.waMessageId !== p.messageId);
  const quotedWords = reply?.text ?? p.quoted?.text ?? null;
  const found = reply?.found === true;
  const hit = p.quoted ? quotedLogRow({ ...p.quoted, text: quotedWords, found }, log) : { row: null, by: null };
  const quotedIsMatchTime =
    !!p.quoted && (p.quoted.fromMatchTime === true || reply?.author === null || (hit.by === "text" && hit.row?.fromMatchTime === true));
  // What the safe-YES rule and the router read.
  const quoted: QuotedMessage | null = p.quoted ? { ...p.quoted, text: quotedWords, fromMatchTime: quotedIsMatchTime, found } : null;
  return { log, reply, quotedWords, hit, quotedIsMatchTime, quoted };
}

async function understandInTrace(input: UnderstandInput, seen: { reading: HqReadingTrace | null } = { reading: null }): Promise<Understood | null> {
  const { org, messageId, now } = input;
  const lang = org.language;
  const s = t(lang);
  const weekly = org.squadMode !== "monthly";

  return withOrgAiBudget(org.id, async () => {
    // ONE GATE FOR HQ (Kemal, 2026-10-31: "It should get quiet for HQ
    // unless it is tagged", then "real tag pls"). Only the Pi's real mention
    // flag opens it (`piMentionsBot`): not the bot's name typed as text, not
    // a WhatsApp reply to MatchTime's own message without the tag, and never
    // the model's reading of the words. Untagged, a message is the
    // organisers' own conversation: nothing is read by a model, done,
    // written or said, and no tick. FNF HQ 2026-10-30 23:56 UTC: Raihan's
    // untagged "FNF refresh needed 👀" to the others got "I can't do that
    // from this group." Every route below may take it that it was asked.
    // An answer to MatchTime's own question (a YES, the score, Man of the
    // Match, the pairing, the collector's list) needs the tag too; the
    // message it quotes still gives the context. MatchTime's own posts here
    // (the team sheet, deadlines, asks) are not this door's.
    if (!piMentionsBot({ botMentioned: input.botMentioned })) {
      // THE ORGANISERS' OWN TEAMS (Kemal, 2026-11-27: "this group is
      // manually doing the teams, not using MT"). One exception, and still
      // silent: an organiser's untagged message that writes out both teams
      // of a weekly club's next game becomes those teams, with no reply and
      // no tick (`hq-teams-posted.ts`). Read by the shared teams extractor
      // only while there is such a game; anything else it reads is their
      // own conversation, as above.
      if (input.organiser && weekly && input.senderUserId) {
        const posted = await readPostedTeams({
          orgId: org.id,
          messageId,
          body: () => nameMentions(org.id, input.text, input.mentionNames),
          senderUserId: input.senderUserId,
          senderName: input.senderName,
          now,
          members: (body) => teamsMembersNamed(org.id, body),
          ...(input.deps?.extractorModel ? { deps: { extractorModel: input.deps.extractorModel } } : {}),
        }).catch((err: unknown) => {
          // A failure here is never heard in HQ: the message stays theirs.
          console.error(`[admin-group] ${messageId}: reading the posted teams failed:`, err instanceof Error ? err.message : "failed");
          return null;
        });
        if (posted) return { route: null, outcome: posted.outcome, replyText: null };
      }
      console.log(`[admin-group] ${messageId}: not asked of MatchTime: silent`);
      return null;
    }
    const { log, reply, quotedWords, hit, quotedIsMatchTime, quoted } = await hqQuoteContext({ orgId: org.id, messageId, quoted: input.quoted, now });
    // A MONTHLY club: the money collector answering MatchTime's list of
    // paid claims ("PAID ALL", "1 and 3 are in"), read by a model against
    // that list (`month-digest-reply.ts`). Asked only when he may confirm
    // and a list is out for him; null for anybody else.
    if (!weekly && input.senderUserId) {
      const { handleCollectorPaidReply } = await import("./month-payment");
      const { readDigestReply } = await import("./month-digest-reply");
      const paid = await handleCollectorPaidReply({
        // Which of MatchTime's lines he answers: the one quoted, else its
        // newest here (looked up only when a list is out).
        answering: async () =>
          input.quoted?.text ??
          (await db.adminGroupMessage.findFirst({ where: { orgId: org.id, fromMatchTime: true, text: { not: "" } }, orderBy: { createdAt: "desc" }, select: { text: true } }))?.text ??
          null,
        text: input.text,
        waMessageId: messageId,
        senderUserIds: [input.senderUserId],
        orgId: org.id,
        read: (shown, text) => readDigestReply(shown, text),
        now,
      });
      if (paid) return { route: null, outcome: paid.handled, replyText: paid.replyText || null };
    }
    // A MONTHLY club (2026-10-29): an organiser's pasted list for the
    // coming month, not started yet, is proposed for YES like a weekly
    // list. Read by the monthly reader (the one model step every group's
    // monthly list goes through, `month-seed-read.ts`); null for anything
    // else, which goes on to the router below.
    //
    // The same reading also says when the message asks for somebody ELSE
    // to be put on a month (2026-11-03: "@Match Time add Tom to the
    // November list, he's paid", "Tom'u Kasım listesine ekle, ödedi"): an
    // organiser's is applied as his re-posted list's new line is
    // (`month-newcomers.ts`), anybody else's adds nobody and is answered so.
    if (!weekly && input.senderUserId) {
      const reading = await readHqMonthly({ orgId: org.id, senderUserId: input.senderUserId, text: input.text, now });
      if (reading?.kind === "add") {
        const { applyMonthAdd } = await import("./month-newcomers");
        // A month already under way (2026-11-16, Kemal): whether he covers
        // the whole month or the games left is the admin extractor's read
        // of the same words (`month_coverage`), asked only then.
        // Who the coverage words name too (round 4, item 3): the add applies
        // them to the person added only when they name nobody else.
        const readCoverage = async (): Promise<CoverageRead> => {
          const model = input.deps?.extractorModel ?? extractorStubFromEnv() ?? anthropicModel();
          const extracted = await extractForRouteTraced("admin_ops", model, "admin_ops", {
            id: messageId,
            body: input.text,
            authorName: input.senderName,
            tagged: true,
            history: [],
            lastBotPost: [...log].reverse().find((r) => r.fromMatchTime)?.text ?? null,
            now,
          }).catch(() => null);
          const f = extracted?.facts;
          return f?.kind === "admin" && f.action === "month_coverage" ? { coverage: f.coverage ?? null, refs: f.coveredRefs ?? [] } : { coverage: null, refs: [] };
        };
        const r = await applyMonthAdd({ orgId: org.id, reading, senderUserId: input.senderUserId, sourceRef: messageId, now, text: input.text, readCoverage });
        // "Whole month, or just the games left?" ends the reply: logged as
        // MatchTime's question, so the answer is read against it.
        if (r.coverageAsk && r.replyText) await askCoverageInHq({ orgId: org.id, ...r.coverageAsk, text: r.replyText, now });
        console.log(`[admin-group] ${messageId}: somebody put on the month: ${r.outcome}${r.coverageAsk ? " (asked what he covers)" : ""}`);
        return { route: null, outcome: r.outcome, replyText: r.replyText };
      }
      if (input.organiser && reading?.kind === "list") {
        const { proposeMonthSeedPaste } = await import("./month-seed-read");
        const seeded = await proposeMonthSeedPaste({ orgId: org.id, lang, messageId, organiserUserId: input.senderUserId, text: input.text, now, list: reading.list });
        if (seeded) {
          await recordMatchTimeQuestion({ orgId: org.id, askRef: listAskRef(messageId), text: seeded.replyText, now });
          return { route: null, outcome: seeded.outcome, replyText: seeded.replyText };
        }
      }
    }
    const [pending, body] = await Promise.all([loadPending(org.id, now, lang, input.poolEnv), nameMentions(org.id, input.text, input.mentionNames)]);
    const replyShown: QuotedGroupMessage | null = reply && quotedIsMatchTime && reply.author ? { ...reply, author: null } : reply;
    // The score MatchTime is waiting for, shown to the router as context
    // (`admin-group-score.ts`). The router reads the message with it; no
    // code decides from the words that a message is the score (2026-10-30).
    const score = await hqScoreRouting({
      orgId: org.id,
      lang,
      now,
      momByOrganisers: organisersPickMom(org),
    });
    // A reply to MatchTime's own Man of the Match question ("Who was Man
    // of the Match?", "Which Ali...?") answers it, whatever the router
    // calls the name: the score handling reads it (2026-10-18). Decided
    // from the quoted row's question ref, never from the words.
    const quotedRow = quotedIsMatchTime && hit.row?.fromMatchTime ? hit.row : null;
    const answersMomAsk = !!quotedRow?.askRef?.startsWith("mom:") && organisersPickMom(org);
    // A reply to MatchTime's own pairing notice answers it ("1", "2",
    // "evet", "no thanks"), whatever the router would call it: decided from
    // the quoted row's question ref, as the Man of the Match answer is, and
    // read by the pairing reader against the notice (2026-10-21). No router
    // call: the ref already says what the message is about.
    const pairingRef = quotedRow?.askRef && parsePairingNoticeKey(quotedRow.askRef) ? quotedRow.askRef : null;
    if (pairingRef && quotedRow) {
      const r = await answerPairingInHq({
        ref: pairingRef,
        orgId: org.id,
        text: input.text,
        senderUserId: input.senderUserId,
        noticeText: quotedRow.text,
        noticeAt: quotedRow.createdAt,
        quoted: true,
        now,
      });
      console.log(`[admin-group] ${messageId}: a reply to the pairing notice: ${r?.outcome ?? "not an answer"}`);
      return r ? { route: null, outcome: r.outcome, replyText: r.replyText } : null;
    }
    // A line its author edited keeps its row (the safe-YES rule above reads
    // it) but no words: never shown to a model as a blank line (2026-11-16).
    const recent = log.filter((r) => r.text.trim() !== "" && now.getTime() - r.createdAt.getTime() <= RECENT_MS).slice(-RECENT_MAX);
    // The extractors' recent chat: MatchTime's own lines as MatchTime, an
    // organiser's under his roster name (never a pushname), the way the
    // players' group's lines are named (`group-chat-history.ts`).
    const names = await rosterLabels(recent.filter((r) => !r.fromMatchTime).map((r) => r.senderUserId)).catch(
      () => new Map<string, string | null>(),
    );
    const history = recent.map((r) => ({
      author: r.fromMatchTime ? "MatchTime" : r.senderUserId ? (names.get(r.senderUserId) ?? null) : null,
      body: r.text,
    }));
    // MatchTime's last line in HQ. A reply's quoted message is shown to
    // every extractor beside it (`replyShown`), whoever wrote it.
    const lastHqPost = [...log].reverse().find((r) => r.fromMatchTime && r.text.trim() !== "")?.text ?? null;
    const capped = (await getAiBudgetStatus(org.id).catch(() => null))?.capped ?? false;

    // Every message goes to the shared router first. A list of names, a
    // one-line change and a pasted squad alike: what it is about who plays
    // is then the HQ squad reader's (`readWhoPlays` below), never code's
    // (2026-10-30: the name-list parser that once skipped the router is gone).
    const gate = await gateBatch(
      [
        {
          waMessageId: messageId,
          body,
          authorName: input.senderName,
          organisers: { context: organisersContext({ pending, recent, score: score.waiting }), senderIsOrganiser: input.organiser },
          ...(replyShown ? { reply: replyShown } : {}),
        },
      ],
      {
        now,
        capped,
        ...(input.deps?.routerModel ? { model: input.deps.routerModel } : {}),
      },
    );
    // What the router said, kept on the message's HQ row (2026-10-24,
    // `admin-group.ts`): FNF's "Glazers OUT" could not be explained from
    // the database, as HQ messages are not AnalyzedMessage rows.
    traceRouting(gate);
    const routed = gate.routes.find((r) => r.messageId === messageId);
    const route = routed?.route ?? null;
    // The source says whether the model chose the route or a fallback did
    // (a failed or unparseable router call is `unsure`, source "fallback").
    // Without it the 2026-10-16 FNF incident could not tell the two apart.
    // The router's degradations go on the SAME line (2026-10-18): `vercel
    // logs` shows one line per request, so the separate lines that said why
    // a fallback happened (an id echoed wrong) were only in the dashboard.
    // Ids, routes and errors only, never the message text.
    const why = gate.degradations.length ? `; router: ${gate.degradations.map((d) => d.detail).join(" | ")}` : "";
    console.log(
      `[admin-group] ${messageId}: routed ${route ?? "nowhere"} by ${routed?.source ?? "nothing"} (${pending.length} waiting${input.quoted ? ", a reply" : ""})${why}`,
    );
    const said = (outcome: string, replyText: string | null): Understood => ({ route, outcome, replyText });
    // "I can't do that from this group": one short line, and not again while
    // it was said here in the last few hours (the log keeps a day).
    const notHere = async (): Promise<Understood> => {
      const saidLately = log.some(
        (r) => r.fromMatchTime && r.waMessageId.startsWith(NOT_HERE_ID_PREFIX) && now.getTime() - r.createdAt.getTime() <= NOT_HERE_QUIET_MS,
      );
      if (saidLately) {
        console.log(`[admin-group] ${messageId}: not done here, said lately: silent`);
        return said("hq-not-here", null);
      }
      await recordMatchTimeLine({ orgId: org.id, idPrefix: NOT_HERE_ID_PREFIX, text: s.hq_not_here, now });
      return said("hq-not-here", s.hq_not_here);
    };

    // Someone in HQ who is not an owner or admin (2026-10-16): questions,
    // help and the graphics are theirs too; anything that changes the club
    // beyond who plays is not. A tagged message asking MatchTime for such a
    // change (approve, balancer, ask_group, admin_ops, a recorded score)
    // gets one line naming who can.
    // `actor` is set only for an organiser.
    const actor = input.organiser ? input.senderUserId : null;
    // Who plays is open to everyone in the club here (2026-10-20, Kemal and
    // FNF's Raihan, after a player's "Naim is out" did nothing): putting
    // someone in, taking them out, the bench. Recorded as the sender's own.
    const squadActor = squadActorOf(input);
    // The money collector runs the payments: a free place is theirs to ask
    // for and to say YES to, even when they are not an admin (review of
    // #301, item 8). Nothing else is.
    const feeActor = actor ?? (input.senderUserId && input.senderUserId === org.paymentHolderId ? input.senderUserId : null);
    // The line names what was asked (2026-11-08), from the path: each
    // caller passes its kind; unknown is "do that".
    const onlyOrganisers = async (kind: OrganisersOnlyKind = "other"): Promise<Understood> =>
      said("hq-only-organisers", await onlyOrganisersLine(org.id, lang, kind));
    // Who may say YES to what is waiting: an organiser to anything; the
    // collector to a free place; the member who pasted a list to that list
    // (2026-10-20: anyone who may paste confirms their own paste).
    const mayApprove = (i: PendingWithLabel): boolean =>
      !!actor || (i.kind === "fee" ? !!feeActor : i.kind === "list" && !!squadActor && i.by === squadActor);
    const base = (senderUserId: string) => ({ orgId: org.id, lang, messageId, senderUserId, now });
    // The players' group's own score handling, with HQ's context
    // (`admin-group-score.ts`). Anyone may report; only an organiser may
    // change a recorded result.
    const scoreHere = async (): Promise<Understood | null> => {
      const r = await answerHqScore({
        orgId: org.id,
        lang,
        messageId,
        body,
        senderUserId: input.senderUserId,
        senderName: input.senderName,
        organiser: input.organiser,
        // Past the gate: tagged, so asked of MatchTime.
        addressed: true,
        // HQ's open "which team won?" is what MatchTime is WAITING to hear
        // there: the fact an answer needs (review of #476).
        answersWaitingQuestion: score.waiting?.kind === "which-team",
        history,
        reply: replyShown,
        now,
        ...(input.deps?.extractorModel ? { deps: { model: input.deps.extractorModel } } : {}),
      });
      if (r === "organisers-only") return onlyOrganisers("score");
      return r ? { route: "score", outcome: r.outcome, replyText: r.replyText } : null;
    };
    // The players' group's own question answering, for the organisers
    // (`admin-group-question.ts`). Null when it answers nothing.
    const hqGates = hqHelpGates(org, input.poolEnv);
    // Asked once per message (review of #613): a squad change that also
    // asks ("Glazers is out now. @Match Time what is the list?") answers it
    // after the change, and the router's own question part then reuses that
    // one answer instead of asking again.
    let questionAnswered: ReturnType<typeof answerQuestionOnce> | null = null;
    const answerQuestion = () => (questionAnswered ??= answerQuestionOnce());
    // What the other parts of this message already did, in the order they
    // ran, for the unified answer (review of #626, as the players' group):
    // done, or answered without doing.
    const doneSoFar: AlsoDonePart[] = [];
    const noteDone = (u: { outcome: string; replyText: string | null } | null) => {
      const p = u ? hqAlsoDonePart(u) : null;
      if (p && !doneSoFar.some((d) => d.text === p.text)) doneSoFar.push(p);
    };
    const answerQuestionOnce = (deadEnd: { why: string | null } | null = null) =>
      answerHqQuestion({
        ...(deadEnd ? { deadEnd } : {}),
        ...(doneSoFar.length ? { alsoDone: [...doneSoFar] } : {}),
        orgId: org.id,
        lang,
        messageId,
        body,
        senderUserId: input.senderUserId,
        senderName: input.senderName,
        now,
        history,
        // An open question reads HQ's own week of chat (Kemal, 2026-11-10).
        weekChat: async () => (await import("./week-chat")).hqWeekChat({ orgId: org.id, now, messageId }),
        lastBotPost: lastHqPost,
        reply: replyShown,
        gates: hqGates,
        ...(input.poolEnv ? { poolEnv: input.poolEnv } : {}),
        ...(input.deps?.extractorModel ? { deps: { model: input.deps.extractorModel } } : {}),
      });
    // A DEAD END (2026-11-17, `dead-end-answer.ts`): a tagged message HQ has
    // no action for is handed to the unified answer, told NOT DONE and shown
    // the HQ menu, instead of a canned line. The line (`fallback`) is said
    // only when that answer fails.
    const deadEnd = async (fallback: () => Promise<Understood | null> | Understood | null, why: string | null = null): Promise<Understood | null> => {
      const r = await answerQuestionOnce({ why });
      if (r) return said(r.outcome, r.replyText);
      return fallback();
    };

    // A squad change that ALSO asks MatchTime something (FNF HQ 2026-10-24:
    // "Glazers is out now.\n\n@Match Time what is the list?" was routed
    // other_att and the tagged question went unanswered). The attendance
    // extractor says so (its "question" side request, the shared pipeline's
    // way of keeping a second fact); the question answering above answers it,
    // AFTER the change so the list is the new one, in the same reply.
    const withItsQuestion = async (change: AdminSquadChangeResult): Promise<Understood | null> => {
      if (change.alsoAsks === true && change.handled) noteDone({ outcome: change.outcome, replyText: change.replyText });
      const answered = change.alsoAsks === true ? await answerQuestion() : null;
      if (change.alsoAsks === true) console.log(`[admin-group] ${messageId}: also asks MatchTime: ${answered ? answered.outcome : "nothing answered"}`);
      if (!change.handled) return answered ? said(answered.outcome, answered.replyText) : null;
      if (!answered) return said(change.outcome, change.replyText);
      return said(`${change.outcome}+${answered.outcome}`, `${change.replyText}\n\n${answered.replyText}`);
    };

    // HQ'S ONE MODEL DOOR FOR WHO PLAYS (2026-10-30, Kemal: "I don't want
    // any string parsing at all"). A message the router sends to the squad
    // is read by the HQ squad reader (`hq-squad-reader.ts`), one line or
    // many, with the squad, the teams and HQ's recent messages: the whole
    // squad (a proposal for YES), a change (the shared attendance engine,
    // from the reader's facts), the teams (the teams' handling), or the
    // members' own talk (nothing). It replaces the attendance extractor
    // here, so a squad message costs the router and this one call, as it
    // did; a multi-line message no longer pays for a reading before the
    // router. A failed read is "other": nothing is done.
    const readWhoPlays = async (actorId: string): Promise<HqSquadRead> => {
      const read = await readHqSquad({ orgId: org.id, lang, messageId, text: body, senderUserId: actorId, now, quoted: input.quoted, addressed: true });
      seen.reading = readingTrace(read.reading);
      return read;
    };
    /** What the reading does; "teams" for the teams' handling, null for
     *  nothing done. */
    const whoPlays = async (actorId: string, read: HqSquadRead): Promise<Understood | "teams" | null> => {
      const r = read.reading;
      if (r.kind === "teams") return "teams";
      if (r.kind === "squad") {
        const pasted = await proposeSquadPaste({ orgId: org.id, lang, messageId, text: body, senderUserId: actorId, now, read });
        if (pasted === "teams" || pasted === null) return pasted;
        let replyText = pasted.replyText;
        if (pasted.outcome === "paste-proposed") {
          // The list is now the question: teams waiting for YES are set aside.
          const setAside = await setAsideTeamProposal(org.id);
          if (setAside > 0) replyText = `${replyText} ${s.tp_teams_set_aside}`;
          await recordMatchTimeQuestion({ orgId: org.id, askRef: listAskRef(messageId), text: replyText, now });
        }
        return { route, outcome: pasted.outcome, replyText };
      }
      if (r.kind !== "change") {
        console.log(`[admin-group] ${messageId}: ${route} read as other (${r.why}): nothing to change`);
        return null;
      }
      // A replacement for a player on the teams of the game just played (on
      // its day, after kickoff) fixes that game's line-up, an organiser's
      // change to the teams; any other change is the next game's, as before
      // (`played-game-rules.ts`, Kemal 2026-11-10).
      const fixed = await replaceOnPlayedGame({ ...base(actorId), changes: r.changes, organiser: !!actor });
      if (fixed === "organisers-only") return onlyOrganisers("teams");
      if (fixed) return said(fixed.outcome, fixed.replyText);
      const change = await handleAdminSquadChange({
        ...base(actorId),
        text: input.text,
        namedBody: body,
        mentionNames: input.mentionNames,
        senderName: input.senderName,
        sentAt: input.sentAt,
        route: route ?? "other_att",
        reading: r,
        addressed: true,
        organiser: input.organiser,
        reply: replyShown,
      });
      return withItsQuestion(change);
    };

    // The stored team sheet a reply to MatchTime quotes (2026-10-30), read
    // once: by the quoted post's id, never from the words.
    let quotedSheetRead: ReturnType<typeof quotedTeamSheet> | null = null;
    const quotedSheet = () =>
      (quotedSheetRead ??= quotedIsMatchTime && input.quoted
        ? quotedTeamSheet(org.id, { messageId: input.quoted.messageId ?? null, text: quotedWords, fromMatchTime: true })
        : Promise.resolve(null));

    // The teams (a teams route, or a squad message the HQ squad reader read
    // as about the teams): the teams extractor, then `team-proposal.ts`.
    // Tagged (the gate above), so a build or a change is asked of MatchTime.
    // Once per message: a message with several instructions can reach the
    // teams from its squad part and its teams part (2026-11-16).
    let teamsAnswered: Promise<Understood | null> | null = null;
    const teamsHere = (): Promise<Understood | null> => (teamsAnswered ??= teamsHereOnce());
    const teamsHereOnce = async (): Promise<Understood | null> => {
      if (!actor) return onlyOrganisers("teams");
      if (!weekly) return notHere();
      const model = input.deps?.extractorModel ?? extractorStubFromEnv() ?? anthropicModel();
      const extracted = await extractForRouteTraced("balancer", model, "balancer", {
        id: messageId,
        body,
        authorName: input.senderName,
        tagged: true,
        history,
        lastBotPost: lastHqPost,
        reply: replyShown,
        members: await teamsMembersNamed(org.id, body),
        now,
      });
      if (extracted.facts.kind !== "teams") {
        console.log(`[admin-group] ${messageId}: the teams extractor gave nothing (${extracted.degradations.length} degradation(s))`);
        return null;
      }
      const command = teamCommandFromFacts(extracted.facts);
      // A form note (2026-11-10): how a player will play in the next match,
      // or a change to the amount MatchTime said. The sender is an organiser
      // (HQ's teams need one), so the amount is stored for whoever it names
      // and said (`form-note.ts`); said only when MatchTime makes the teams.
      if (command.kind === "form") {
        const line = await formNoteReplyFor({
          orgId: org.id,
          now,
          lang,
          facts: extracted.facts,
          sender: { userId: actor, name: input.senderName ?? null, isOrganiser: true },
          body,
          messageId,
        });
        return line === null ? null : said("form-noted", line);
      }
      if (command.kind === "unclear") {
        return extracted.facts.action === "rename" || extracted.facts.action === "clear"
          ? notHere()
          : said("teams-which-players", s.tp_which_players);
      }
      const r = await handleTeamCommand({
        ...base(actor),
        command,
        body,
        senderName: input.senderName ?? null,
        addressed: true,
        quotedSheet: command.kind === "restore" ? await quotedSheet() : null,
      });
      // "teams-not-asked": a build nobody asked MatchTime for. Silent.
      return r.replyText === null ? null : said(r.outcome, r.replyText);
    };

    // The shared admin extractor on this message, told truly whether the bot
    // was tagged. Null when its call fails or it reads nothing. Read once:
    // an answer to the source question that is not one (2026-10-28) falls
    // through to its route, which reuses the same reading.
    let adminFactsRead: Promise<AdminFacts | null> | null = null;
    const readAdminFacts = (): Promise<AdminFacts | null> => (adminFactsRead ??= readAdminFactsOnce());
    // The club's games to come, as the admin extractor is shown them
    // (2026-11-10, move_game): its game number is checked against this list.
    let gamesShown: GameToCome[] = [];
    const readAdminFactsOnce = async (): Promise<AdminFacts | null> => {
      const model = input.deps?.extractorModel ?? extractorStubFromEnv() ?? anthropicModel();
      gamesShown = (await loadGamesToCome(org.id, now).catch(() => null)) ?? [];
      const extracted = await extractForRouteTraced("admin_ops", model, "admin_ops", {
        id: messageId,
        body,
        authorName: input.senderName,
        tagged: true,
        history,
        lastBotPost: lastHqPost,
        reply: replyShown,
        games: gamesToComeLines(gamesShown),
        now,
      }).catch(() => null);
      return extracted?.facts.kind === "admin" ? extracted.facts : null;
    };
    // The MatchTime player pool (local player pool L10): asked in words
    // ("ask the pool", "find someone nearby"), for the club's next match,
    // through the match page tick's own function (`pool-ask-words.ts`).
    // An organiser's alone; a weekly club's (as asking the group is).
    /** The game a size switch of this message changed (2026-11-23, review of
     *  #629): an ask later in the same message is for that game, not the
     *  club's next one. Null: the next one, as always. */
    let switchedMatchId: string | null = null;
    const askPoolInWords = async (): Promise<Understood> => {
      if (!actor) return onlyOrganisers("players");
      if (!weekly) return notHere();
      const r = await askPoolFromWords({ orgId: org.id, userId: actor, via: "words", lang, now, env: input.poolEnv, remember: { askMessageId: messageId }, ...(switchedMatchId ? { matchId: switchedMatchId } : {}) });
      return said(r.outcome, r.replyText);
    };
    // "@Match Time DM these people" (2026-11-09): the club's invite to the
    // people tagged in this message, the one it quotes (a forwarded message
    // included), or the one above in HQ, through the players' group's own
    // door (`named-invite.ts`). An organiser's alone. A tick only when
    // somebody was DM'd.
    const dmTagged = async (): Promise<Understood> => {
      if (!actor) return onlyOrganisers("players");
      // The door never throws; a test seam might. Either way a short line,
      // never silence (review #10).
      const door = input.deps?.dmNamedPeople ?? dmNamedPeople;
      const r = await door({
        orgId: org.id,
        chatId: input.chatId ?? "",
        lang,
        message: {
          waMessageId: messageId,
          sentAt: input.sentAt ?? now,
          mentionNames: input.mentionNames,
          // Raw JIDs (Pi builds from 2026-11-09): with the bot's tag among
          // them, so a tag the Pi could not name is counted, never a
          // fall-back to an older message (review #1).
          mentions: input.mentions,
          // HQ acts on a real tag only, so MatchTime is tagged here.
          botMentioned: true,
          quotedMessageId: input.quoted?.messageId ?? null,
        },
        requesterUserId: actor,
      }).catch((err: unknown) => {
        console.error(`[admin-group] ${messageId}: DM to the people tagged failed:`, err instanceof Error ? err.message : "failed");
        return { outcome: "named-failed", replyText: namedInviteReply({ kind: "failed" }, lang), invited: 0, from: null, matchId: null };
      });
      return said(r.invited > 0 ? "hq-named-done" : `hq-${r.outcome === "named-done" ? "named-none-sent" : r.outcome}`, r.replyText);
    };

    // WHERE THE PLAYERS COME FROM (Kemal, 2026-10-28: "stricter"; ask when
    // in limbo). `ask-source-rules.ts`: the places the words named are
    // asked, each through its own door, in one reply ("partner clubs and
    // the pool": the partners first, so the pool joins their round, and
    // both are asked now, Kemal 2026-10-29); a request that names none, from a club with
    // partner clubs or the pool, gets ONE question (logged as MatchTime's),
    // and nothing is asked of anybody. An organiser's, weekly club's alone,
    // as each ask is.
    const askOne = async (source: RecruitSource, organiser: string, clubRef: string | null): Promise<Understood> => {
      if (source === "pool") return askPoolInWords();
      if (source === "partners") {
        const r = await askPartnersFromWords({ orgId: org.id, requestedByUserId: organiser, via: "hq", clubRef, sourceMessageId: messageId, lang, now, ...(switchedMatchId ? { matchId: switchedMatchId } : {}) });
        return said(r.outcome, r.replyText);
      }
      const r = await askPlayersGroup({ orgId: org.id, lang, messageId, now });
      return said(r.outcome, r.replyText);
    };
    const askFromSources = async (sources: RecruitSource[], organiser: string, clubRef: string | null): Promise<Understood> => {
      const done: Understood[] = [];
      for (const source of sources) done.push(await askOne(source, organiser, clubRef));
      if (done.length === 1) return done[0];
      console.log(`[admin-group] ${messageId}: players asked for from ${sources.join("+")}: ${done.map((d) => d.outcome).join(", ")}`);
      return said(
        done.map((d) => d.outcome).join("+"),
        done.reduce<string | null>((text, d) => mergeOneReply(text, d.replyText), null),
      );
    };
    const askWhichIfUnsaid = async (facts: AdminFacts | null): Promise<Understood | null> => {
      if (!actor || !weekly || facts?.action !== "recruit" || !facts.sourceUnsaid) return null;
      const d = decideRecruitSource(facts, await sourcesAvailable(org.id, input.poolEnv));
      if (d.kind !== "ask-which") return null;
      console.log(`[admin-group] ${messageId}: players asked for, no source named: asking which (${d.options.join("+")})`);
      return said("hq-ask-source", await askWhichSource({ orgId: org.id, lang, options: d.options, now }));
    };
    // SETTING THE PITCH, OR "TRY AGAIN" AFTER A REFUSAL (2026-10-28, Kemal:
    // every admin feature by WhatsApp). Read on admin_ops and ask_group (the
    // router sends "added the venue location" to either), and for an answer
    // to MatchTime's own list of places. An organiser's alone.
    // "Try again" makes the organisers' stored ask again through the same
    // doors as an ask in words; nothing stored, one short line. A number
    // picked from the list is that place of the list's OWN words (`list`).
    const venueOrRetry = async (facts: AdminFacts, list: HqLogRow | null): Promise<Understood | null> => {
      if (!actor) return onlyOrganisers(organisersOnlyKindOfAction(facts.action));
      if (facts.action === "set_venue") {
        const listWords = list ? parseVenuePickRef(list.askRef) : null;
        const choice = facts.venueChoice ?? null;
        const words = listWords && choice ? listWords : (facts.venueName ?? listWords);
        const r = await (input.deps?.setVenueFromWords ?? setVenueFromWords)({ orgId: org.id, userId: actor, words, choice, lang, now });
        if (r.outcome === "venue-which" && words) await recordHqVenueList({ orgId: org.id, words, text: r.replyText, now });
        return said(`hq-${r.outcome}`, r.replyText);
      }
      const stored = await (input.deps?.latestAskForRetry ?? latestAskFromRecords)({ orgId: org.id, where: "hq", now }).catch(() => null);
      const again = retryFactsOf(stored, now);
      const places = again ? otherPlacesNamed(again) : null;
      console.log(`[admin-group] ${messageId}: try again: ${places ? `repeating the last ask (${places.join("+")})` : "nothing stored to repeat"}`);
      if (!places) return said("hq-retry-nothing", adminVenueCopy(lang).nothingToRetry);
      return askFromSources(places, actor, again?.clubRef ?? null);
    };
    /** The places a recruit names besides the club's own players, or null. */
    const otherPlacesNamed = (facts: AdminFacts | null): RecruitSource[] | null => {
      if (facts?.action !== "recruit") return null;
      const named = namedSources(facts);
      return named && named.some((x) => x !== "club") ? named : null;
    };

    // "Dan covers the whole month": every player named, through
    // `month-coverage-words.ts` (defined here: the readers below use it).
    const coverageWordsHere = async (f: AdminFacts, by: string) => {
      const r = await applyMonthCoverageWords({
        orgId: org.id,
        lang,
        refs: f.coveredRefs ?? [],
        coverage: f.coverage ?? null,
        body,
        senderName: input.senderName ?? null,
        senderUserId: by,
        now,
        // Kemal, 2026-11-18: a change that affects money waits for YES.
        askFirst: true,
      });
      for (const a of r.asks ?? []) await askCoverageInHq({ orgId: org.id, ...a, text: r.replyText, now });
      if (r.confirm) await askCoverageChangeInHq({ orgId: org.id, change: r.confirm, text: r.replyText, now });
      return r;
    };
    // THE ADMIN EXTRACTOR'S READING, CARRIED OUT (hoisted 2026-11-23, review
    // of #629): the admin_ops route and EVERY other reader of the admin
    // extractor here (ask_group, the answers to MatchTime's questions, the
    // follow-up to the organisers' ask) do a reading of several actions
    // through this, so a later action is never dropped or acted on alone.
    // ONE ACTION of what the message asks, through its own door, with
    // its own gates. `several`: one part of several (another route's
    // part, or another action of this message), never a dead end alone.
    const adminAction = async (facts: AdminFacts | { kind: "none" }, several: boolean): Promise<Understood | null> => {
      // The people tagged (2026-11-09, "DM these people"): their invite,
      // never a place asked. An organiser's alone (not the collector's).
      if (facts.kind === "admin" && facts.action === "recruit" && facts.namedPeople) return dmTagged();
      // Another place named: the MatchTime player pool (L10, "get us a
      // player from the app"), another club's players (slice S6, "ask
      // Sutton if anyone can play"), or several ("partner clubs and the
      // pool", 2026-10-28). Each through the shared door every surface
      // uses (`pool-ask-words.ts`, `partner-ask-words.ts`); an
      // organiser's alone, like ask_group (the collector may not).
      const places = facts.kind === "admin" ? otherPlacesNamed(facts) : null;
      if (places) {
        if (!actor) return onlyOrganisers("players");
        return askFromSources(places, actor, facts.kind === "admin" ? (facts.clubRef ?? null) : null);
      }
      // The club's own players, as one action of several (review of #629:
      // the ask_group route's own door, so a message read with several
      // actions asks the group as ask_group would).
      if (several && facts.kind === "admin" && facts.action === "recruit" && facts.ownClub) {
        if (!actor) return onlyOrganisers("players");
        if (!weekly) return notHere();
        const r = await askPlayersGroup({ orgId: org.id, lang, messageId, now });
        return said(r.outcome, r.replyText);
      }
      // Setting the pitch, or "try again" after a refusal (2026-10-28).
      if (facts.kind === "admin" && (facts.action === "set_venue" || facts.action === "retry_ask")) return venueOrRetry(facts, null);
      // Players asked for, no source named (2026-10-28): an organiser's
      // question back when the club has partners or the pool; otherwise
      // the one line below, as before.
      if (facts.kind === "admin" && facts.action === "recruit" && facts.sourceUnsaid) {
        if (!actor) return onlyOrganisers("players");
        const which = await askWhichIfUnsaid(facts);
        if (which) return which;
      }
      // Calling a match off, or putting it back on (2026-10-22): an owner's
      // or admin's alone (the collector may not), weekly or monthly (a
      // monthly club's cancelled-week credits come with it, 2026-10-29).
      // The one path the web page uses (`match-cancel.ts`).
      // A season break (2026-10-29): "no football in December", "we're
      // back mid January". An organiser's alone, like a cancel.
      // Quiet hours (2026-10-31): off, on, or new times, through the
      // settings page's own save core. An organiser's alone.
      if (facts.kind === "admin" && facts.action === "quiet_hours") {
        if (!actor) return onlyOrganisers("settings");
        const r = await applyQuietHoursWords({ orgId: org.id, off: facts.quietOff === true, from: facts.quietFrom ?? null, to: facts.quietTo ?? null, lang, now });
        return said(`hq-${r.outcome}`, r.replyText);
      }
      // A game's fewest and most players (2026-11-03, the Vets play 6, 7
      // or 8 a side), through the activities page's own save core; and
      // one game switched to another size, through the switch page's own
      // core. An organiser's alone.
      if (facts.kind === "admin" && facts.action === "player_numbers") {
        if (!actor) return onlyOrganisers("settings");
        const r = await applyPlayerRangeWords({ orgId: org.id, ...playerRangeWordsOf(facts), lang });
        return said(`hq-${r.outcome}`, r.replyText);
      }
      // No squad limit, or a limit back (2026-11-17, the Vets), through
      // the settings page's own core (`open-squad-save.ts`). An
      // organiser's alone.
      if (facts.kind === "admin" && facts.action === "open_squad") {
        if (!actor) return onlyOrganisers("settings");
        const { setOpenSquad } = await import("./open-squad-save");
        const r = await setOpenSquad({ orgId: org.id, on: facts.openSquadOff !== true, actorUserId: actor, now });
        return said(`hq-${r.outcome}`, r.replyText);
      }
      if (facts.kind === "admin" && facts.action === "switch_format") {
        if (!actor) return onlyOrganisers("settings");
        // HQ acts on a real tag only; the suggestion is the players' group's.
        const r = await applySwitchFormatWords({ orgId: org.id, perSide: perSideOf(facts), matchDay: facts.matchDay?.trim() || null, actorUserId: actor, via: "hq", lang, now, explicit: true });
        if (r.matchId && r.outcome.startsWith("format-switched")) switchedMatchId = r.matchId;
        return r.replyText ? said(`hq-${r.outcome}`, r.replyText) : null;
      }
      // A game's day or time (2026-11-10, Kemal: "@Match Time move
      // Monday's game to 8:15", "from now on we kick off at 8:15"): one
      // game, or the weekly game from now on, through the one place a
      // kickoff moves (`game-move-words.ts`, `activity-kickoff-move.ts`,
      // the activities page's own code). Quiet: nothing is posted in the
      // players' group. An organiser's alone. "Which game?" is recorded
      // as MatchTime's line, so the answer is read with it.
      if (facts.kind === "admin" && facts.action === "move_game") {
        if (!actor) return onlyOrganisers("settings");
        const r = await applyMoveGameWords({ orgId: org.id, words: moveGameWordsOf(facts), games: gamesShown, lang, now });
        if (r.outcome.startsWith("game-move-which") || r.outcome === "game-move-say-what") {
          await recordMatchTimeLine({ orgId: org.id, idPrefix: GAME_MOVE_LINE_PREFIX, text: r.replyText, now });
        }
        return said(`hq-${r.outcome}`, r.replyText);
      }
      if (facts.kind === "admin" && facts.action === "season_break") {
        if (!actor) return onlyOrganisers("settings");
        const { applySeasonBreakWords } = await import("./season-break-words");
        const r = await applySeasonBreakWords({ orgId: org.id, breakMonths: facts.breakMonths ?? [], playMonths: facts.playMonths ?? [], lang, now });
        return { route, outcome: r.outcome, replyText: r.replyText };
      }
      if (facts.kind === "admin" && (facts.action === "cancel_match" || facts.action === "restore_match")) {
        // Kemal, 2026-10-22: "it only acts when an admin tags it" (the gate).
        if (!actor) return onlyOrganisers(facts.action === "cancel_match" ? "cancel" : "restore");
        const r = await hqCancelOrRestore({
          orgId: org.id,
          lang,
          mode: facts.action === "cancel_match" ? "cancel" : "restore",
          dayPhrase: facts.matchDay ?? null,
          pastGame: facts.pastGame === true,
          addressed: true,
          now,
          // Every game up to a date, or the break over (2026-12-05,
          // cancel-until.ts): the same gate, the same door.
          ...(facts.everyGame ? { range: { everyGame: true, untilDate: facts.untilDate ?? null, backFrom: facts.backFrom ?? null } } : {}),
        });
        return r ? said(r.outcome, r.replyText) : null;
      }
      // What a monthly regular covers (2026-11-16, Kemal: "Dan covers the
      // whole month"): the months page's own write, through
      // `month-coverage-words.ts`; words that say neither get ONE
      // question, logged there. An organiser's alone, a monthly club's.
      if (facts.kind === "admin" && facts.action === "month_coverage") {
        if (!actor) return onlyOrganisers();
        if (weekly) return notHere();
        const r = await coverageWordsHere(facts, actor);
        return said(`hq-${r.outcome}`, r.replyText);
      }
      if (facts.kind === "admin" && facts.action === "fee_waiver") {
        if (!feeActor) return onlyOrganisers();
        // MatchTime ASKS; the YES applies it (review of #301, item 2).
        const r = await proposeFeeFreeInHq({
          orgId: org.id,
          lang,
          refs: facts.coveredRefs ?? [],
          undo: facts.undo === true,
          dayPhrase: facts.matchDay ?? null,
          senderUserId: feeActor,
          body,
          senderName: input.senderName ?? null,
          messageId,
          now,
        });
        return said(r.outcome, r.replyText);
      }
      console.log(`[admin-group] ${messageId}: admin_ops read as ${facts.kind === "admin" ? facts.action : facts.kind}, not done from HQ`);
      // Nothing MatchTime has does it ("other", or nothing read): a dead
      // end. A known action done elsewhere keeps "not from this group".
      // One part of several is not a dead end: the message's other parts
      // speak for it, and "no part did anything" is decided below.
      if (!several && (facts.kind !== "admin" || facts.action === "other")) {
        return deadEnd(notHere, facts.kind === "admin" ? ADMIN_NO_ACTION_WHY : "MatchTime could not read what it asks");
      }
      return notHere();
    };
    const adminOpsRead = async (read: AdminFacts | { kind: "none" }, several: boolean): Promise<Understood | null> => {
      // SEVERAL ACTIONS IN ONE MESSAGE (2026-11-23, Sutton FC: "switch to
      // 5aside, then invite local player pool for the remaining slots"
      // did the switch alone). The extractor lists them in the order
      // asked; each is done here in that order, each seeing what the one
      // before changed, and the message gets ONE reply (`joinHqActions`).
      // An "other" among them is named as not done, never guessed at.
      if (read.kind !== "admin" || (read.then?.length ?? 0) === 0) return adminAction(read, several);
      const { then, ...firstAction } = read;
      const actions: AdminFacts[] = [firstAction, ...(then ?? [])];
      // A later action runs only on what the ones before it did
      // (`letsNextActionRun`); an "other" neither runs nor holds back.
      const results: Array<Understood | null> = [];
      let held = false;
      for (const a of actions) {
        if (held || a.action === "other") {
          results.push(null);
          continue;
        }
        const r = await adminAction(a, true);
        results.push(r);
        if (!r || !letsNextActionRun(r.outcome)) held = true;
      }
      return joinHqActions({ route, actions, results, lang, otherRoutes: several });
    };

    // A message the router could not place while the score waits is read
    // by the score handling, which says nothing unless it is the score.
    const unsureWhileScoreWaits = !!score.waiting && route === "unsure";
    // AN ANSWER TO "WHO SHALL I ASK FOR PLAYERS?" (2026-10-28), in the place
    // of one by the safe-YES rule's own tests (a reply quoting it, or the
    // next message after it), from an organiser: the admin extractor reads
    // the words against the question (MatchTime's last post), whatever the
    // router called them. A source named is asked; anything else is handled
    // as it would have been with no question asked.
    const sourceOptions = actor && weekly ? sourceQuestionAnswered({ quoted, log, now }) : null;
    if (sourceOptions && actor) {
      const answer = await readAdminFacts();
      if (answer?.then?.length) return adminOpsRead(answer, false);
      const picked = sourcesFromAnswer(answer);
      console.log(`[admin-group] ${messageId}: in the place of an answer to the source question: ${picked?.join("+") ?? "not an answer"}`);
      if (picked) return askFromSources(picked, actor, answer?.clubRef ?? null);
    }
    // AN ANSWER TO "WHOLE MONTH, OR JUST THE GAMES LEFT?" (2026-11-16), from
    // an organiser of a monthly club: the admin extractor reads the words,
    // whatever the router called them (review of #611):
    //   - it NAMES somebody: it is about that person, the one asked about
    //     or not ("Riley covers the whole month" right after a question
    //     about Ben changes Riley's, never Ben's);
    //   - it names nobody: the question a reply quotes, else the newest
    //     (`coverageAnswerTarget`), with the month and player from its ask
    //     ref; when it is not clear which, ONE line asks which player.
    // Anything else is handled as it would have been with no question.
    // "Dan covers the whole month": every player named, through
    // `month-coverage-words.ts`. Never a payment (round 4, option a). Any question it asks
    // is logged with the WHOLE reply as its words (round 4, item 4).
    const coverageTarget = actor && !weekly ? coverageAnswerTarget({ quoted, log, now }) : null;
    if (coverageTarget && actor) {
      const answer = await readAdminFacts();
      if (answer?.then?.length) return adminOpsRead(answer, false);
      let r: Awaited<ReturnType<typeof answerCoverageQuestion>> = null;
      if (answer?.action === "month_coverage" && (answer.coveredRefs ?? []).length > 0) {
        r = await coverageWordsHere(answer, actor);
      } else if (answer?.action === "month_coverage" && answer.coverage) {
        r =
          coverageTarget.kind === "asked"
            ? await answerCoverageQuestion({ orgId: org.id, lang, asked: coverageTarget, coverage: answer.coverage, now })
            : await askWhichCoveragePlayer({ orgId: org.id, lang, userIds: coverageTarget.userIds, log, now, quoted: !!quoted?.messageId || !!quoted?.text });
      }
      console.log(`[admin-group] ${messageId}: in the place of an answer to the coverage question (${coverageTarget.kind}): ${r?.outcome ?? "not an answer"}`);
      if (r) return said(`hq-${r.outcome}`, r.replyText);
    }
    // AN ANSWER TO MATCHTIME'S LIST OF PLACES (2026-10-28), by the same two
    // positional tests: read by the admin extractor whatever the router
    // said ("@Match Time 2" is often routed elsewhere). A pick sets the
    // pitch; anything else is handled as it would have been.
    const venueList = actor ? venueListAnswered({ quoted, log, now }) : null;
    if (venueList) {
      const answer = await readAdminFacts();
      if (answer?.then?.length) return adminOpsRead(answer, false);
      console.log(`[admin-group] ${messageId}: in the place of an answer to MatchTime's list of places: ${answer?.action ?? "not read"}`);
      if (answer?.action === "set_venue") return venueOrRetry(answer, venueList);
    }
    // A TAGGED FOLLOW-UP RIGHT AFTER THE ORGANISERS' ASK (2026-10-28): within
    // 15 minutes of their stored ask to the partner clubs or the pool, a
    // message the router sent elsewhere ("@Match Time added the venue
    // location" came back `none` once) is read by the admin extractor as
    // well. "Try again" or the pitch named is done; anything else carries on.
    if (actor && route !== "admin_ops" && route !== "ask_group") {
      const stored = await (input.deps?.latestAskForRetry ?? latestAskFromRecords)({ orgId: org.id, where: "hq", now }).catch(() => null);
      if (stored && now.getTime() - stored.at.getTime() <= RETRY_FOLLOWUP_MS && retryFactsOf(stored, now)) {
        const answer = await readAdminFacts();
        if (answer?.then?.length) return adminOpsRead(answer, false);
        console.log(`[admin-group] ${messageId}: a tagged follow-up to the organisers' ask (${route ?? "no route"}): ${answer?.action ?? "not read"}`);
        if (answer?.action === "retry_ask" || answer?.action === "set_venue") return venueOrRetry(answer, null);
      }
    }
    if (answersMomAsk) {
      if (route !== "score") console.log(`[admin-group] ${messageId}: a reply to the Man of the Match question; ${route ?? "nowhere"} -> score`);
      return scoreHere();
    }
    // One part of the message, by its route (several parts: below).
    // `several`: one part of a message with several instructions. Then a
    // part that finds nothing to do says nothing (no "didn't catch that",
    // no second question answering); the other parts speak, and a message
    // where no part did anything gets the one line below.
    // `squadPartDone`: that message's squad part has already been read.
    const byRoute = async (route: Route | null, opts: { several?: boolean; squadPartDone?: boolean } = {}): Promise<Understood | null> => {
      const { several = false, squadPartDone = false } = opts;
    switch (route) {
      case "approve": {
        // A LATE YES to a partner club's ask that closed before anyone here
        // approved it (FNF HQ, 2026-11-09: the asking club's round filled
        // while the approval question still sat here). Decided by the
        // question it answers (`lateQuestionRef`), never the words: nothing
        // is approved or posted, and the one line says it is no longer
        // needed. Not a reply while the score waits: the score reads it.
        const late = lateQuestionRef({ pending, quoted, log });
        const lateAskId = late && (quoted || !score.waiting) ? parsePartnerAskRef(late) : null;
        if (lateAskId) {
          const r = await answerClosedPartnerAskYes({ orgId: org.id, askId: lateAskId, lang, now });
          if (r) return said(r.outcome, r.replyText);
        }
        // Nothing is waiting for a YES, but the result is (2026-10-18 live
        // check: with "WAITING: ... who was Man of the Match" the router
        // called "MoM was Naim" and "Yellow won 7-4" approve). An approve
        // with nothing to approve, while the score or Man of the Match
        // waits, is read by the score handling first; only what it does
        // not own falls through to the YES rules below, unchanged.
        if (pending.length === 0 && score.waiting) {
          const r = await scoreHere();
          if (r && r.outcome !== "hq-not-understood" && r.outcome !== "hq-score-not-changed") {
            console.log(`[admin-group] ${messageId}: approve with nothing to approve, while the result waits: read as the result`);
            return r;
          }
        }
        // A YES-like reply to one of MatchTime's own team sheets is about
        // THAT sheet (2026-10-30, FNF HQ: "These are the final teams", to
        // Tuesday's sheet, meant those teams, and MatchTime asked for a YES
        // on Thursday's). Decided by the stored sheet the reply quotes:
        // the teams as they stand are approved; other teams of this game
        // come back as a proposal needing YES, and nothing is approved.
        const sheet = actor && weekly ? await quotedSheet() : null;
        if (sheet && actor) {
          const was = await compareQuotedSheet(org.id, sheet, now);
          console.log(`[admin-group] ${messageId}: a YES quoting a stored team sheet: ${was}`);
          if (was === "different") {
            const r = await handleTeamCommand({ ...base(actor), command: { kind: "restore" }, addressed: true, quotedSheet: sheet });
            return r.replyText === null ? null : said(r.outcome, r.replyText);
          }
          if (was === "same" && pending.some((i) => i.kind === "teams")) {
            const r = await answerTeamsYes(base(actor));
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
        }
        // A YES about a pasted list that was dropped because its message was
        // deleted (2026-11-15): said once. Only a YES quoting that list's
        // question, or the paster's own quoting nothing with nothing newer
        // since; any other YES goes on exactly as before.
        if (pending.length === 0) {
          const changed = await changedListNotice({ orgId: org.id, lang, now, senderUserId: actor ?? squadActor ?? null, quoted });
          if (changed) return said(changed.outcome, changed.replyText);
        }
        const decision = decideApproval({ pending, quoted, log, now });
        console.log(`[admin-group] ${messageId}: approval ${decision.kind}${"why" in decision ? ` (${decision.why})` : ""}`);
        // Not an organiser: a YES that is about nothing stays theirs, and
        // one about something they may not approve gets the one line.
        if (!actor) {
          if (decision.kind === "silent") return null;
          const about = decision.kind === "approve" || decision.kind === "ask" ? [decision.item] : decision.kind === "ask-which" ? decision.items : [];
          if (!about.some((i) => mayApprove(i as PendingWithLabel))) return onlyOrganisers();
        }
        if (decision.kind === "approve") {
          const item = decision.item;
          if (item.kind === "fee") {
            const proposalId = parseFeeAskRef(item.ref);
            const r = proposalId && feeActor ? await answerFeeProposalYes({ orgId: org.id, proposalId, userId: feeActor, lang, now }) : null;
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "coverage" && actor) {
            // What a monthly regular covers (Kemal, 2026-11-18): applied on
            // the YES, or asked again when the money changed meanwhile.
            const r = await answerCoverageChangeYes({ orgId: org.id, lang, ref: item.ref, now });
            if (r?.confirm) await askCoverageChangeInHq({ orgId: org.id, change: r.confirm, text: r.replyText, now });
            return r ? said(`hq-${r.outcome}`, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "pairing") {
            // The router heard a yes to what is waiting; the pairing reader
            // says which way, against the notice, and the writer decides
            // whether this person may (owner only).
            const row = [...log].reverse().find((r) => r.fromMatchTime && r.askRef === item.ref) ?? null;
            const r = await answerPairingInHq({
              ref: item.ref,
              orgId: org.id,
              text: input.text,
              senderUserId: input.senderUserId,
              noticeText: row?.text ?? null,
              noticeAt: row?.createdAt ?? null,
              quoted: decision.why === "quoted",
              now,
            });
            return r ? said(r.outcome, r.replyText) : null;
          }
          if (item.kind === "pool-ask" && actor) {
            // The short-squad notice's pool line (L10): the organiser's YES
            // is the pool's approval, for that notice's match.
            const matchId = parsePoolAskRef(item.ref);
            const r = matchId ? await askPoolFromWords({ orgId: org.id, matchId, userId: actor, via: "notice", lang, now, env: input.poolEnv }) : null;
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "join-request" && actor) {
            // A guest who wants to join (L8's notice): the YES is the card's
            // "Send the invite link", by this organiser.
            const invitationId = parseJoinRequestRef(item.ref);
            const r = invitationId ? await answerJoinRequestInHq({ orgId: org.id, invitationId, actorId: actor, lang, now, env: input.poolEnv }) : null;
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "partner-ask" && actor) {
            const askId = parsePartnerAskRef(item.ref);
            const r = askId ? await answerPartnerAskYes({ orgId: org.id, askId, userId: actor, lang, now }) : null;
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "teams" && actor) {
            const r = await answerTeamsYes(base(actor));
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          if (item.kind === "list" && squadActor) {
            // A member's YES applies the list they pasted, and no other.
            const r = await answerSquadPasteYes({ ...base(squadActor), ...(actor ? {} : { proposedBy: squadActor }) });
            return r ? said(r.outcome, r.replyText) : said("hq-nothing-waiting", s.hq_nothing_waiting);
          }
          return onlyOrganisers();
        }
        if (decision.kind === "nothing-waiting") return said("hq-nothing-waiting", s.hq_nothing_waiting);
        if (decision.kind === "silent") return null;
        // The one question, naming what it is about (`admin-group-confirm-copy.ts`).
        const about = decision.kind === "ask-which" ? pending : pending.filter((i) => i.ref === decision.item.ref);
        const text = confirmQuestion(lang, about);
        const askRef = decision.kind === "ask-which" ? WHICH_ASK_REF : decision.item.ref;
        await recordMatchTimeQuestion({ orgId: org.id, askRef, text, now, confirm: true });
        return said("hq-confirm-asked", text);
      }
      case "poster":
      case "team_sheet": {
        // The list poster and the team sheet, asked with the tag (Kemal,
        // 2026-10-30: "it can only be generated when they tag matchtime
        // while asking to generate"; the gate above).
        const r = await answerGraphicRequest({ orgId: org.id, lang, kind: route === "poster" ? "list" : "teams", now });
        return said(r.outcome, r.replyText);
      }
      case "help":
      case "question": {
        // The players' group's own question answering, for the organisers
        // (`admin-group-question.ts`). The HQ menu answers a how-it-works
        // question there, and anything it does not answer on the help
        // route (2026-10-16, FNF: "MatchTime who are the admins?" came back
        // `help` and got the menu instead of the admins). Untagged ("Who
        // got motm", FNF HQ 2026-10-30 23:31 UTC) it never reaches here.
        const r = await answerQuestion();
        if (r) return said(r.outcome, r.replyText);
        if (route === "help") return said("hq-help", await hqHelpMenu({ orgId: org.id, lang, gates: hqGates, ...(input.poolEnv ? { poolEnv: input.poolEnv } : {}) }));
        // Nothing answered it: the one line.
        return notHere();
      }
      case "balancer": {
        // A SWAP WITH THE BENCH IS WHO PLAYS, NOT THE TEAMS (FNF HQ,
        // 2026-11-10). The router reads the words only: "swap Yaseen and
        // Wasim" is a team swap to it, and it cannot see that Wasim is on
        // the bench or that no teams are made yet. The HQ squad reader is
        // shown the squad and the teams, so it reads the message too; only
        // a change to who plays is taken from it, and everything else goes
        // to the teams as before. Not when the same message's squad part has
        // just been read and done (several instructions, 2026-11-16): the
        // teams part is then the teams.
        if (weekly && squadActor && !squadPartDone) {
          const read = await readWhoPlays(squadActor);
          if (read.reading.kind === "change") {
            const done = await whoPlays(squadActor, read);
            if (done && done !== "teams") return done;
          }
        }
        return teamsHere();
      }
      case "self_att":
      case "other_att": {
        if (!squadActor) return onlyOrganisers();
        if (!weekly) return notHere();
        const done = await whoPlays(squadActor, await readWhoPlays(squadActor));
        if (done === "teams") return teamsHere();
        if (done) return done;
        if (several) return null;
        // Nothing to change: answered as a question if it is one, else one
        // line rather than silence.
        const answered = await answerQuestion();
        return answered ? said(answered.outcome, answered.replyText) : said("hq-not-understood", s.hq_not_understood);
      }
      case "ask_group": {
        // One place-open ask in the players' group (`admin-group-ask-group.ts`).
        if (!actor) return onlyOrganisers("players");
        // "DM these people" works for a monthly club too, as through
        // admin_ops and in the players' group (review #8, 2026-11-09).
        if (!weekly) {
          const f = await readAdminFacts();
          if (f?.then?.length) return adminOpsRead(f, several);
          return f?.action === "recruit" && f.namedPeople ? dmTagged() : notHere();
        }
        // A club with partner clubs (slice S6, 2026-10-21): "ask Sutton if
        // anyone can play", "diğer gruplara sor" route here, as finding a
        // player does. The shared admin extractor says whether ANOTHER club
        // is meant, and which; then the partners are asked instead. The
        // router's turn is unchanged (a sentence for it there cost the free
        // places and Man of the Match answers, measured).
        //
        // The same extractor says whether the MatchTime player pool is
        // meant (L10: "ask the pool", "find someone nearby"), so it is read
        // for every ask: one call on a rare request, and a club without the
        // pool hears so instead of a post in its group.
        const partners = await activePartnerChoices(org.id).catch(() => []);
        const facts = await readAdminFacts();
        // Several actions (review of #629): every one, in order.
        if (facts?.then?.length) return adminOpsRead(facts, several);
        // The people tagged (2026-11-09): DM'd the invite, nobody asked.
        if (facts?.action === "recruit" && facts.namedPeople) return dmTagged();
        if (facts && (facts.action === "set_venue" || facts.action === "retry_ask")) return venueOrRetry(facts, null);
        // Another place named (the pool, the partners, or several): each is
        // asked. A partner club named by a club that has none stays the
        // players' group here, as before S6.
        const places = otherPlacesNamed(facts)?.filter((x) => x !== "partners" || partners.length > 0) ?? null;
        if (places && places.some((x) => x !== "club")) return askFromSources(places, actor, facts?.clubRef ?? null);
        // No source named, and the club has more than its players' group:
        // ask which (2026-10-28). Otherwise the players' group, as before.
        const which = await askWhichIfUnsaid(facts);
        if (which) return which;
        const r = await askPlayersGroup({ orgId: org.id, lang, messageId, now });
        return said(r.outcome, r.replyText);
      }
      case "admin_ops": {
        // A free place (2026-10-16): "Bilal washed the bibs, he's free
        // this week". The players' group's own admin extractor reads the
        // instruction; only `fee_waiver` is done from HQ, by
        // `answerFeeFreeInHq` (fee-waiver.ts). Every other admin action
        // stays the one line. Someone who is neither an organiser nor the
        // collector may do none of it: the line naming who can (2026-10-20),
        // and the extractor is not asked.
        if (!feeActor) return onlyOrganisers();
        const read = (await readAdminFacts()) ?? { kind: "none" as const };
        return adminOpsRead(read, several);
      }
      case "score": {
        // Tagged, and not a score after all: a dead end (2026-11-17), but
        // never one part of several (review of #617).
        const r = await scoreHere();
        return !several && r?.outcome === "hq-not-understood" ? deadEnd(() => r, SCORE_NOT_READ_WHY) : r;
      }
      case "unsure": {
        // While MatchTime waits for the score, a message the router could
        // not place ("7-4 mü 7-5 mi", 2026-10-16 live check) is read by the
        // score handling first, which records only what is clear.
        if (unsureWhileScoreWaits) {
          const r = await scoreHere();
          if (r && r.outcome !== "hq-not-understood") return r;
        }
        // Tagged, and the router could not tell what it does (or its call
        // failed): who plays, as in the players' group (a member of
        // the club), then one line rather than silence (FNF, 2026-10-16).
        if (weekly && squadActor) {
          const done = await whoPlays(squadActor, await readWhoPlays(squadActor));
          if (done === "teams") return teamsHere();
          if (done) return done;
        }
        if (several) return null;
        // Then the question answering, for anyone (FNF HQ, 2026-10-18 13:32:
        // "@Match Time what is squad now including bench?" fell back to
        // `unsure` and got "I didn't catch that" instead of the squad).
        const answered = await answerQuestion();
        if (answered) return said(answered.outcome, answered.replyText);
        return said("hq-not-understood", s.hq_not_understood);
      }
      default:
        // none, offer, or no route at all: the organisers' own
        // conversation, and it stays theirs (#269).
        return null;
    }
    };

    // ── SEVERAL INSTRUCTIONS IN ONE MESSAGE (2026-11-16) ────────────────
    // The players' group's Vets incident has the same shape here: one route
    // per message did one part. The router now lists the others
    // (`alsoRoutes`); each part is handled by its own case above, reading
    // the whole message with its own reader, in the order `multi-route.ts`
    // gives (the format first, then who plays, then the teams), and what
    // each says is ONE reply. A part that did nothing is named in one line
    // (the message is tagged: untagged ones returned above). One instruction
    // is exactly the case above, as before.
    const also = routed?.alsoRoutes ?? [];
    if (also.length === 0) return byRoute(route);
    const parts: Array<{ part: Route; result: Understood | null }> = [];
    for (const part of orderedRoutes({ route: route ?? "none", alsoRoutes: also })) {
      const result = await byRoute(part, { several: true, squadPartDone: parts.some((p) => isAttendanceRoute(p.part)) });
      parts.push({ part, result });
      // A later question part is told what this one did (review of #626).
      if (part !== "question" && part !== "help") noteDone(result);
    }
    // No part did anything: the one line a tagged message gets, once.
    if (parts.every((p) => !p.result)) return deadEnd(() => said("hq-not-understood", s.hq_not_understood));
    return joinHqParts({ route, parts, lang });
  });
}

/**
 * PURE. The admin ACTIONS of one HQ message (2026-11-23), done in order, as
 * ONE reply: each action's line in that order (a line already said is said
 * once), and one plain line naming every action that did nothing, in the
 * sender's words (`actionsNotDoneLine`, the players' group's own line). An
 * "other" in a message the router also gave other routes (`otherRoutes`) is
 * that route's part (who plays, the teams), never named here. Null when no
 * action did anything, as one action that did nothing returns.
 */
export function joinHqActions(args: {
  route: Route | null;
  actions: readonly AdminFacts[];
  results: ReadonlyArray<Understood | null>;
  lang: string | null;
  otherRoutes: boolean;
}): Understood | null {
  const { route, actions, results, lang, otherRoutes } = args;
  if (results.every((r) => !r)) return null;
  let replyText: string | null = null;
  const outcomes: string[] = [];
  for (const r of results) {
    if (!r) continue;
    outcomes.push(r.outcome);
    if (r.replyText && !(replyText ?? "").includes(r.replyText)) replyText = mergeOneReply(replyText, r.replyText);
  }
  const line = actionsNotDoneLine(
    actions.filter((a, i) => !results[i] && !(otherRoutes && a.action === "other")).map((a) => a.words),
    lang,
  );
  if (line) {
    replyText = mergeOneReply(replyText, line);
    outcomes.push("hq-part-not-done");
  }
  return { route, outcome: outcomes.join("+"), replyText };
}

/**
 * PURE. The parts of an HQ message with several instructions, done in
 * order, as ONE reply: each part's line in that order (a line already said
 * by an earlier part, such as the teams answered twice, is said once), and
 * one plain line naming any OTHER part that did nothing. The owner part
 * (`route`) doing nothing is not named: that is today's silence or line.
 */
export function joinHqParts(args: {
  route: Route | null;
  parts: Array<{ part: Route; result: Understood | null }>;
  lang: string | null;
}): Understood | null {
  const { route, parts, lang } = args;
  let replyText: string | null = null;
  const outcomes: string[] = [];
  const notDone: Route[] = [];
  for (const { part, result } of parts) {
    if (!result) {
      if (part !== route) notDone.push(part);
      continue;
    }
    outcomes.push(result.outcome);
    if (result.replyText && !(replyText ?? "").includes(result.replyText)) replyText = mergeOneReply(replyText, result.replyText);
  }
  const line = notDoneLine(notDone, lang);
  if (line) {
    replyText = mergeOneReply(replyText, line);
    outcomes.push("hq-part-not-done");
  }
  if (outcomes.length === 0) return null;
  return { route, outcome: outcomes.join("+"), replyText };
}

/**
 * A monthly club's tagged HQ message, read ONCE by the monthly reader (the
 * one model step every group's monthly message goes through): a list for
 * the seed draft, or somebody to be put on a month. Null when nothing is
 * read (no live or coming month, the daily cap, a failed call).
 */
async function readHqMonthly(p: { orgId: string; senderUserId: string; text: string; now: Date }) {
  if (!p.text.trim()) return null;
  try {
    const { loadMonthlyReaderContext, readMonthlyMessage } = await import("./monthly-reader");
    const { withOrgAiBudget } = await import("./ai-budget");
    return await withOrgAiBudget(p.orgId, async () => {
      const ctx = await loadMonthlyReaderContext({ orgId: p.orgId, matchId: null, now: p.now });
      const me = ctx.members.find((m) => m.userId === p.senderUserId);
      return readMonthlyMessage(
        { body: p.text, sender: { userId: p.senderUserId, name: me?.name || null, organiser: me?.organiser ?? false }, history: [], reply: null, now: p.now },
        ctx,
      );
    });
  } catch (err) {
    console.error(`[admin-group] the monthly reading for ${p.orgId} failed:`, err instanceof Error ? err.message : "failed");
    return null;
  }
}
