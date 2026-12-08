/**
 * Smart-analysis glue: buffers EVERY message from a monitored group,
 * flushes the buffer to the server-side analyzer on a timer (every
 * ~10 min), and executes the returned verdicts (react, reply).
 *
 * Why batch instead of inline:
 *   - One Claude call per tick instead of per message → cheaper.
 *   - Claude sees several messages at once → can collapse state
 *     ("in if back holds up" followed 3 min later by "actually out"
 *     resolves to just OUT).
 *   - Duplicate questions in the same batch ("do we have enough?"
 *     asked by two people) get a single reply.
 *
 * Urgency rule: if the next match kicks off in less than an hour, any
 * new message triggers an immediate flush instead of waiting for the
 * next tick — we don't want slow answers to "can I still join?" at
 * kickoff-0:30.
 */
import type { InboundMessage, WaDriver } from "./driver.js";
import {
  ackInstruction,
  postAnalyzeFull,
  postHeartbeat,
  type AnalyzeFullResponse,
  type AnalyzeInboundHistory,
  type AnalyzeInboundMessage,
  type AnalyzeResult,
} from "./api.js";
import {
  buildHeartbeat,
  emptyCounters,
  isUnattributable,
  type BotCounters,
} from "./heartbeat.js";
import { enrichOrDegrade, planFlushRetry, type InboundEnrichment } from "./inbound-enrich.js";
import {
  lidMentionsWithoutPhone,
  rewriteMentions,
  type MentionName,
  type RawMentionContact,
} from "./mentions.js";
import { firstUsableName, jidDigits, quotedFromBot, readMessageBody, readNotifyName, readQuoted, readQuotedFields, safeRead } from "./wa-read.js";
import { degradedMessage } from "./degraded.js";
import { waMessageIdFrom } from "./send-result.js";
import {
  missingMessageIdMessage,
  resolveWaMessageId,
  shouldLogSyntheticId,
} from "./message-id.js";
import { describeReactionFailure, planReaction } from "./react-with-id.js";
import { isOnboardingGroup, removeOnboardingGroup } from "./handlers.js";
import { requestOrgRefresh } from "./org-refresh.js";
import { bareOf, deleteApplies, isByAuthor, namesMessage, type LocalMessageChange } from "./message-change.js";
import { legacyJid, parseKey } from "./baileys/key.js";

const HISTORY_PER_GROUP = 15;
// Ten-minute batches are the cost control: the system prompt and the
// match context are 1h-cached, so a batch bills fresh tokens only for
// the new messages and the reply it writes.
//
// There is NO regex fast path in front of this. The one in handlers.ts
// that reacted instantly to obvious IN/OUT/score was deleted on
// 2026-04-21 — deliberately, trading a few minutes of latency for a
// single code path that handles nuance end to end — so every message a
// monitored group posts is queued here and every flush is a real LLM
// call.
//
// Cost, corrected 2026-09-01. The "~£2/month at Sutton's volume" that
// stood here was one to two orders of magnitude low. It predated both
// the shadow analyzer (a second, entirely uncached analysis on every
// batch) and the prompt-cache buster, and it assumed the fast path
// above, which had already been deleted when it was written.
// analyzer-redesign-2026-08-31.md §8.4 models $58-$207 per club per
// month at 40-144 batches/day, falling to $28-$101 once step 0's two
// bugs are fixed. All of that is MODELLED, not measured: the real
// number can be read out of the database (`AnalyzedMessage` for batch
// volume, `WindowVerdict.costUsd` for a per-call price) and nobody has
// run that query yet. Do not quote a figure from this comment as an
// observation.
const FLUSH_INTERVAL_MS = 10 * 60 * 1000;
const URGENCY_WINDOW_MS = 60 * 60 * 1000; // within 1h of kickoff → flush immediately

// ─── Immediate-flush decision (pure, unit-tested) ───────────────────
/**
 * Decide whether a freshly-enqueued message should trigger an immediate
 * flush of its group's buffer instead of waiting for the next 10-min
 * tick — and, if so, why. Pure function so the precedence is testable
 * in isolation.
 *
 * Precedence (highest first):
 *   1. "mention"    — the bot was @-mentioned; a tagged command/question
 *                     should reply within seconds, not after a 10-min wait.
 *   2. "onboarding" — the group is mid-setup (2026-09-17). A setup is a
 *                     conversation: "YES" then a question, "just me" then
 *                     a question. Ten minutes between each would read as
 *                     a dead bot, and the readiness review found the
 *                     un-tagged "YES" was never flushed at all. The
 *                     volume is a handful of messages, once.
 *   3. "urgency"    — kickoff is within `urgencyWindowMs` from now.
 *   4. "full"       — the buffer has reached its cap.
 *   5. null         — leave it on the 10-min batch (bare In/Out, banter).
 */
export function immediateFlushReason(args: {
  botMentioned: boolean;
  bufferLen: number;
  maxBufferLen: number;
  kickoffMs: number | null;
  nowMs: number;
  urgencyWindowMs: number;
  onboarding?: boolean;
}): "mention" | "onboarding" | "urgency" | "full" | null {
  const { botMentioned, bufferLen, maxBufferLen, kickoffMs, nowMs, urgencyWindowMs, onboarding } = args;
  if (botMentioned) return "mention";
  if (onboarding) return "onboarding";
  if (typeof kickoffMs === "number" && kickoffMs - nowMs <= urgencyWindowMs) return "urgency";
  if (bufferLen >= maxBufferLen) return "full";
  return null;
}

// ─── Self-mention detection ─────────────────────────────────────────
// `isSelfMention` and `MentionedContact` are DELETED (2026-09-08),
// replaced by `contactIsBot` / `RawMentionContact` in `mentions.ts`.
// They were separate from the body rewrite, which meant two functions
// deciding "is this mention the bot?" — and the rewrite had to answer it
// anyway in order to substitute "@Match Time". Now `rewriteMentions`
// returns `botMentioned` alongside the body and `contactIsBot` is the
// single rule. All seven @lid-vs-@c.us regression cases moved with it,
// to `mentions.test.ts`, where they run through `rewriteMentions` — the
// function this file actually calls.

interface Pending {
  waMessageId: string;
  body: string;
  authorPhone: string;
  authorName: string | null;
  timestamp: string;
  /** Raw WhatsApp mention JIDs (e.g. "447700900123@c.us", "…@lid"),
   *  forwarded UNCHANGED so the onboarding admin parser can resolve them. */
  mentions?: string[];
  /** Per-JID display names from the contact lookup. UNVERIFIED — the
   *  server checks each against the org roster before any of it becomes
   *  text (see `mentions.ts`). */
  mentionNames?: MentionName[];
  /** Did this message @-mention the bot's own JID? Computed here on the Pi
   *  (only the Pi knows its selfId); forwarded as the PRIMARY signal for
   *  the server's @Match Time interaction-contract gate. */
  botMentioned?: boolean;
  /** A WhatsApp reply (2026-10-16): the quoted message's text, and whether
   *  it was this bot's own. Read by `readQuotedFields` (wa-read.ts), the same reader the
   *  admin group and DMs use. Absent when the message is not a reply. */
  quotedBody?: string;
  quotedFromMatchTime?: boolean;
  /** The quoted message's WhatsApp id (its stanza id), so the server can
   *  tell WHICH MatchTime post a reply answers (cross-club ask, S0). */
  quotedMessageId?: string;
  /** Who wrote the quoted message, when it was not this bot (slice S4):
   *  their WhatsApp name (UNVERIFIED) and phone. See `quotedAuthorFields`. */
  quotedAuthorName?: string;
  quotedAuthorPhone?: string;
  /** The quoted message's author as WhatsApp named it (its participant JID,
   *  `@c.us` or `@lid`), so a delete is matched to that author (2026-11-15). */
  quotedAuthorJid?: string;
  // Deliberately NO `msg: Message` here any more.
  //
  // It existed so the flush could call `target.react(emoji)` later. That is
  // exactly the bug: `Message.react()` re-reads `this.id._serialized`, which
  // the live WhatsApp Web build made unreadable, and then silently resolves
  // without placing anything. The flush now reacts through `waMessageId`
  // above — the same id it POSTs to the analyzer — via react-with-id.ts.
  // Dropping the reference keeps the two from drifting apart again, and
  // stops a buffered batch pinning wweb.js Message objects for a whole
  // flush interval.
  /** How many analyze POSTs have already failed for this message. */
  attempts: number;
}

// How many times a batch may fail its analyze POST before we give up on it.
// 1 initial attempt + 2 retries. Bounded so a genuinely poisonous payload
// can't wedge a group's buffer forever.
const MAX_FLUSH_ATTEMPTS = 3;

// ─── Inbound counters (diagnostics AND the off-Pi health signal) ─────
/**
 * Per-process tallies of what the inbound path did with the messages it was
 * handed. These exist because the 2026-08-30 outage was INVISIBLE: `[msg]`
 * lines scrolled past all day while `enqueueForAnalysis` dropped every one
 * of them before the buffer, and `flushGroup` returned on an empty buffer
 * without logging. `seen` far exceeding `buffered` is the signature of that
 * class of failure.
 *
 * They used to be printed on every empty flush and NOTHING ELSE — into
 * `bot.log`, on a Pi, which the 2026-08-30 audit named as the single
 * biggest problem in the whole incident. Since 2026-09-09 they also leave
 * the building via `reportHealth` → `POST /api/whatsapp/heartbeat`, where
 * `src/lib/bot-health.ts` decides whether a human is told. The shape lives
 * in `heartbeat.ts` so the Pi and the server cannot drift apart about what
 * each number means.
 */
const inboundStats: BotCounters = emptyCounters();

/**
 * When this bot process started. Sent with every heartbeat because the
 * counters above are per-PROCESS: without it, a server reading `synthetic=0`
 * cannot tell "the fix worked" from "it restarted a minute ago".
 */
const processStartedAt = new Date();

/**
 * Capabilities this process has declared degraded, as a SET.
 *
 * Populated by the call sites that already log a `degradedMessage(...)`
 * CRITICAL. Recording them here is what carries that sentence off the Pi:
 * the participant sweep has been dead since 2026-07-07 and said so in
 * `bot.log` every single startup, to nobody.
 *
 * Never cleared while the process lives. A capability that failed once and
 * then appeared to work is still a capability that failed, and clearing it
 * would let an intermittent fault hide between heartbeats.
 */
const degradedCapabilities = new Set<string>();

/**
 * Record that a capability is unavailable, for the next heartbeat.
 *
 * Deliberately separate from `degradedMessage()`, which composes the log
 * line: one of them is for a human reading the journal, the other is for
 * the server. Coupling them would mean any caller that logs its own
 * sentence silently stops being visible off-Pi.
 */
export function recordDegradedCapability(capability: string): void {
  if (typeof capability === "string" && capability.trim().length > 0) {
    degradedCapabilities.add(capability.trim());
  }
}

function formatInboundStats(s: BotCounters): string {
  return (
    `seen=${s.seen} buffered=${s.buffered} synthetic=${s.synthetic} ` +
    `reconstructed=${s.reconstructed} notGroup=${s.notGroup} ` +
    `nameless=${s.nameless} degradedEnrichment=${s.degradedEnrichment} ` +
    `reactFailures=${s.reactFailures} flushFailures=${s.flushFailures} ` +
    `dropped=${s.droppedMessages}`
  );
}

/**
 * Send one health report per monitored group.
 *
 * Called from the batch-flush timer on EVERY tick, including the tick where
 * every buffer was empty. That unconditionality is the entire design:
 * `flushGroup` returns early on an empty buffer and never POSTs to analyze,
 * so anything piggybacked on THAT call would have been silent for exactly
 * the three days in August when every message was being dropped before the
 * buffer. See `src/app/api/whatsapp/heartbeat/route.ts` for the full
 * transport argument.
 *
 * TOTAL. A failure to report health must never be able to disturb message
 * delivery — `postHeartbeat` already swallows its own errors, and this
 * catches anything left (a throwing `buildHeartbeat`, an exotic client
 * state) so a monitoring bug cannot take the flush timer down with it.
 */
export async function reportHealth(groupIds: string[]): Promise<void> {
  for (const groupId of groupIds) {
    try {
      await postHeartbeat(
        buildHeartbeat({
          groupId,
          counters: inboundStats,
          processStartedAt,
          degradedCapabilities: [...degradedCapabilities],
        }),
      );
    } catch (err) {
      console.warn("[heartbeat] health report failed (ignored):", err);
    }
  }
}

/** A string when the value is a usable non-blank one, else undefined. */
function asOptionalString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim().length > 0 ? v : undefined;
}

/**
 * A WhatsApp `Contact.number` reduced to bare digits, or "" when it is not
 * a usable phone.
 *
 * `Contact.number` is normally "+447700900123" but on a half-broken layer it
 * can be a placeholder ("n/a"), a throwing getter, or absent. Anything that
 * does not reduce to a plausible run of digits is discarded rather than sent
 * to the server as a phone number: a WRONG phone resolves to the WRONG
 * player, which is far worse than no phone at all (the server then has the
 * name to fall back on).
 */
function digitsOnlyPhone(v: unknown): string {
  if (typeof v !== "string") return "";
  const digits = v.replace(/\D/g, "");
  // Shortest plausible international subscriber number is ~7 digits.
  return digits.length >= 7 ? digits : "";
}

/** `msg.timestamp` in seconds, falling back to now when unreadable. */
function safeTimestampSec(msg: InboundMessage): number {
  const ts = safeRead(msg, "timestamp");
  return typeof ts === "number" && Number.isFinite(ts) ? ts : Date.now() / 1000;
}

/** `msg.from`, or null when it is unreadable/not a string. */
function safeGroupId(msg: InboundMessage): string | null {
  const from = safeRead(msg, "from");
  return typeof from === "string" && from.length > 0 ? from : null;
}

// ─── In-memory state ────────────────────────────────────────────────
/** A recent-chat line, with the id of the message it is (when known), so a
 *  delete can find it, and the server can leave out a changed one (`getHistory`). */
type HistoryEntry = AnalyzeInboundHistory & { waMessageId?: string };
const historyByGroup = new Map<string, HistoryEntry[]>();
const bufferByGroup = new Map<string, Pending[]>();
const nextKickoffMsByGroup = new Map<string, number | null>();
const inFlightFlush = new Set<string>(); // prevent two flushes running in parallel per group
/**
 * Groups owed an immediate flush that arrived while one was running (Vets
 * MNF, 2026-11-03): a tagged question landed during the tick's flush, the
 * guard above turned its flush away, and it waited ten minutes for the next
 * tick. The running flush, when it ends, flushes again for these.
 */
const reflushAfterInFlight = new Set<string>();
/**
 * The running flush of each group, and how many messages it carries, so a
 * scheduled post can wait for it (`pendingAnalysisCount`, `flushGroupAndWait`,
 * Sutton FC 2026-11-29): a message already taken out of the buffer is still
 * unanalysed until its flush has returned.
 */
const inFlightPromise = new Map<string, Promise<void>>();
/** The ids a running flush carries (never-failed ones) and when it began. */
const inFlightIds = new Map<string, { ids: string[]; startedAt: number }>();
/**
 * A flush running longer than this is treated as stuck (review of #643, M3):
 * its messages no longer count as pending and nobody waits for it any more.
 * `postAnalyzeFull` has no client timeout, so a hung one would otherwise
 * hold the group's posts, and make every tick wait, for good.
 */
export const IN_FLIGHT_STALE_MS = 60_000;
let flushTimer: NodeJS.Timeout | null = null;
let sharedDriver: WaDriver | null = null;

// ─── History buffer ─────────────────────────────────────────────────
export function recordHistory(groupId: string, entry: AnalyzeInboundHistory, waMessageId?: string) {
  // A copy of a message already deleted for everyone stays out (2026-11-15).
  // One its author EDITED is kept with the edited words (round 14); with no
  // words recorded (an older record) the server leaves its line out.
  if (waMessageId && isGone(groupId, waMessageId, null)) return;
  const edited = waMessageId ? editedTextLocally(groupId, waMessageId, null) : null;
  if (edited) entry = { ...entry, body: edited };
  const arr = historyByGroup.get(groupId) ?? [];
  // The same line, once. The live `message` handler and the restart
  // catch-up can both see one message (WhatsApp delivers the offline
  // backlog as ordinary events AND the catch-up re-fetches the last 2h),
  // and a line shown twice to the extractor is the 2026-09-09 echo shape:
  // the second copy reads as an acknowledgement of the first and the
  // claim disappears. Same author, same text, same second: one entry.
  if (
    arr.some(
      (h) =>
        h.timestamp === entry.timestamp &&
        h.body === entry.body &&
        (h.authorName ?? null) === (entry.authorName ?? null),
    )
  ) {
    return;
  }
  arr.push(waMessageId ? { ...entry, waMessageId } : entry);
  if (arr.length > HISTORY_PER_GROUP) arr.shift();
  historyByGroup.set(groupId, arr);
}

/**
 * The recent chat posted with a batch. Each line carries its message id
 * (round 6), so the server leaves out the line of a message deleted or
 * edited by its author (its safety net): the original words never reach a
 * model, whatever the Pi still holds.
 */
function getHistory(groupId: string): AnalyzeInboundHistory[] {
  return (historyByGroup.get(groupId) ?? []).map(({ authorName, body, timestamp, waMessageId }) => ({
    authorName,
    body,
    timestamp,
    ...(waMessageId ? { waMessageId } : {}),
  }));
}

// ─── Deletes and edits (2026-11-15) ─────────────────────────────────
/**
 * THE PI'S OWN RECORD of the deletes and edits it has seen, per message
 * (ids and phones only), so every copy that turns up later is held to it: a
 * reconnect's replay, a requeued batch, a reply quoting it, an HQ forward,
 * the react step, the bot-added history capture. Restored from the durable
 * outbox after a restart (`restoreMessageChanges`). Bounded; the oldest go.
 *
 * A DELETE that applies (from a group admin, or the copy's own author)
 * takes the message out of the batch and the recent chat, and every later
 * copy of it. AN EDIT never holds, drops, replaces or re-orders the
 * message: it is analysed once, with whatever content the Pi has, exactly
 * as before PR #606. An author's edit puts its NEW words (round 14) in
 * place of the original in the recent chat and in every reply quoting it
 * (with none recorded, the quote's words are taken out), and keeps the
 * message out of the history capture; the server replaces the stored
 * words. Every change is kept (one from somebody who may not make it
 * stays, and applies to nothing), so a later admin re-check can add to it.
 */
const MAX_REMEMBERED_CHANGES = 5000;
/** At least the replay buffer's window (two hours): a catch-up copy is still held to the record. Ids and phones only. */
const CHANGE_RECORD_MS = 3 * 60 * 60 * 1000;
const changedMessages = new Map<string, LocalMessageChange[]>();
const changedAt = new Map<string, number>();
const changeKey = (groupId: string, messageId: string) => `${groupId}|${messageId}`;

function recordChange(change: LocalMessageChange): void {
  const key = changeKey(change.groupId, change.messageId);
  const list = changedMessages.get(key) ?? [];
  // Only a delete may be an admin's.
  const c = change.kind === "edit" ? { ...change, byAdmin: false } : change;
  // The same change again (a retry, a restored copy, a merged edit and its notice): kept once.
  if (!list.some((x) => JSON.stringify(x) === JSON.stringify(c))) list.push(c);
  const now = Date.now();
  // Delete THEN set, in both maps, so each is in the order of its latest change.
  changedMessages.delete(key);
  changedMessages.set(key, list);
  changedAt.delete(key);
  changedAt.set(key, now);
  // Oldest first: past the record's window, then over the cap.
  for (const [k, at] of changedAt) {
    if (now - at <= CHANGE_RECORD_MS && changedMessages.size <= MAX_REMEMBERED_CHANGES) break;
    changedAt.delete(k);
    changedMessages.delete(k);
  }
}

/** Does a recorded DELETE take this copy (its stored id, its author's phone) out? Each delete judged alone; an edit never does. */
function isGone(groupId: string, storedId: string, authorPhone: string | null): boolean {
  const bare = bareOf(storedId);
  if (!bare || !namesMessage(storedId, groupId, bare)) return false;
  const list = changedMessages.get(changeKey(groupId, bare));
  if (!list) return false;
  return list.some((c) => c.kind === "revoke" && deleteApplies(c, storedId, authorPhone));
}

/** PURE. The words of the latest of these edits (by when WhatsApp made them, then recorded order), or null. */
function latestEditText(edits: LocalMessageChange[]): string | null {
  let latest: LocalMessageChange | null = null;
  for (const c of edits) if (!latest || (c.editedAt ?? 0) >= (latest.editedAt ?? 0)) latest = c;
  return latest?.text ? latest.text : null;
}

/** The words its author's latest edit left a stored copy with (round 14), or null (none, or none recorded). */
function editedTextLocally(groupId: string, storedId: string, authorPhone: string | null): string | null {
  const bare = bareOf(storedId);
  if (!bare || !namesMessage(storedId, groupId, bare)) return null;
  const list = changedMessages.get(changeKey(groupId, bare)) ?? [];
  if (list.some((c) => c.kind === "revoke" && deleteApplies(c, storedId, authorPhone))) return null;
  return latestEditText(list.filter((c) => c.kind === "edit" && isByAuthor(storedId, authorPhone, c)));
}

/**
 * What a recorded change does to a QUOTE of that message: "strip" (a
 * delete from a group admin or the quoted message's author, or the
 * author's edit with no words recorded), the EDITED words to show in place
 * of the original (the author's edit, round 14), or null (nothing). The
 * author is matched by the quote's participant id (LID or phone JID) or its
 * phone. A change from anybody else, or one we cannot tie to the quoted
 * author, leaves the quote: a forged delete changes nothing.
 */
function quoteChange(
  groupId: string,
  quotedId: string | null | undefined,
  quotedAuthorJid: string | null | undefined,
  quotedAuthorPhone: string | null | undefined,
): null | "strip" | { text: string } {
  const bare = bareOf(quotedId);
  if (!bare) return null;
  const list = changedMessages.get(changeKey(groupId, bare));
  if (!list) return null;
  let jid = legacyJid(quotedAuthorJid ?? null);
  let phone = (quotedAuthorPhone ?? "").replace(/\D/g, "") || (jid?.endsWith("@c.us") ? jid.split("@")[0] : "");
  if (!jid && !phone) {
    // The reply did not name the quoted author: the Pi's own copies of the
    // quoted message do (their ids carry the participant).
    const own = ownCopyAuthor(groupId, bare);
    jid = own.jid;
    phone = own.phone;
  }
  const byAuthor = (c: LocalMessageChange) => (!!jid && c.senderJids.includes(jid)) || (!!phone && (c.senderPhone ?? "").replace(/\D/g, "") === phone);
  if (list.some((c) => c.kind === "revoke" && (c.byAdmin || byAuthor(c)))) return "strip";
  const edits = list.filter((c) => c.kind === "edit" && byAuthor(c));
  if (edits.length === 0) return null;
  const text = latestEditText(edits);
  return text ? { text } : "strip";
}

/**
 * Who wrote each message a delete took out of the Pi's own copies (its
 * stored id's participant), kept so a reply quoting it later can still be
 * tied to its author. In memory; bounded.
 */
const takenOutAuthors = new Map<string, string>();
function rememberAuthorOf(groupId: string, storedId: string): void {
  const bare = bareOf(storedId);
  const participant = legacyJid(parseKey(storedId)?.participant ?? null);
  if (!bare || !participant) return;
  takenOutAuthors.set(changeKey(groupId, bare), participant);
  if (takenOutAuthors.size > MAX_REMEMBERED_CHANGES) takenOutAuthors.delete(takenOutAuthors.keys().next().value as string);
}

/** The author of a message, from the Pi's own copies of it (the recent chat and the batch, or one a delete took out). */
function ownCopyAuthor(groupId: string, bare: string): { jid: string | null; phone: string } {
  const gone = takenOutAuthors.get(changeKey(groupId, bare));
  if (gone) return { jid: gone, phone: gone.endsWith("@c.us") ? gone.split("@")[0] : "" };
  const ids = [
    ...(historyByGroup.get(groupId) ?? []).map((h) => ({ id: h.waMessageId ?? "", phone: "" })),
    ...(bufferByGroup.get(groupId) ?? []).map((p) => ({ id: p.waMessageId, phone: p.authorPhone || "" })),
  ];
  for (const c of ids) {
    if (!c.id || !namesMessage(c.id, groupId, bare) || c.id === bare) continue;
    const participant = legacyJid(parseKey(c.id)?.participant ?? null);
    if (participant) return { jid: participant, phone: c.phone || (participant.endsWith("@c.us") ? participant.split("@")[0] : "") };
  }
  return { jid: null, phone: "" };
}

/** A waiting message as the record leaves it: null (deleted), or with its quote's words stripped or replaced by the edited ones. */
function withChanges(groupId: string, p: Pending): { p: Pending | null; quote: boolean } {
  if (isGone(groupId, p.waMessageId, p.authorPhone || null)) return { p: null, quote: false };
  if (p.quotedMessageId && p.quotedBody !== undefined) {
    const q = quoteChange(groupId, p.quotedMessageId, p.quotedAuthorJid, p.quotedAuthorPhone);
    if (q === "strip") {
      const { quotedBody: _q, ...rest } = p;
      void _q;
      return { p: rest, quote: true };
    }
    if (q && q.text !== p.quotedBody) return { p: { ...p, quotedBody: q.text }, quote: true };
  }
  return { p, quote: false };
}

/**
 * HOUSEKEEPING ONLY: the change goes into the record, and the batch still
 * waiting to be analysed, the recent chat posted with it and the quotes of
 * the replies in it are held to it. Flushes nothing, posts nothing.
 * Returns how many copies changed, for the log.
 */
export function applyMessageChangeLocally(change: LocalMessageChange): { buffered: number; history: number; quotes: number } {
  recordChange(change);
  const groupId = change.groupId;
  let buffered = 0;
  let quotes = 0;
  const pending = bufferByGroup.get(groupId);
  if (pending) {
    const kept: Pending[] = [];
    for (const p of pending) {
      const r = withChanges(groupId, p);
      if (!r.p) {
        buffered++;
        rememberAuthorOf(groupId, p.waMessageId);
      }
      if (r.quote) quotes++;
      if (r.p) kept.push(r.p);
    }
    bufferByGroup.set(groupId, kept);
  }
  let history = 0;
  const lines = historyByGroup.get(groupId);
  if (lines) {
    const kept: typeof lines = [];
    for (const h of lines) {
      const gone = !!h.waMessageId && isGone(groupId, h.waMessageId, null);
      if (gone) {
        if (h.waMessageId) rememberAuthorOf(groupId, h.waMessageId);
        history++;
        continue;
      }
      // Its author's edit (round 14): the line shows the edited words.
      const edited = h.waMessageId ? editedTextLocally(groupId, h.waMessageId, null) : null;
      if (edited && edited !== h.body) {
        kept.push({ ...h, body: edited });
        history++;
      } else {
        kept.push(h);
      }
    }
    historyByGroup.set(groupId, kept);
  }
  return { buffered, history, quotes };
}

/** After a restart: the record read back from the durable outbox. */
export function restoreMessageChanges(changes: LocalMessageChange[]): void {
  for (const c of changes) recordChange(c);
}

/** Deleted, or edited by its author: the bot-added history capture leaves either out. */
export function isChangedLocally(groupId: string, waMessageId: string, authorPhone: string | null | undefined): boolean {
  const bare = bareOf(waMessageId);
  if (!bare || !namesMessage(waMessageId, groupId, bare)) return false;
  return (changedMessages.get(changeKey(groupId, bare)) ?? []).some((c) =>
    c.kind === "revoke" ? deleteApplies(c, waMessageId, authorPhone || null) : isByAuthor(waMessageId, authorPhone || null, c),
  );
}

/**
 * Deleted for everyone (a DELETE only, never an edit), by somebody who may?
 * The react step's question: a recorded IN that was then EDITED keeps its
 * ✅; one that was DELETED does not.
 */
export function isRevokedLocally(groupId: string, waMessageId: string, authorPhone: string | null | undefined): boolean {
  return isGone(groupId, waMessageId, authorPhone || null);
}

/**
 * An admin-group (HQ) forward held to the record: null when it was
 * DELETED; otherwise as read (an edit changes nothing of the message: the
 * server replaces the stored words), with no quoted words for a quote of a
 * message its author or an admin deleted, and the EDITED words for a quote
 * of one its author edited (round 14).
 */
export function adjustForServer(m: GroupMessageForServer): GroupMessageForServer | null {
  if (isGone(m.groupId, m.messageId, m.senderPhone || null)) return null;
  if (m.quotedMessageId && m.quotedText !== undefined) {
    const q = quoteChange(m.groupId, m.quotedMessageId, m.quotedAuthorJid, m.quotedAuthorPhone);
    if (q === "strip") {
      const { quotedText: _q, ...rest } = m;
      void _q;
      return rest;
    }
    if (q) return { ...m, quotedText: q.text };
  }
  return m;
}

/** A batch as the record leaves it: deleted copies out, quotes held to it. */
function afterChanges(groupId: string, batch: Pending[]): Pending[] {
  if (changedMessages.size === 0) return batch;
  return batch.flatMap((p) => {
    const r = withChanges(groupId, p);
    return r.p ? [r.p] : [];
  });
}

// ─── Phone helper ───────────────────────────────────────────────────
function phoneFromAuthor(authorId: string | undefined, fromId: string): string {
  const id = authorId ?? fromId;
  // @lid senders carry no phone — return empty string so the server
  // will try a name-based fallback. @c.us senders give a real phone.
  if (!id.endsWith("@c.us")) return "";
  return id.replace("@c.us", "").replace(/^\+/, "");
}

// ─── Enqueue ────────────────────────────────────────────────────────
/**
 * Called from the `message` event handler for every message in a
 * monitored group. Pushes the message onto the group's pending buffer
 * and either (a) triggers an urgent flush if kickoff is close, or (b)
 * flushes immediately if the buffer is full.
 */
export async function enqueueForAnalysis(driver: WaDriver, msg: InboundMessage): Promise<void> {
  sharedDriver = driver;
  inboundStats.seen++;

  const groupId = safeGroupId(msg);
  if (!groupId || !groupId.endsWith("@g.us")) {
    inboundStats.notGroup++;
    return;
  }

  const author = safeRead(msg, "author");
  const phone = phoneFromAuthor(typeof author === "string" ? author : undefined, groupId);

  // NEVER drop a message because the library could not give us an id.
  //
  // This line used to read `if (!waMessageId) return;`, reusing the SEND
  // path's helper (PR #11) on the INBOUND path. When whatsapp-web.js's
  // injected page code fell out of step with the live WhatsApp Web build,
  // `id._serialized` stopped being readable on inbound Messages and that
  // guard silently binned EVERY group message for three days — no error, no
  // log, no AnalyzedMessage rows, no attendance for a live customer fixture.
  //
  // The id only exists for server-side dedupe and reaction mapping, so an
  // unreadable one degrades to a deterministic synthetic id (see
  // message-id.ts). Determinism matters: /api/whatsapp/analyze dedupes on
  // waMessageId, so a stable id keeps recoverGroupMessages' 2h replay
  // idempotent, while an unstable one would register attendance twice.
  const { waMessageId, synthetic, source } = resolveWaMessageId(msg);
  if (source === "reconstructed") inboundStats.reconstructed++;
  if (synthetic) {
    inboundStats.synthetic++;
    // Loud on the first, then rate-limited — one line per message would
    // drown the log on a busy group.
    if (shouldLogSyntheticId(inboundStats.synthetic)) {
      console.error(missingMessageIdMessage(inboundStats.synthetic, waMessageId));
    }
  }

  // Everything from here to `pending` is ENRICHMENT — pushname lookup,
  // @-mention resolution, self-mention detection — and every bit of it goes
  // through whatsapp-web.js's injected page code. When WhatsApp Web ships a
  // frontend change that code throws (the minified `r: r` seen on the Pi on
  // 2026-08-28) and, before this wrapper, took the whole enqueue with it:
  // the message was never buffered, never POSTed to /api/whatsapp/analyze,
  // and attendance silently stopped being recorded for a live customer.
  //
  // Enrichment is a nice-to-have; DELIVERY IS NOT. Degrade to the raw body
  // and keep going.
  // Every read below is total (`safeRead`): on the broken build these are
  // throwing getters, and before this an unguarded `msg.body` threw straight
  // past the buffer.
  const rawMentions = safeRead(msg, "mentionedIds");
  const rawMentionedIds: string[] = Array.isArray(rawMentions) ? (rawMentions as string[]) : [];
  const rawBody = readMessageBody(msg);

  // The DEGRADED-PATH IDENTITY, built from the raw payload BEFORE any
  // injected-code call is attempted.
  //
  // This is the fix for the last hole the 2026-08-28 breakage left open.
  // PRs #11/#13 guaranteed the message reaches /api/whatsapp/analyze; they
  // did not guarantee the server could tell WHO sent it. The server resolves
  // a sender by `authorPhone` first and `authorName` second — and for an
  // `@lid` privacy sender there IS no phone, so the name is the only
  // identity there is. `authorName` came solely from `msg.getContact()`, an
  // injected-page call, so on the broken build an `@lid` player's "IN"
  // arrived with no identity at all and was binned by the server instead of
  // by the Pi. Same outcome for the customer: no attendance.
  //
  // `msg._data.notifyName` is the sender's pushname as serialised ONTO the
  // message when the event fired — plain data, no page call — so it
  // survives. index.ts's `message` handler already read it for the history
  // buffer and then threw it away; now it travels with the message.
  const fallbackIdentity: InboundEnrichment = {
    body: rawBody,
    authorName: readNotifyName(msg),
    authorPhone: phone,
    botMentioned: false,
    // No contact lookup happened yet, so there are no names to offer.
    // The server will leave every @<digits> token raw, which is the
    // honest outcome for a mention nobody could look up.
    mentionNames: [],
  };

  const enriched = await enrichOrDegrade(
    fallbackIdentity,
    () => enrichInbound(driver, msg, rawBody, fallbackIdentity, groupId),
    (err) => {
      // Counted BEFORE the log, because the log is the half that has never
      // worked: this exact CRITICAL has been printing into `bot.log` on the
      // Pi since 2026-08-30 and no human has read one.
      inboundStats.degradedEnrichment++;
      console.error(
        `CRITICAL: enrichment failed for ${waMessageId} in ${groupId} — ` +
          "forwarding the RAW message to the analyzer instead (author name and " +
          "@-mention resolution lost for this message). This usually means " +
          "whatsapp-web.js's injected page code is out of step with the live " +
          "WhatsApp Web build — consider pinning WA_WEB_VERSION. Cause:",
        err instanceof Error ? err.message : err,
      );
    },
  );
  const { body, authorName, authorPhone, botMentioned, mentionNames } = enriched;

  // The audit's §3 as a number. With no phone AND no usable name the server
  // resolves nobody, writes no attendance, and returns HTTP 200 while doing
  // it — and until 2026-09-09 the message was also excluded by construction
  // from the group nudge and the admin queue built to catch exactly this.
  // Counted here, at the last point the Pi still knows both fields.
  if (isUnattributable(authorPhone, authorName)) inboundStats.nameless++;

  const pending: Pending = {
    waMessageId,
    body,
    authorPhone,
    authorName,
    // WhatsApp's own timestamp when readable; wall-clock only as a last
    // resort (the analyzer needs a parseable ISO string). NOTE: the synthetic
    // id above is hashed from the RAW timestamp read, so a message whose
    // timestamp is unreadable still hashes deterministically — the fallback
    // here never feeds the id.
    timestamp: new Date(safeTimestampSec(msg) * 1000).toISOString(),
    // Forward the RAW mention JIDs unchanged — the server-side onboarding
    // parser resolves "<digits>@c.us" → phone and "<digits>@lid" → no phone.
    // Sent even when enrichment failed, so the server can still do what it
    // can with them.
    mentions: rawMentionedIds.length > 0 ? rawMentionedIds : undefined,
    // The display names behind those JIDs, UNVERIFIED. The server checks
    // each against the org roster (`lib/pipeline/mention-names.ts`) and
    // only then does a name reach the message text. Omitted when empty so
    // the payload does not grow for the ordinary no-mention message.
    mentionNames: mentionNames.length > 0 ? mentionNames : undefined,
    botMentioned,
    // A reply (2026-10-16). The server reads a reply to MatchTime's own
    // message as addressed to it, like a tag (`messageTagsBot`).
    ...analyzeQuotedFields(driver, msg),
    ...(await quotedAuthorFields(driver, msg)),
    attempts: 0,
  };

  // A copy of a message already deleted for everyone is not queued; a
  // reply quoting a message its author or an admin deleted or edited loses
  // the quoted words (2026-11-15). An edit never holds, drops or replaces
  // the message itself: it is analysed once, as the Pi has it.
  const held = changedMessages.size > 0 ? withChanges(groupId, pending) : { p: pending };
  if (!held.p) {
    console.log(`[smart] ${waMessageId} in ${groupId} was deleted for everyone; not queued`);
    return;
  }

  const arr = bufferByGroup.get(groupId) ?? [];
  arr.push(held.p);
  bufferByGroup.set(groupId, arr);
  inboundStats.buffered++;

  // Decide whether to flush immediately or leave the message on the
  // 10-min batch. A direct @Match Time mention beats everything (tagged
  // commands/questions should reply within seconds); then urgency (match
  // kicks off within URGENCY_WINDOW); then a full buffer. Bare In/Out and
  // banter return null and sit until the next tick.
  // The buffer has no live cap, so pass Infinity — the "full" branch
  // stays a tested no-op here and live batching is unchanged.
  const kickoff = nextKickoffMsByGroup.get(groupId) ?? null;
  const reason = immediateFlushReason({
    // A reply to MatchTime's own message is addressed to it, so it is
    // answered within seconds exactly as a tag is.
    botMentioned: botMentioned || pending.quotedFromMatchTime === true,
    bufferLen: arr.length,
    maxBufferLen: Infinity,
    kickoffMs: kickoff,
    nowMs: Date.now(),
    urgencyWindowMs: URGENCY_WINDOW_MS,
    onboarding: isOnboardingGroup(groupId),
  });
  if (reason) {
    console.log(`[smart] ${reason} flush for ${groupId} (${arr.length} pending)`);
    // flushGroup's inFlightFlush guard prevents double-running per group.
    // When it turns this one away, the running flush flushes again as soon
    // as it ends (`reflushAfterInFlight`), not at the next tick.
    if (inFlightFlush.has(groupId)) {
      reflushAfterInFlight.add(groupId);
      console.log(`[smart] ${reason} flush for ${groupId} waits for the running flush; it flushes again when that ends`);
    }
    await flushGroup(driver, groupId);
  }
}

// ─── Slice 2a: a message read for a server route, NOT for analysis ───
/**
 * One group message, read exactly as `enqueueForAnalysis` reads it (the
 * same total reads, the same synthetic-id fallback, the same enrichment
 * with the bot's own mention rewritten to "@Match Time" and every other
 * mention kept raw with its phone and name beside it), but NOTHING is
 * buffered, recorded in the history or counted. Used for the admin group
 * and the link command (index.ts, admin-group.ts), which go to their own
 * routes and never to analyze.
 */
export interface GroupMessageForServer {
  groupId: string;
  messageId: string;
  text: string;
  botMentioned: boolean;
  senderPhone: string;
  /** The sender's LID, bare digits, when the author is LID-addressed. */
  senderLid?: string;
  timestamp: string;
  mentionNames?: Array<{ jid: string; name?: string; phone?: string; pushname?: string }>;
  /** Every mentioned JID, raw, the bot's included (2026-11-09), as the
   *  analyze door already sends them: the server counts a tag it has no
   *  name or phone for ("@Match Time DM these people"). */
  mentions?: string[];
  /** A WhatsApp reply (2026-10-16): the quoted message's id and text, and
   *  whether it was this bot's own. Absent when the message is not a reply. */
  quotedMessageId?: string;
  quotedText?: string;
  quotedFromMatchTime?: boolean;
  /** Who wrote the quoted message (slice S4). See `quotedAuthorFields`. */
  quotedAuthorName?: string;
  quotedAuthorPhone?: string;
  /** The quoted message's author as WhatsApp named it (its participant JID,
   *  `@c.us` or `@lid`), so a delete is matched to that author (2026-11-15). */
  quotedAuthorJid?: string;
}

export async function readGroupMessageForServer(
  driver: WaDriver,
  msg: InboundMessage,
): Promise<GroupMessageForServer | null> {
  const groupId = safeGroupId(msg);
  if (!groupId || !groupId.endsWith("@g.us")) return null;
  const author = safeRead(msg, "author");
  const authorId = typeof author === "string" ? author : undefined;
  const phone = phoneFromAuthor(authorId, groupId);
  const { waMessageId } = resolveWaMessageId(msg);
  const rawBody = readMessageBody(msg);
  const rawMentions = safeRead(msg, "mentionedIds");
  const mentions = Array.isArray(rawMentions) ? (rawMentions as unknown[]).filter((j): j is string => typeof j === "string") : [];
  const fallback: InboundEnrichment = {
    body: rawBody,
    authorName: readNotifyName(msg),
    authorPhone: phone,
    botMentioned: false,
    mentionNames: [],
  };
  const enriched = await enrichOrDegrade(
    fallback,
    () => enrichInbound(driver, msg, rawBody, fallback, groupId),
    (err) =>
      console.error(
        `[admin-group] enrichment failed for ${waMessageId} in ${groupId}; forwarding the raw text:`,
        err instanceof Error ? err.message : err,
      ),
  );
  const lid = authorId && authorId.endsWith("@lid") ? authorId.replace(/@lid$/, "").replace(/:\d+$/, "") : undefined;
  return {
    groupId,
    messageId: waMessageId,
    text: enriched.body,
    botMentioned: enriched.botMentioned,
    senderPhone: enriched.authorPhone,
    ...(lid ? { senderLid: lid } : {}),
    timestamp: new Date(safeTimestampSec(msg) * 1000).toISOString(),
    ...(enriched.mentionNames.length > 0 ? { mentionNames: enriched.mentionNames } : {}),
    ...(mentions.length > 0 ? { mentions } : {}),
    ...readQuotedFields(driver, msg),
    ...(await quotedAuthorFields(driver, msg)),
  };
}

/** Ack one of MatchTime's in-group replies with its sent id. Never throws. */
export async function ackReply(key: string, kind: string, sent: unknown): Promise<void> {
  try {
    const waMessageId = waMessageIdFrom(sent);
    await ackInstruction({ key, kind, ...(waMessageId ? { waMessageId } : {}) });
  } catch (err) {
    console.error(`[smart] reply ack ${key} failed:`, err instanceof Error ? err.message : err);
  }
}

/**
 * WHO WROTE THE MESSAGE A REPLY QUOTES (quoted-reply context, slice S4,
 * 2026-10-20), for every group door: the server shows the router and the
 * extractors "Ali's message" so "same" or "he's out" has a referent. The
 * phone from a phone JID, else the contact's; the name is the contact's
 * own WhatsApp name, UNVERIFIED (the server prefers its roster name for
 * that phone, or for the stored message). Nothing for a reply to this bot
 * or a message that is not a reply. Total: a failed lookup gives what the
 * JID alone says.
 */
async function quotedAuthorFields(driver: WaDriver, msg: InboundMessage): Promise<{ quotedAuthorName?: string; quotedAuthorPhone?: string; quotedAuthorJid?: string }> {
  const q = readQuoted(msg);
  if (!q?.participant || quotedFromBot(driver, q.participant)) return {};
  const jid = legacyJid(q.participant);
  const contact = await readMentionContact(driver, q.participant);
  const contactPhone = typeof contact.phone === "string" ? contact.phone : "";
  const name = typeof contact.name === "string" ? contact.name.trim() : "";
  const phone = /@(s\.whatsapp\.net|c\.us)$/.test(q.participant) ? jidDigits(q.participant) : contactPhone.replace(/\D/g, "");
  return {
    ...(name ? { quotedAuthorName: name.slice(0, 100) } : {}),
    ...(phone ? { quotedAuthorPhone: phone } : {}),
    ...(jid ? { quotedAuthorJid: jid } : {}),
  };
}

/** `readQuotedFields` (wa-read.ts) in the analyze route's names (`quotedBody` is the field
 *  the server has read since the monthly squad, slice 3). One reader for
 *  both doors; only the name of the text differs. */
function analyzeQuotedFields(driver: WaDriver, msg: InboundMessage): Pick<Pending, "quotedBody" | "quotedFromMatchTime" | "quotedMessageId"> {
  const { quotedText, quotedFromMatchTime, quotedMessageId } = readQuotedFields(driver, msg);
  if (quotedFromMatchTime === undefined) return {};
  return {
    ...(quotedText ? { quotedBody: quotedText } : {}),
    quotedFromMatchTime,
    ...(quotedMessageId ? { quotedMessageId } : {}),
  };
}

/**
 * The WhatsApp-client-dependent half of enqueue: pushname, @-mention
 * resolution, self-mention detection. Extracted so `enrichOrDegrade` can
 * contain its failures — every call in here can throw when the injected
 * page code is out of step with the live WhatsApp Web build.
 */
async function enrichInbound(
  driver: WaDriver,
  msg: InboundMessage,
  rawBody: string,
  fallback: InboundEnrichment,
  groupId: string,
): Promise<InboundEnrichment> {
  const contact = await Promise.resolve()
    .then(() => driver.contactOf(msg))
    .catch(() => null);
  // Every read off `contact` is total: on the broken build these are
  // throwing getters, and one throw here used to take the whole enrichment
  // (and, before PR #11, the whole message) with it.
  // THE RAW PAYLOAD'S NAME COMES FIRST (2026-09-09, audit recommendation #1).
  //
  // `fallback.authorName` is `msg._data.notifyName` — the sender's pushname
  // serialised ONTO the message when the event fired. Plain data, no page
  // call, so it survives whatever WhatsApp ships. The contact reads below
  // go through the injected layer and are the ones that die.
  //
  // The order used to be the other way round, and "prefer the richer
  // source" sounds right until you notice what it costs: the string the
  // server matches against the roster then CHANGES the moment the layer
  // degrades. A `UserAlias` curated against the contact's `pushname`
  // silently stops matching mid-outage, so a player who resolved fine on
  // Monday is unresolvable on Tuesday for a reason nobody can see. Taking
  // the stable field first means the identity the server sees is the SAME
  // on a healthy build and a broken one — which is the property that makes
  // the degraded path actually work rather than merely not crash.
  //
  // In practice these are the same string: `notifyName` IS the pushname.
  // The contact reads remain as the fallback for the case `_data` carries
  // no notifyName at all (older payloads, some system messages).
  const authorName = firstUsableName(
    fallback.authorName,
    asOptionalString(safeRead(contact, "pushname")),
    asOptionalString(safeRead(contact, "name")),
    asOptionalString(safeRead(contact, "verifiedName")),
  );

  // `@lid` privacy senders carry no phone in their JID, but the contact
  // record usually still knows the real number. The DM path has resolved
  // it this way since the @lid incident; the GROUP path never did, so an
  // `@lid` player who COULD have been matched by phone was left to survive
  // on a fuzzy name match. Only ever an upgrade — a JID-derived phone is
  // authoritative and is never overwritten.
  const authorPhone =
    fallback.authorPhone || digitsOnlyPhone(safeRead(contact, "number"));

  // ── @-MENTIONS: LOOK THEM UP, BUT DO NOT NAME THEM ─────────────────
  //
  // WhatsApp puts each tag in the wire body as "@<jid-digits>" (e.g.
  // "@158055467598020" for an @lid mention, "@447xxx" for @c.us). The LLM
  // cannot reason about opaque ids — Kemal's "@Izzet E is replacing
  // @Elnur Mammadov" was classified as noise because the analyzer saw
  // three lid numbers and no names — so SOMETHING has to turn them into
  // names. The question is who.
  //
  // It used to be this loop, pasting `pushname || name || shortName`
  // straight into the body. That is the 2026-09-08 defect: the pushname
  // is the mentioned person's OWN profile name, not the club's name for
  // them and not what WhatsApp showed the person who typed the message.
  // "@Shahrokh🐔 Sutton Football Club" arrived as "@DÇ" and "@David
  // David 67" as "@割::::.̸̢̤̋…"; both drops were silently lost.
  // `mentions.ts` has the full measurement.
  //
  // So the contact is still fetched — we need `isMe` for the tag signal,
  // and the display name is a useful LOOKUP KEY — but the only body
  // rewrite performed here is the bot's OWN mention, to the literal
  // "@Match Time". Everything else keeps its raw token and travels as
  // `mentionNames` for the server to check against the org roster.
  const mentionedIds: string[] = msg.mentionedIds ?? [];
  // Resolve each mentioned contact ONCE: `isMe` for the self-mention
  // signal, the display name for the server-side roster lookup, and
  // (2026-09-30) the phone behind a LID mention, the server's exact key.
  const mentionedContacts: RawMentionContact[] = [];
  for (const jid of mentionedIds) {
    mentionedContacts.push(await readMentionContact(driver, jid));
  }

  // Did this message @-mention the bot itself? Only the Pi knows its own
  // identity, so compute the structured signal HERE and forward it — the
  // server can't match the bot's own JID inside mentions[].
  //
  // IMPORTANT: WhatsApp now encodes @-mentions as opaque "<digits>@lid"
  // JIDs, while client.info.wid is the phone-based "<digits>@c.us" form, so
  // a plain `mentionedIds.includes(selfId)` is ALWAYS false even when the
  // bot was mentioned (the @lid vs @c.us identity mismatch that dropped a
  // real admin add in prod). Detect via the resolved Contact.isMe and match
  // against EVERY known bot identity form (wid @c.us, the deprecated .me,
  // and any .lid the wweb.js build exposes) — true under ANY of them.
  const botIdentities: Array<string | null | undefined> = driver.selfIdentities();

  // ── A LID NOBODY CAN TIE TO A PHONE: ONE ROSTER RE-READ (2026-09-30) ──
  //
  // MT Test, 14:12: "@David is IN" and "@Hilal is IN" reached the server
  // as raw LID digits with nothing beside them, and the engine refused
  // both. David is a member by phone; his LID was simply in no store,
  // because he was added to the group after the bot last read its
  // roster. A fresh `groupMetadata` is where WhatsApp tells us that pair.
  // The driver rate-limits it per group; directory lookups stay banned.
  // Whatever is still unknown afterwards travels as it is.
  const unknownLids = lidMentionsWithoutPhone(mentionedContacts, botIdentities);
  if (unknownLids.length > 0 && typeof driver.refreshGroupRoster === "function") {
    let refreshed = false;
    try {
      refreshed = await driver.refreshGroupRoster(groupId);
    } catch (err) {
      console.warn(
        `[smart] roster re-read for ${unknownLids.length} unknown LID mention(s) in ${groupId} failed:`,
        err instanceof Error ? err.message : err,
      );
    }
    if (refreshed) {
      for (let i = 0; i < mentionedContacts.length; i++) {
        if (unknownLids.includes(mentionedContacts[i].jid)) {
          mentionedContacts[i] = await readMentionContact(driver, mentionedContacts[i].jid);
        }
      }
      const still = lidMentionsWithoutPhone(mentionedContacts, botIdentities).length;
      console.log(
        `[smart] roster re-read for ${groupId}: ${unknownLids.length - still} of ` +
          `${unknownLids.length} LID mention(s) now tied to a phone`,
      );
    }
  }

  const { body, mentionNames, botMentioned } = rewriteMentions({
    body: rawBody,
    contacts: mentionedContacts,
    botIdentities,
  });

  return { body, authorName, authorPhone, botMentioned, mentionNames };
}

/**
 * One mentioned contact, read total: every field is a possibly-throwing
 * getter on the broken whatsapp-web.js build, and a failed lookup is a
 * jid-only entry (the raw token survives, and self-mention detection
 * still matches on the jid).
 */
async function readMentionContact(driver: WaDriver, jid: string): Promise<RawMentionContact> {
  try {
    const c = await driver.getContact(jid);
    return {
      jid,
      isMe: safeRead(c, "isMe") === true,
      name:
        asOptionalString(safeRead(c, "pushname")) ??
        asOptionalString(safeRead(c, "name")) ??
        asOptionalString(safeRead(c, "shortName")),
      phone: asOptionalString(safeRead(c, "number")),
      pushname: asOptionalString(safeRead(c, "pushname")),
    };
  } catch {
    return { jid };
  }
}

// ─── Flush mechanics ────────────────────────────────────────────────
/** One flush of a group, remembered while it runs (`inFlightPromise`). A
 *  flush already running for the group: returns at once, as it always has. */
function flushGroup(driver: WaDriver, groupId: string): Promise<void> {
  if (inFlightFlush.has(groupId)) return Promise.resolve();
  const run = runFlush(driver, groupId);
  inFlightPromise.set(groupId, run);
  return run.finally(() => {
    // A re-flush started from the run's own `finally` has replaced it.
    if (inFlightPromise.get(groupId) === run) inFlightPromise.delete(groupId);
  });
}

async function runFlush(driver: WaDriver, groupId: string): Promise<void> {
  if (inFlightFlush.has(groupId)) return;
  inFlightFlush.add(groupId);
  try {
    const pending = bufferByGroup.get(groupId) ?? [];
    if (pending.length === 0) {
      // Log even the do-nothing flush. Silence here is exactly what hid the
      // 2026-08-30 outage for three days: the timer fired ~111 times and
      // returned without a word, so "the pipeline is stalled" and "there was
      // simply nothing to say" looked identical in the log. One compact line
      // per 10-min tick per group makes `seen=340 buffered=0` obvious.
      console.log(`[smart] flush ${groupId}: buffer empty (${formatInboundStats(inboundStats)})`);
      return;
    }
    bufferByGroup.set(groupId, []); // clear optimistically; errors will log, but we don't want to loop
    // Still unanalysed until the analyze POST below returns. Only messages
    // that have not failed before, as `pendingAnalysisCount` counts them.
    inFlightIds.set(groupId, { ids: pending.filter((p) => !p.attempts).map((p) => p.waMessageId), startedAt: Date.now() });

    const msgsForAnalyze: AnalyzeInboundMessage[] = pending.map((p) => ({
      waMessageId: p.waMessageId,
      body: p.body,
      authorPhone: p.authorPhone,
      authorName: p.authorName,
      timestamp: p.timestamp,
      mentions: p.mentions,
      mentionNames: p.mentionNames,
      botMentioned: p.botMentioned,
      ...(p.quotedBody !== undefined ? { quotedBody: p.quotedBody } : {}),
      ...(p.quotedFromMatchTime !== undefined ? { quotedFromMatchTime: p.quotedFromMatchTime } : {}),
      ...(p.quotedMessageId !== undefined ? { quotedMessageId: p.quotedMessageId } : {}),
      ...(p.quotedAuthorName !== undefined ? { quotedAuthorName: p.quotedAuthorName } : {}),
      ...(p.quotedAuthorPhone !== undefined ? { quotedAuthorPhone: p.quotedAuthorPhone } : {}),
      ...(p.quotedAuthorJid !== undefined ? { quotedAuthorJid: p.quotedAuthorJid } : {}),
    }));
    const history = getHistory(groupId);

    let results: AnalyzeResult[] = [];
    let nextKickoffMs: number | null = null;
    let onboarding: AnalyzeFullResponse["onboarding"] = undefined;
    try {
      const res = await postAnalyzeFull({ groupId, messages: msgsForAnalyze, history });
      results = res.results;
      nextKickoffMs = res.nextKickoffMs;
      onboarding = res.onboarding;
    } catch (err) {
      // The buffer was cleared optimistically above, so without this the
      // whole batch of IN/OUT messages is binned on a transient network
      // blip. Put it back (bounded, so a poison batch can't loop forever)
      // and let the next tick — or the next enqueue — retry it.
      // Both counters leave the Pi on the next heartbeat. `flushFailures`
      // is a warning sign; `droppedMessages` is a customer's IN or OUT that
      // will never be recorded, which is why the server treats any non-zero
      // value as critical.
      inboundStats.flushFailures++;
      const planned = planFlushRetry(pending, MAX_FLUSH_ATTEMPTS);
      // Deleted while this batch was being posted: not put back (2026-11-15).
      const requeue = afterChanges(groupId, planned.requeue);
      const { dropped } = planned;
      inboundStats.droppedMessages += dropped.length;
      if (requeue.length > 0) {
        bufferByGroup.set(groupId, [...requeue, ...(bufferByGroup.get(groupId) ?? [])]);
      }
      console.error(
        `[smart] analyze POST failed for ${groupId} — requeued ${requeue.length}, ` +
          `dropped ${dropped.length} after ${MAX_FLUSH_ATTEMPTS} attempts:`,
        err instanceof Error ? err.message : err,
      );
      if (dropped.length > 0) {
        console.error(
          `CRITICAL: ${dropped.length} message(s) in ${groupId} never reached the analyzer — ` +
            "attendance from them is NOT recorded: " +
            dropped.map((d) => d.waMessageId).join(", "),
        );
      }
      return;
    }

    if (typeof nextKickoffMs === "number" || nextKickoffMs === null) {
      nextKickoffMsByGroup.set(groupId, nextKickoffMs);
    }

    // The server says this batch belonged to a setup conversation. When
    // the setup has just COMPLETED (or was abandoned), the group stops
    // being flushed immediately and the org list is re-read at once, so
    // the group's first "in" is handled as a live org's within seconds
    // (scheduler, participant sync, the lot) rather than after the next
    // periodic refresh. See org-refresh.ts.
    if (onboarding && (onboarding.completed || onboarding.stage === "abandoned")) {
      removeOnboardingGroup(groupId);
      console.log(
        `[smart] ${groupId}: setup ${onboarding.completed ? "completed" : "ended"} (${onboarding.stage}, ` +
          `language=${onboarding.language}); refreshing the org list`,
      );
      void requestOrgRefresh(`setup ${onboarding.stage} in ${groupId}`);
    }

    // Log EVERY flush, not just ones with actionable results. The 2026-08-28
    // outage was diagnosed off the absence of `[smart] flush` lines, which
    // was ambiguous: it could mean "the flush never ran" (what actually
    // happened) or "it ran and nothing was actionable". One line per flush
    // removes that ambiguity.
    const actionable = results.filter((r) => r.handledBy !== "deduped");
    console.log(
      `[smart] flush ${groupId}: sent ${msgsForAnalyze.length}, ` +
        `${actionable.length}/${results.length} actionable`,
    );

    // Execute per-message actions on the WhatsApp side.
    //
    // Reactions that could not be delivered are COUNTED rather than just
    // logged one by one: the emoji is the player's entire confirmation that
    // their "in" landed, so a batch of failures is a product incident, not
    // n unrelated warnings. See reportFailedReacts after this loop.
    let failedReacts = 0;
    /** One per failure, so the CRITICAL log can break them down by cause. */
    const failureReasons: string[] = [];
    let reactAttempts = 0;

    for (const r of results) {
      if (r.handledBy === "deduped" || r.handledBy === "error") continue;
      if (!r.react && !r.reply) continue;

      const entry = pending.find((p) => p.waMessageId === r.waMessageId);
      if (!entry) continue;
      // DELETED for everyone while its batch was being analysed (2026-11-15):
      // no reaction on it. An EDIT keeps its reaction (the ✅ for an IN that
      // was recorded). The REPLY still goes either way: it may carry the
      // batch's squad post, recruit list, team sheet or stats for everyone,
      // and it is posted plainly, never as a quote of the message.
      const gone = isRevokedLocally(groupId, entry.waMessageId, entry.authorPhone);
      if (gone) console.log(`[smart] ${entry.waMessageId} in ${groupId} was deleted while its batch was analysed: no reaction on it`);

      if (r.react && !gone) {
        reactAttempts++;

        // React with the id WE resolved for this message and POSTed to the
        // analyzer — `entry.waMessageId`, threaded through from the buffer,
        // NOT re-derived here and emphatically NOT `Message.react()`.
        //
        // `Message.react()` reads `this.id._serialized`, which the live
        // WhatsApp Web build made unreadable, and its page code opens with
        // `if (!messageId) return null;`. So it RESOLVED without placing
        // anything: no emoji, no throw, so the catch below never fired and
        // reactions were silently dead for days. See react-with-id.ts.
        const plan = planReaction(entry.waMessageId, r.react);

        if (plan.action === "skip") {
          // The only skip that happens in practice is a synthetic id: one we
          // invented because the message's real id was unreadable. WhatsApp
          // never issued it, so no page lookup can resolve it. A documented
          // degradation, not a bug — but the player still got no emoji, so
          // it is counted like any other failure.
          console.error(
            `[smart] react ${r.react} skipped for ${entry.waMessageId} in ${groupId}: ` +
              `${plan.reason} — ` +
              (plan.reason === "synthetic-id"
                ? "this id was synthesised locally because the message's real WhatsApp id " +
                  "could not be read, so there is no message in the page to react to"
                : "no usable id/emoji to react with"),
          );
          failedReacts++;
          failureReasons.push(plan.reason);
        } else {
          const outcome = await driver.sendReaction(plan.messageId, plan.emoji);
          if (!outcome.ok) {
            console.error(
              `[smart] react ${plan.emoji} failed for ${plan.messageId} in ${groupId}: ` +
                `${outcome.reason} — ${describeReactionFailure(outcome.reason)}` +
                (outcome.detail ? ` (${outcome.detail})` : ""),
            );
            failedReacts++;
            failureReasons.push(outcome.reason);
          }
        }
      }
      if (r.reply) {
        // Prefer the driver's plain send: under whatsapp-web.js the chat
        // path goes through `window.WWebJS.getChat`, which is precisely the
        // injected call that started throwing `r: r` on 2026-08-28 while
        // sends still worked. Keep the chat path as a fallback so nothing
        // regresses if the plain send is the one that breaks next time.
        let sent: unknown;
        let delivered = false;
        try {
          sent = await driver.sendText(groupId, r.reply);
          delivered = true;
        } catch (err) {
          console.error("[smart] reply via client.sendMessage failed, trying chat:", err);
          try {
            sent = await driver.sendTextViaChat(groupId, r.reply);
            delivered = true;
          } catch (err2) {
            console.error("[smart] reply failed:", err2);
          }
        }
        // The server claimed this reply (slice S4 review): ack it with its
        // sent id, as every scheduled post is acked, so a WhatsApp reply
        // quoting MatchTime's reply resolves to its words and match.
        if (delivered && r.replyKey) await ackReply(r.replyKey, "group-reply", sent);
      }
    }

    // Off-Pi signal for the ✅ that IS the player's confirmation. A WARNING
    // server-side, not a critical: attendance is still recorded. It matters
    // because the club reads a missing emoji as "the bot is broken", and in
    // August it was silent to BOTH the player and the log (Message.react()
    // resolved without placing anything, so nothing threw). The group
    // itself is told nothing; see reportFailedReacts.
    inboundStats.reactFailures += failedReacts;

    reportFailedReacts(groupId, failedReacts, reactAttempts, failureReasons);
  } finally {
    inFlightFlush.delete(groupId);
    inFlightIds.delete(groupId);
    if (reflushAfterInFlight.delete(groupId) && (bufferByGroup.get(groupId)?.length ?? 0) > 0) {
      console.log(`[smart] flushing ${groupId} again now: a tagged message came in during the last flush`);
      void flushGroup(driver, groupId).catch((err) => console.error("[smart] re-flush failed:", err));
    }
  }
}

/**
 * What to do when reactions could not be delivered: SHOUT, and only shout.
 *
 * The attendance write is server-side and already happened, so the
 * database looks perfectly healthy while every player in the group sees
 * the bot say nothing. The old `[smart] react failed:` line was one
 * unremarkable error among hundreds and told nobody what it cost. This
 * one names the count, the group, the breakdown by cause, and — crucially —
 * that attendance IS recorded, so whoever reads it before a fixture does
 * not go hand-editing production data. bot-health reports on this line and
 * on `inboundStats.reactFailures`, and the owner gets the alert by email,
 * so neither may change shape without the reporting side moving with it.
 *
 * ── There is deliberately NO group message here (Kemal, 2026-09-16) ──
 * Until today a failed batch also produced one text post in the group:
 * "⚠️ WhatsApp won't let me add my usual reactions right now, so here it
 * is in words: …" (react-fallback.ts, now deleted along with its
 * BOT_REACT_TEXT_FALLBACK switch and cooldown). It fired for real on
 * 2026-09-16, when the whatsapp-web.js 1.34.7 upgrade broke the hand-rolled
 * react path, in a group that had already had too many bot messages that
 * day. Kemal's ruling: never that message again. If reactions cannot be
 * placed, go silent and fix the code so they can. A bot announcing that it
 * cannot react reads as a broken bot, which is worse than a missing tick.
 * So: the failure is counted and logged, and the group hears nothing.
 *
 * Synchronous and total — nothing in here can break the flush that
 * produced it.
 */
function reportFailedReacts(
  groupId: string,
  failed: number,
  attempted: number,
  reasons: string[] = [],
): void {
  if (failed === 0) return;

  // Break the failures down by cause. "Reactions are broken" was the ONLY
  // signal available during the August outage and it was not enough: a
  // page that has gone away, a library API that moved, a message that has
  // fallen out of the cache, and our own synthetic ids all want different
  // responses. Every reason string is defined in react-with-id.ts.
  const tally = new Map<string, number>();
  for (const reason of reasons) tally.set(reason, (tally.get(reason) ?? 0) + 1);
  const breakdown = [...tally.entries()].map(([reason, n]) => `${reason}×${n}`).join(", ");

  // Mitigation wording (2026-09-16): "upgrade whatsapp-web.js" FIRST, and
  // no WA_WEB_VERSION pin advice. Today proved a pin cannot fix a library
  // break — 1.34.6's injection was wrong for every build the archive
  // offered, and only 1.34.7 matched the live one. See
  // MDs/whatsapp-outage-2026-09-16-runbook.md.
  console.error(
    `CRITICAL: ${failed} of ${attempted} reaction(s) could not be delivered in ` +
      `${groupId}${breakdown ? ` [${breakdown}]` : ""}. The attendance IS recorded ` +
      "server-side — the players simply got no ✅/🪑 confirmation, so they will think " +
      "the bot ignored them. Unless the reason above is `synthetic-id` (a message whose " +
      "real WhatsApp id we could not read at all), this means whatsapp-web.js's injected " +
      "page code is out of step with the live WhatsApp Web build. Mitigation: upgrade " +
      "whatsapp-web.js to the release whose injection matches the live build, then " +
      "redeploy with scripts/deploy-pi.sh. See MDs/whatsapp-outage-2026-09-16-runbook.md.",
  );
}


// ─── Analysis before a scheduled post (Sutton FC, 2026-11-29) ───────
/**
 * The ids of this group's messages the analyzer has not seen yet: the ones
 * in the buffer and the ones a running flush is carrying. The scheduler
 * takes them at its first poll of a tick, and counts only those afterwards,
 * so a message that arrives during the flush cannot hold the post again
 * (review of #643, M1).
 *
 * Not counted: a message whose analysis has already failed once (it stays
 * in the buffer for the timer's retry, but can never hold a group's posts
 * while the analyzer is down), and the messages of a flush running longer
 * than `IN_FLIGHT_STALE_MS` (stuck). The post then goes out as it did
 * before this rule, which is the most an outage can cost.
 *
 * Why it matters: Recai's "In" at 16:54 sat in this buffer until the 17:02
 * timer flush, and the 17:00 post was composed without it (12 listed, "2
 * more", when it was 13 and 1).
 */
export function pendingAnalysisIds(groupId: string): string[] {
  const waiting = (bufferByGroup.get(groupId) ?? []).filter((p) => !p.attempts).map((p) => p.waMessageId);
  const flight = inFlightIds.get(groupId);
  const flying = flight && Date.now() - flight.startedAt < IN_FLIGHT_STALE_MS ? flight.ids : [];
  return [...waiting, ...flying];
}

/** How many of `pendingAnalysisIds` there are; with `only`, just those
 *  still pending out of that snapshot. Sent on every due-posts poll as
 *  `x-mt-analysis-pending` (src/lib/analysis-hold.ts). */
export function pendingAnalysisCount(groupId: string, only?: ReadonlySet<string>): number {
  const ids = pendingAnalysisIds(groupId);
  return only ? ids.filter((id) => only.has(id)).length : ids.length;
}

/** True when `p` settles within `ms`; false on the timeout or a stop. */
function settlesWithin(p: Promise<unknown>, ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const finish = (v: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(v);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), Number.isFinite(ms) ? ms : 2 ** 31 - 1);
    signal?.addEventListener("abort", onAbort, { once: true });
    p.then(
      () => finish(true),
      () => finish(true),
    );
  });
}

/**
 * Flush this group now and resolve once the analysis of `only` (default:
 * everything pending now) has landed: first the flush already running, if
 * any, then what is still in the buffer. Messages that arrive meanwhile are
 * not waited for (M1); they go with the next batch as usual.
 *
 * Bounded (review of #643): never longer than `budgetMs`; a flush already
 * running is not waited for past the moment it counts as stuck (M3); a
 * stop (`signal`, the scheduler's stop or a redeploy) ends the wait at once
 * (L6). Never throws: a failed flush puts its messages back (`runFlush`),
 * and they no longer count as pending.
 */
export async function flushGroupAndWait(
  driver: WaDriver,
  groupId: string,
  opts: { budgetMs?: number; signal?: AbortSignal; only?: ReadonlySet<string> } = {},
): Promise<void> {
  const only = opts.only ?? new Set(pendingAnalysisIds(groupId));
  const deadline = Date.now() + (opts.budgetMs ?? Infinity);
  // Three rounds at most: a running flush, the buffer it left behind, and a
  // re-flush that flush may have started on its way out.
  for (let round = 0; round < 3; round++) {
    if (opts.signal?.aborted || pendingAnalysisCount(groupId, only) === 0) return;
    const running = inFlightPromise.get(groupId);
    if (running) {
      const startedAt = inFlightIds.get(groupId)?.startedAt ?? Date.now();
      const until = Math.min(deadline, startedAt + IN_FLIGHT_STALE_MS);
      if (!(await settlesWithin(running, until - Date.now(), opts.signal))) return;
      continue;
    }
    const flush = flushGroup(driver, groupId).catch((err) => console.error("[smart] flush before a post failed:", err));
    if (!(await settlesWithin(flush, deadline - Date.now(), opts.signal))) return;
  }
}

/**
 * Before a watchdog exit (graceful-shutdown.ts): send every group's buffered
 * messages to the server now, retries included, waiting for a flush already
 * running first, all within `budgetMs`. A bare IN/OUT sitting in the buffer
 * would otherwise be lost with the process. Never throws. Resolves with the
 * number of groups it tried.
 */
export async function flushBuffersForShutdown(budgetMs: number): Promise<number> {
  const driver = sharedDriver;
  if (!driver) return 0;
  const groups = new Set<string>();
  for (const [g, buf] of bufferByGroup) if (buf.length > 0) groups.add(g);
  for (const g of inFlightPromise.keys()) groups.add(g);
  if (groups.size === 0) return 0;
  const deadline = Date.now() + budgetMs;
  console.log(`[smart] shutdown: flushing ${groups.size} group(s) before exit`);
  await Promise.all(
    [...groups].map(async (g) => {
      const running = inFlightPromise.get(g);
      if (running && !(await settlesWithin(running, deadline - Date.now()))) return;
      if ((bufferByGroup.get(g)?.length ?? 0) === 0) return;
      const flush = flushGroup(driver, g).catch((err) => console.error("[smart] shutdown flush failed:", err));
      await settlesWithin(flush, deadline - Date.now());
    }),
  );
  return groups.size;
}

// ─── Timer ──────────────────────────────────────────────────────────
/**
 * `groupIds` may be a function (2026-09-17). The list used to be an
 * array captured at `ready`, so a group that started being monitored
 * later (a self-setup, an org enabled by script) was buffered but never
 * flushed. Now every tick asks for the CURRENT list and, whatever it
 * says, also flushes any group that has something buffered: the buffer
 * only ever holds monitored groups, so nothing can sit in it forever.
 * The heartbeat still reports on the org list alone.
 */
export function startBatchFlushTimer(driver: WaDriver, groupIds: string[] | (() => string[])): void {
  sharedDriver = driver;
  if (flushTimer) return; // idempotent

  const current = (): string[] => (typeof groupIds === "function" ? groupIds() : groupIds);
  const toFlush = (): string[] => {
    const ids = new Set(current());
    for (const [g, buf] of bufferByGroup) if (buf.length > 0) ids.add(g);
    return [...ids];
  };

  flushTimer = setInterval(() => {
    const ids = toFlush();
    for (const g of ids) {
      flushGroup(driver, g).catch((err) => console.error("[smart] scheduled flush failed:", err));
    }
    // AFTER the flushes are dispatched, and UNCONDITIONALLY — including
    // the tick where every buffer was empty.
    //
    // This is the whole off-Pi signal, and its unconditionality is the
    // design. The failure it exists to catch (August 2026: every inbound
    // message dropped before the buffer) produces nothing but empty
    // flushes, so a report that only rode along with the analyze POST
    // would have been silent for exactly the three days it was needed.
    //
    // Not awaited and never allowed to throw: `reportHealth` is total, and
    // the flushes above are already in flight, so a slow or failing report
    // cannot delay or break a single customer message.
    void reportHealth(current());
    // One line on the connection's health (the Baileys inbound watchdog:
    // state, seconds since the last inbound message, the last probe), so
    // a deaf-but-connected socket shows in the log at every tick.
    try {
      const line = driver.healthLine?.();
      if (line) console.log(line);
    } catch {
      /* a log line is never the reason a flush breaks */
    }
  }, FLUSH_INTERVAL_MS);

  // Also do one flush a few seconds after startup so any messages that
  // came in right before boot get processed promptly.
  setTimeout(() => {
    for (const g of toFlush()) {
      flushGroup(driver, g).catch(() => {
        /* logged inside */
      });
    }
    // Report at startup too, so a bot that comes up, fails its startup
    // sweep and then sits there says so within seconds rather than waiting
    // out a full flush interval. It is also the first thing that tells the
    // server this org has a heartbeat-capable Pi at all.
    void reportHealth(current());
  }, 15_000);
}

/**
 * Catch-up after a (re)start: re-feed the last ~2h of each monitored
 * group's messages into the analyzer. The server dedupes on waMessageId,
 * so messages already processed are dropped BEFORE any LLM call — only
 * messages that arrived while the bot was down / reconnecting (and were
 * therefore never seen) actually get analysed. Fixes the "message lost
 * during a restart" gap (Kemal 2026-06-06: Ibrahim's "in" landed during
 * a deploy restart and was never registered). Best-effort + idempotent;
 * any per-group failure is logged and skipped.
 */
export async function recoverGroupMessages(
  driver: WaDriver,
  groupIds: string[],
  window: RecoveryWindow = resolveRecoveryWindow(process.env),
  opts: RecoveryOptions = {},
): Promise<void> {
  // `ready` is not once-only: whatsapp-web.js re-injects on every page
  // navigation and emits it again (two `ready` lines under one PID on
  // 2026-09-16). Two sweeps interleaving would feed the same messages into
  // the buffer twice; the server dedupes, but there is no reason to pay
  // for it.
  if (recoverySweepInFlight) {
    console.warn("[recover-group] a sweep is already running; this call is skipped");
    return;
  }
  recoverySweepInFlight = true;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoffSec = nowSec - window.lookbackHours * 60 * 60;
    for (const gid of groupIds) {
      try {
        const fetched = await driver.fetchRecentGroupMessages(gid, window.fetchLimit);
        // OLDEST FIRST, whatever order the page handed them back in. The
        // analyzer reasons over the batch in buffer order and the extractor
        // reads the history buffer as a conversation; a replay that runs
        // newest-first hands both of them the evening backwards.
        const msgs = [...fetched].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
        let queued = 0;
        let beforeFloor = 0;
        let alreadyWaiting = 0;
        let oldestSec = Number.POSITIVE_INFINITY;
        // A club that has just gone live (2026-10-13): nothing from before
        // that instant is fed, neither as a message nor as recent chat.
        // The group was deliberately not listened to until then. Null or
        // absent for every other group: the catch-up it always was.
        const floorMs = opts.notBeforeMs?.(gid) ?? null;
        for (const m of msgs) {
          const ts = m.timestamp ?? 0;
          if (ts > 0 && ts < oldestSec) oldestSec = ts;
          if (m.fromMe) continue;
          if (ts < cutoffSec) continue;
          // BY THE SECOND (PR #250 review, fix 4). WhatsApp stamps whole
          // seconds and the go-live has milliseconds. Comparing in
          // milliseconds dropped a message sent in the same second as GO
          // but after it. The side chosen: lose nothing said AFTER go-live.
          // The price: a message in that same second, a few hundred
          // milliseconds BEFORE go-live, may be fed.
          if (floorMs !== null && ts < Math.floor(floorMs / 1000)) {
            beforeFloor++;
            continue;
          }
          // ONCE PER BATCH (fix 7). The live handler may have buffered
          // this very message a moment ago (a group that has just become
          // monitored), and a page can hand a message back twice. The
          // server's own dedupe looks at what is already STORED, which a
          // copy still waiting in this batch is not.
          const replayId = resolveWaMessageId(m).waMessageId;
          if (isWaitingInBatch(gid, replayId)) {
            alreadyWaiting++;
            continue;
          }
          // ── THE REPLAY IS NOT ITS OWN CONTEXT UNLESS WE MAKE IT SO ────
          //
          // The live `message` handler (index.ts) records every inbound
          // message into this group's history buffer BEFORE enqueueing
          // it, and the server's attendance extractor reads that buffer
          // as "RECENT CHAT". This walk did not, so a batch replayed after
          // a restart reached the extractor with an EMPTY recent chat —
          // the process had just come up and the buffer with it.
          //
          // 2026-09-16 15:09: six bare INs replayed by this walk. The five
          // capitalised "In"s were extracted at 0.9 and written; Idris's
          // lowercase "in" came back at confidence 0.6, the engine's floor
          // discarded it, and he was not in the squad. Measured afterwards,
          // 15 runs each: a bare "in" WITH the batch's own lines in the
          // recent chat is read at 0.9-0.95 every run; with NO recent chat
          // it is 0.6 in 3 of 15 and claimless in 6 more. The word did not
          // change. The context did, and this line is the context.
          //
          // Same identity the live handler uses for its history line: the
          // pushname serialised onto the message (`notifyName`), read
          // without an injected-page call so a broken build cannot strip
          // it. `recordHistory` drops an exact duplicate, so a message the
          // live handler already recorded is not shown to the model twice.
          recordHistory(
            gid,
            {
              authorName: readNotifyName(m),
              body: readMessageBody(m),
              timestamp: new Date(safeTimestampSec(m) * 1000).toISOString(),
            },
            replayId,
          );
          await enqueueForAnalysis(driver, m); // server dedupes on waMessageId
          queued++;
        }
        console.log(
          `[recover-group] ${gid}: fetched ${msgs.length}, re-queued ${queued} from the last ` +
            `${window.lookbackHours}h (limit ${window.fetchLimit}) for catch-up` +
            (floorMs !== null ? `; ${beforeFloor} left out as older than the club's go-live` : "") +
            (alreadyWaiting > 0 ? `; ${alreadyWaiting} already waiting in the batch` : ""),
        );
        // The page hands back the NEWEST `limit` messages. If that many all
        // fall inside the window, older ones inside it were never seen.
        if (msgs.length >= window.fetchLimit && oldestSec >= cutoffSec) {
          console.warn(
            `[recover-group] ${gid}: every fetched message is inside the ${window.lookbackHours}h ` +
              `window, so the window is probably truncated at ${window.fetchLimit} messages. ` +
              `Raise RECOVER_FETCH_LIMIT and restart to reach further back.`,
          );
        }
      } catch (err) {
        // This whole sweep exists to close the restart gap (Kemal 2026-06-06:
        // Ibrahim's "in" landed during a deploy restart and was never
        // registered). When it fails, that gap is silently back open — and it
        // fails on exactly the deploys where it matters most.
        recordDegradedCapability("message-recovery");
        console.error(degradedMessage("message-recovery", err, gid, driver.name));
      }
    }
  } finally {
    recoverySweepInFlight = false;
  }
}

let recoverySweepInFlight = false;

/** Is a message with this id already in the group's unsent batch? */
function isWaitingInBatch(groupId: string, waMessageId: string): boolean {
  return (bufferByGroup.get(groupId) ?? []).some((p) => p.waMessageId === waMessageId);
}

/**
 * Is a catch-up sweep running? A second call while one runs is skipped
 * (see above), so a caller that must not be skipped waits for this to be
 * false first (index.ts, the catch-up for a newly live group).
 */
export function isRecoverySweepRunning(): boolean {
  return recoverySweepInFlight;
}

export interface RecoveryOptions {
  /**
   * A per-group floor, in epoch milliseconds: messages stamped before it
   * are not replayed. For a club that has just gone live this is its
   * go-live time (org-refresh.ts, `catchUpTargets`). Null: no floor.
   */
  notBeforeMs?(groupId: string): number | null | undefined;
}

/** How far back the catch-up reaches, and how many messages it may ask for. */
export interface RecoveryWindow {
  lookbackHours: number;
  fetchLimit: number;
}

const DEFAULT_LOOKBACK_HOURS = 2;
const DEFAULT_FETCH_LIMIT = 50;

/**
 * Env-driven so a one-off wide replay after an outage needs no code change:
 * `RECOVER_LOOKBACK_HOURS=24 RECOVER_FETCH_LIMIT=400` on the restart that
 * follows a multi-hour gap, then removed again. Anything unparseable or
 * non-positive falls back to the default rather than to "nothing".
 */
export function resolveRecoveryWindow(env: Record<string, string | undefined>): RecoveryWindow {
  const positive = (raw: string | undefined): number | undefined => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  return {
    lookbackHours: positive(env.RECOVER_LOOKBACK_HOURS) ?? DEFAULT_LOOKBACK_HOURS,
    fetchLimit: Math.floor(positive(env.RECOVER_FETCH_LIMIT) ?? DEFAULT_FETCH_LIMIT),
  };
}

/**
 * `fetchRecentGroupMessages` MOVED to `src/drivers/wwebjs.ts` in Phase 2
 * of the Baileys migration (`MDs/baileys-migration-plan-2026-09-21.md`),
 * where it is the driver's `fetchRecentGroupMessages`.
 *
 * It was the sharpest piece of whatsapp-web.js knowledge in this file:
 * build a bare `Chat` handle from the group id alone so the read never
 * goes near `getChatModel`, and fall back to `getChatById` (and then to
 * the cached `lastMessage`) only if that fails. All three legs, and the
 * warning line between the first two, moved unchanged. Whether the walk
 * still needs to exist at all under Baileys is the highest-uncertainty
 * question in the migration (plan §1.5 item 44) and is measured in
 * Phase 5, not decided here.
 */

export function stopBatchFlushTimer(): void {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
}

export function _test_flushNow(groupId: string): Promise<void> {
  if (!sharedDriver) return Promise.resolve();
  return flushGroup(sharedDriver, groupId);
}

/** Test-only: snapshot of the inbound counters. */
export function _test_getInboundStats(): BotCounters {
  return { ...inboundStats };
}

/** Test-only: clear all module-level state between cases. */
export function _test_reset(): void {
  historyByGroup.clear();
  bufferByGroup.clear();
  changedMessages.clear();
  takenOutAuthors.clear();
  changedAt.clear();
  nextKickoffMsByGroup.clear();
  inFlightFlush.clear();
  reflushAfterInFlight.clear();
  inFlightPromise.clear();
  inFlightIds.clear();
  sharedDriver = null;
  degradedCapabilities.clear();
  // Reset EVERY counter by rebuilding from the canonical shape, so a
  // counter added to `BotCounters` later cannot silently leak between test
  // cases because somebody forgot to add a line here.
  Object.assign(inboundStats, emptyCounters());
}
