/**
 * The Baileys driver: lifecycle, identity, inbound and outbound.
 *
 * ── Where this sits ─────────────────────────────────────────────────
 * `MDs/baileys-migration-plan-2026-09-21.md`. Phase 3 built the six sends
 * the bot makes (`sendText`, `sendTextWithMentions`, `sendDirectText`,
 * `sendPoll`, `sendReaction`, `replyTo`), the key serialiser they rest on
 * and the bounded store Baileys' `getMessage` reads. Phase 3b added what
 * Phase 3 found no phase owned: the socket lifecycle, the bot's three
 * notions of itself, and message receipt. Phase 4 adds groups, rosters,
 * joins and leaves, poll votes, and the LID-to-phone bridge.
 *
 * `driver-select.ts` refuses `WA_DRIVER=baileys` unless a second switch
 * is set: `WA_SHADOW=1` (receive-only, every send refused at the driver
 * by `src/shadow.ts`) or `WA_BAILEYS_LIVE=1` (sends enabled, the Phase 6
 * cutover, Kemal's decision after the shadow run on the real number).
 *
 * ── The socket is owned by a connection, and injected ───────────────
 * `baileys/lifecycle.ts` builds, pairs, watches and rebuilds the socket
 * (generation counter, `decideOnClose`, a logged-out latch, a persisted
 * pairing-code budget). This file takes it as `deps.connection`, so every
 * line runs in a test against `baileys/fake-socket.ts`. `createBaileysDriver`
 * at the bottom is the only place a real socket is built, and no test
 * calls it. Sends go to `connection.openSocket()`, which is null unless the
 * socket is OPEN, so a send during a reconnect throws rather than hanging.
 *
 * ── The three notions of self (Phase 2 found the code needs all three) ──
 *   selfId()          the phone JID, `447...@c.us`. Compared with
 *                     participant ids and join/leave recipients, and with
 *                     mentions in the setup trigger.
 *   selfIdentities()  every form, selfId first: phone JID and LID. The live
 *                     list the @-mention check (`rewriteMentions`) matches.
 *   selfIds()         phone JID and LID for self-add detection, cached once
 *                     BOTH are known (never a partial answer: a cached
 *                     phone-only list would miss every LID-addressed group
 *                     for the life of the process).
 * All three come from `sock.user` with the device suffix stripped (§2.4)
 * and in whatsapp-web.js spelling, because every comparison above the seam
 * is a string comparison written for that spelling. Under Baileys
 * `selfIdentities` and `selfIds` carry the same two ids; whatsapp-web.js
 * needed them apart (`info.me`, a page read for the LID) and Baileys does
 * not. They could be collapsed; that is a separate, reviewable change,
 * not this one. None of the three throws: there is no throwing getter to
 * inherit, and before the first open they are simply unknown.
 *
 * ── Inbound ─────────────────────────────────────────────────────────
 * Every `messages.upsert` message, whatever its `type`, is logged with that
 * type and its age, and NOTHING is filtered on the type. Whether messages
 * sent while the bot was down come back, and as `notify` or `append`, is
 * the open measurement (§2.15) that decides the restart replay's fate;
 * HomeTenant cannot answer it because it drops everything but `notify`.
 * Duplicates and skipped types get a line too, so a replay can be counted.
 *
 * What is handed up is `baileys/inbound-view.ts`'s view: the fields
 * `wa-read.ts` and `message-id.ts` have always read, with the raw
 * `WAMessage` behind it for `replyTo`. A batch is processed in order, so an
 * offline replay reaches the analyzer oldest first.
 *
 * Reactions go through `baileys/reaction.ts`, which turns a DM target under
 * a LID back into the phone form the database stored before serialising
 * it. When it cannot, the reaction goes up with no id: the exact shape
 * `index.ts` records as `reaction-forwarding` degraded, so the failure
 * reaches the server's health check like a whatsapp-web.js one does, and
 * is logged CRITICAL and counted here.
 *
 * `getContact` and `contactOf` answer from names HARVESTED off inbound
 * messages and `contacts.upsert` (`baileys/contacts.ts`) and from Baileys'
 * LOCAL LID store, never from WhatsApp. For a sender nobody has named, they
 * return a record with no `pushname` and no `name` (and no `number` for an
 * unmapped LID), which every caller already reads as "unknown" and falls
 * back from.
 *
 * ── Every send goes through one door ────────────────────────────────
 * `send()` is the only caller of `sock.sendMessage`. It refuses when
 * there is no open socket (throwing, so the scheduler sees a failed send
 * rather than acking one that never went out), and it records what was
 * sent for `getMessage`. Every text is built by `textContent` or
 * `mentionContent`, which set `linkPreview: null` (§2.6).
 *
 * The scheduler reads a sent message's id with `send-result.ts`, which
 * wants `result.id._serialized`, so each send resolves to a small wrapper
 * carrying the whatsapp-web.js-format id from `serializeKey` (§2.5), after
 * `completeOwnKey` has put OUR JID on our own group posts. The reaction
 * path puts our JID on a reaction to our own post with the SAME function,
 * `ownJidFor`, so the two sides of that join cannot drift apart.
 *
 * ── What this driver refuses, and why ───────────────────────────────
 *   sendTextViaChat  REFUSED, deliberately. The group reply calls it only
 *                    after `sendText` has THROWN; under Baileys a second
 *                    attempt down the same path can only fail again or,
 *                    when the first send got out before it threw, post the
 *                    reply twice (the 2026-07-19 flood was 30+ copies).
 *   listDmChats      No Baileys equivalent: there is no chat store (§2.14).
 *
 * ── The restart replay (Phase 5) ─────────────────────────────────────
 * `fetchRecentGroupMessages` no longer refuses. It is served from
 * `baileys/replay.ts`, a bounded per-chat buffer of what the socket
 * actually delivered, after a short settle window so it does not race
 * WhatsApp's own reconnect delivery. That is the version that works IF
 * the offline replay happens, which is still the plan's open measurement
 * (§2.15). It reports what it served rather than throwing when it has
 * nothing, because a CRITICAL line on every quiet restart is how a log
 * stops being read; the signal is in `stats()` (`historyServed`,
 * `historyEmpty`, `sinceOpen`) and in the `[baileys][history]` line.
 *
 * ── Groups and the LID-to-phone bridge (Phase 4) ─────────────────────
 * `listGroups` reads `groupFetchAllParticipating`; `groupParticipants` and
 * `groupSnapshot` read `groupMetadata`, which is the only NETWORK path from
 * a LID to a phone (§2.7). Every roster read, and every join, feeds
 * `seedFrom`: the pairs go into the harvested directory AND into Baileys'
 * own mapping store via `storeLIDPNMappings`, because rc14 ships
 * `// TODO: Store LID MAPPINGS` and never seeds it itself. Rosters go up in
 * PHONE form wherever a phone is known, so `index.ts` posts phones exactly
 * as it did under whatsapp-web.js. `baileys/groups.ts` has the detail.
 *
 * Both listing members honour the throw contract in `driver.ts`: a failed
 * read throws, so `group-enumeration` and `participant-sync` still reach
 * the heartbeat. A read younger than `GROUP_SWEEP_INTERVAL_MS` (15 min) is
 * served from the cache instead of asking WhatsApp again, so a flapping
 * line does not re-read every roster on every reconnect; the cache is kept
 * exact by `group-participants.update` while connected. The same cache
 * answers Baileys' `cachedGroupMetadata`, but only for a read made in the
 * CURRENT connection: across a reconnect Baileys fetches for itself,
 * because a stale roster would encrypt a group post for the wrong people.
 * The cache also knows each group's addressing mode, which decides which
 * of our ids goes on our own group posts (`ownJidFor`).
 *
 * ── Poll votes (Phase 4) ─────────────────────────────────────────────
 * rc14 does not decrypt votes (the branch is commented out), so
 * `baileys/polls.ts` does it from the `messages.upsert` that carries the
 * encrypted `pollUpdateMessage`, against the poll we sent. Polls are kept
 * in memory AND in an archive beside the auth state, because a MoM vote
 * can arrive a day and a half after the poll and a restart in between must
 * not cost it.
 *
 * ── Two rules, never broken ─────────────────────────────────────────
 * `close()` ends the socket and never calls `logout()`, which unlinks the
 * device and costs a re-pair (§2.10). And nothing here ever asks WhatsApp
 * about a number (§2.2): a hundred such lookups got every linked device on
 * HomeTenant's account unlinked on 2026-09-17.
 */
import { createRosterRefreshLimiter } from "../baileys/roster-refresh.js";
import makeWASocket, {
  DEFAULT_CONNECTION_CONFIG,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  S_WHATSAPP_NET,
  // Aliased: the repo's eslint runs React's rules-of-hooks over everything
  // and reads any `useX()` as a hook. See `baileys/main.ts`.
  useMultiFileAuthState as loadMultiFileAuthState,
  type AnyMessageContent,
  type GroupMetadata,
  type MiscMessageGenerationOptions,
  type WAMessage,
  type WAMessageKey,
  type proto,
} from "baileys";
import qrcode from "qrcode-terminal";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  GroupMembershipEvent,
  InboundMessage,
  InboundPollVote,
  JoinHistoryMessage,
  MessageChangeEvent,
  WaDriver,
} from "../driver.js";
import type { ReactionOutcome } from "../react-with-id.js";
import { acquireInstanceLock } from "../instance-lock.js";
import { legacyJid, parseKey, serializeKey } from "../baileys/key.js";
import {
  completeOwnKey,
  imageContent,
  mentionContent,
  pollContent,
  reactionContent,
  textContent,
} from "../baileys/outbound.js";
import { createSentMessageStore, type SentMessageStore } from "../baileys/sent-store.js";
import {
  inboundDropReason,
  isGroupJid,
  isLidJid,
  lidLookupJid,
  phoneFromJid,
  resolveInboundSender,
  toLegacyUserJid,
  toUserJid,
  type InboundKeyLike,
} from "../baileys/jid.js";
import { createSeenIds } from "../baileys/dedupe.js";
import {
  createUndecryptableTracker,
  withStubAuthor,
  isCiphertextStub,
  UNDECRYPTABLE_GRACE_MS,
  type UndecryptableEntry,
} from "../baileys/undecryptable.js";
import { createRetryCounterCache } from "../baileys/retry-cache.js";
import { createReplayBuffer, type ReplayBuffer } from "../baileys/replay.js";
import { mapInboundMessage, skipReason, toNumber } from "../baileys/inbound.js";
import { decryptSecretEdit, isMergedEdit, readMessageChange, readMessageSecret, readSecretEncrypted } from "../baileys/message-change.js";
import { createMessageSecretStore, startMessageSecretPurgeTimer, type MessageSecretStore } from "../baileys/message-secrets.js";
import {
  JOIN_WATCH_MS,
  createJoinWatch,
  formatHistoryMarkerLine,
  formatHistorySetLines,
  formatHistoryStatusLine,
  formatUnreadContentLine,
  groupHistoryCarrierOf,
} from "../baileys/history-sync.js";
import {
  MAX_BUNDLE_MESSAGES,
  MAX_BUNDLE_TEXT_CHARS,
  formatBundleReport,
  readGroupHistoryBundle,
  type BundleFetch,
  type BundleRow,
} from "../baileys/group-history-bundle.js";
import { JOIN_HISTORY_WINDOW_MS, createJoinHistory } from "../baileys/join-history.js";
import { buildInboundView, rawOf, type BaileysInboundView } from "../baileys/inbound-view.js";
import { mapReaction, type ReactionEvent } from "../baileys/reaction.js";
import { createContactDirectory, type ContactDirectory } from "../baileys/contacts.js";
import { createBaileysConnection, type BaileysConnection, type LifecycleSocket } from "../baileys/lifecycle.js";
import { installStatusAck } from "../baileys/status-ack.js";
import { createCloseTally } from "../baileys/close-tally.js";
import { createSessionLedger, fileLedgerIO } from "../baileys/session-ledger.js";
import {
  authorId,
  authorLid,
  createGroupCache,
  handedUpId,
  isAdminParticipant,
  legacyIdsOf,
  lidPnPairs,
  membershipEvent,
  participantPhone,
  resolveParticipantPhone,
  snapshotFromMetadata,
  type GroupCache,
  type GroupMetaLike,
  type LidPnPair,
  type ParticipantLike,
  type ParticipantsUpdateLike,
} from "../baileys/groups.js";
import { decodePollMessage, describeVia, encodePollMessage, mapPollVote, pollUpdateOf } from "../baileys/polls.js";
import { createPollArchive, type PollArchive } from "../baileys/poll-store.js";
import { createDebouncedWriter, jsonFileIO, type DebouncedWriter } from "../baileys/json-file.js";
import { resolveBaileysConfig } from "../baileys/config.js";
import { resolveWaVersion, shouldReresolveOnClose, type WaVersion } from "../baileys/wa-version.js";
import { createPostabilityTracker, type PostabilityTracker } from "../group-postability.js";
import { makeBaileysLogger } from "../baileys/logging.js";
import {
  createGroupInviteHandler,
  inviteLinkCode,
  inviteMessageOf,
  inviteSenderOf,
  type GroupInviteDeps,
  type GroupInviteHandler,
  type InviteSender,
} from "../baileys/group-invite.js";
import { createGroupAddPrivacyCheck, groupAddPrivacyEnabled, type PrivacySocketLike } from "../baileys/group-add-privacy.js";
import { installLibsignalConsoleFilter } from "../baileys/libsignal-console.js";
import { postGroupInviteCheck } from "../group-invite-api.js";
import { shadowMode } from "../shadow.js";
import { warningFromSendError, type AccountWarning } from "../dm-pacing.js";
import type { PictureReader } from "../picture-reader.js";
import { createLivePictureReader } from "../picture-live.js";
import { withTimeout } from "../with-timeout.js";
import { createInboundWatchdog } from "../baileys/watchdog.js";
import type { WatchdogExitRecord } from "../baileys/watchdog-rules.js";
import { runWatchdogShutdown } from "../graceful-shutdown.js";

/** The part of Baileys' `WASocket` this driver touches. */
export interface BaileysSocketLike extends LifecycleSocket {
  sendMessage(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions,
  ): Promise<WAMessage | undefined>;
  end(error: Error | undefined): void;
  /**
   * Baileys' LOCAL mapping store. `getPNForLID` has no network path;
   * `storeLIDPNMappings` is how a roster read seeds it (rc14 never does).
   */
  signalRepository?: {
    lidMapping?: {
      getPNForLID(lid: string): Promise<string | null>;
      storeLIDPNMappings?(pairs: LidPnPair[]): Promise<void>;
    };
  };
  /** One IQ for every group we are in. Its participants may lack phones. */
  groupFetchAllParticipating?(): Promise<Record<string, GroupMetaLike>>;
  /** The roster, with `phoneNumber` for LID-addressed members. */
  groupMetadata?(jid: string): Promise<GroupMetaLike>;
  /** Leave a group. One IQ about a group we are in; no directory lookup. */
  groupLeave?(jid: string): Promise<void>;
  /** A group's CURRENT invite code (needs admin). Pool L8. */
  groupInviteCode?(jid: string): Promise<string | undefined>;
  /** Accept a private invite (`groupInviteMessage`). Resolves to the group JID. */
  groupAcceptInviteV4?(key: string | WAMessageKey, inviteMessage: proto.Message.IGroupInviteMessage): Promise<unknown>;
  /** What a `chat.whatsapp.com/<code>` link is for. Throws for a bad link. */
  groupGetInviteInfo?(code: string): Promise<{ id?: string | null }>;
  /** Join by an invite link's code. Resolves to the group JID. */
  groupAcceptInvite?(code: string): Promise<string | undefined>;
  /** The server's privacy values, `{ groupadd: "all", ... }`. */
  fetchPrivacySettings?(force?: boolean): Promise<Record<string, string>>;
  updateGroupsAddPrivacy?(value: "all"): Promise<void>;
  /**
   * Baileys' lock every inbound message is decrypted under
   * (messages-recv.js). The watchdog's probe passes through it: a decrypt
   * that has wedged holds it, and the probe then times out.
   */
  messageMutex?: { mutex<T>(code: () => Promise<T>): Promise<T> };
  /** A raw IQ, answered by the server. The probe's fallback: a ping, as Baileys' keepalive sends it. */
  query?(node: { tag: string; attrs: Record<string, string>; content?: unknown }, timeoutMs?: number): Promise<unknown>;
}

export interface BaileysDriverDeps {
  /**
   * The live socket, or null. Defaults to `connection.openSocket()`. Given
   * on its own (no connection), the driver can send but has no lifecycle
   * and no inbound path: the Phase 3 shape, kept for the outbound tests.
   */
  getSocket?(): BaileysSocketLike | null | undefined;
  /** Owns the socket's lifecycle and fans its events out (Phase 3b). */
  connection?: BaileysConnection<BaileysSocketLike>;
  /**
   * How a group addresses its members, when known. Decides which of our
   * ids goes into our own group posts' stored ids, and into the ids of
   * reactions to them: the LID in a LID-addressed group, the phone JID
   * otherwise, as whatsapp-web.js did.
   *
   * Defaults to the group cache (`GroupMetadata.addressingMode`, from the
   * listing or a roster read), so a LID-addressed group gets our LID,
   * exactly as whatsapp-web.js chose (`isLidAddressingMode ? lidUser :
   * meUser`), and pre-cutover ids in such a group keep joining. A group not
   * read yet falls back to the phone form on BOTH sides, which still joins
   * for anything sent under Baileys.
   */
  groupAddressingMode?(groupJid: string): "lid" | "pn" | undefined;
  /** Rosters, the group list and addressing modes. Defaults to a fresh cache. */
  groupCache?: GroupCache;
  /** Whether MatchTime can post in each group (group-postability.ts). Defaults to a fresh tracker. */
  postability?: PostabilityTracker;
  /** Polls we sent, on disk. Defaults to an in-memory archive. */
  pollArchive?: PollArchive;
  /**
   * Each member message's technical key, 7 days, so an encrypted edit can
   * be read (T606, `baileys/message-secrets.ts`). On disk in production;
   * defaults to an in-memory store.
   */
  messageSecrets?: MessageSecretStore;
  /** Write any pending harvested state to disk. Called on every close. */
  flushState?(): void;
  /**
   * The messages the socket delivered, per chat, bounded. What the
   * restart catch-up (`fetchRecentGroupMessages`) is served from.
   * Defaults to a fresh buffer.
   */
  replay?: ReplayBuffer<InboundMessage>;
  /**
   * How long after an open `fetchRecentGroupMessages` waits before
   * answering, so it does not race WhatsApp's reconnect delivery. See the
   * member for why this exists at all.
   */
  historySettleMs?: number;
  /** Injected for tests, so no test ever sleeps. Defaults to setTimeout. */
  wait?(ms: number): Promise<void>;
  /**
   * Downloads a shared-history bundle from WhatsApp's media host
   * (`baileys/group-history-bundle.ts`). Injected for tests, so no test
   * ever touches the network. Defaults to the global fetch.
   */
  fetchMedia?: BundleFetch;
  /**
   * Picture reading (picture-reader.ts): a picture in a monitored group is
   * handed to it instead of straight up, and it hands the message up once,
   * with a transcript or as it was. Absent (every test): handed up as before.
   */
  pictures?: PictureReader | null;
  /**
   * A cancellable timer, for the undecryptable-message grace period.
   * Injected for tests; defaults to an unref'd setTimeout.
   */
  schedule?(fn: () => void, ms: number): { cancel(): void };
  now?(): number;
  /** Injected for tests; defaults to a fresh bounded store. */
  store?: SentMessageStore<proto.IMessage>;
  /** Injected for tests; defaults to a fresh bounded directory. */
  contacts?: ContactDirectory;
  /**
   * Asks the server whether the sender of a group invite is a verified
   * organiser (`group-invite-api.ts`). Absent (most tests): no invite is
   * ever accepted. See `baileys/group-invite.ts`.
   */
  groupInviteCheck?: GroupInviteDeps["check"];
  /** Checks, once per process, who may add MatchTime to groups (`baileys/group-add-privacy.ts`). */
  privacyCheck?: { onOpen(sock: PrivacySocketLike | null | undefined): Promise<void> };
  /**
   * The inbound watchdog (`baileys/watchdog.ts`), told about every open,
   * close and inbound batch. Absent (most tests): nothing is watched.
   */
  watchdog?: { opened(): void; closed(): void; noteInbound(): void; summary(): string } | null;
  /** Bounds on the serial inbound chain's awaits. Injected for tests. */
  inboundTimeouts?: Partial<InboundTimeouts>;
  log?(line: string): void;
  error?(line: string): void;
}

/**
 * What every send resolves to: something `send-result.ts` can read an id
 * out of (`id._serialized`), plus the real key and message for anyone who
 * needs more. `id` is absent only when the key could not be serialised.
 */
export interface BaileysSendResult {
  id?: { _serialized: string };
  key: WAMessageKey;
  message: WAMessage;
}

/** Per-process tallies of the inbound path, for tests and for the log. */
export interface BaileysInboundStats {
  /** Messages seen, by upsert type. The Phase 5 measurement reads this. */
  upserts: Record<string, number>;
  /**
   * The same tally, CLEARED ON EVERY OPEN.
   *
   * This is the §2.15 measurement in a number rather than a log grep:
   * stop the process, have somebody post, start it, read this. If the
   * offline messages are replayed at all they land in the seconds after
   * an open, and this says how many arrived and under which
   * `messages.upsert` type. An empty record after a reconnect that
   * followed a busy gap is the answer "WhatsApp replayed nothing".
   */
  sinceOpen: Record<string, number>;
  /** Calls to `fetchRecentGroupMessages`. */
  historyRequests: number;
  /** Messages those calls handed back. */
  historyServed: number;
  /** Calls that found nothing to hand back. */
  historyEmpty: number;
  delivered: number;
  skipped: number;
  duplicates: number;
  /** Handed up with a LID author because no phone could be found. */
  unresolvedSenders: number;
  reactionsForwarded: number;
  /** Real reactions whose target could not be turned into the stored id. */
  unresolvedReactionTargets: number;
  ownReactionsIgnored: number;
  /** Group lists read from WhatsApp, and served from the cache. */
  listings: number;
  listingsFromCache: number;
  /** Rosters read from WhatsApp (`groupMetadata`), and served from the cache. */
  rosterReads: number;
  rostersFromCache: number;
  /** LID-to-phone pairs written into Baileys' own store. */
  lidPairsStored: number;
  joins: number;
  leaves: number;
  pollVotesForwarded: number;
  /** Votes on a poll we cannot decrypt (sent before the cutover, or lost). */
  pollVotesUndecryptable: number;
  /** CIPHERTEXT stubs: messages Baileys could not decrypt on arrival. */
  undecryptable: number;
  /** Of those, how many had their content arrive later and were handed up. */
  decryptRecovered: number;
  /** Of those, how many were still missing after the grace period. */
  decryptLost: number;
}

/**
 * A message Baileys could not decrypt, whose content never arrived within
 * the grace period. What `onUndecryptable` hands to `index.ts`, which
 * records `message-decryption` degraded for the heartbeat.
 */
export type UndecryptableEvent = UndecryptableEntry;

export interface BaileysDriver extends WaDriver {
  /**
   * For `makeWASocket({ getMessage })`: the message we sent with this key,
   * so Baileys can re-encrypt it when a recipient asks for a retry, and so
   * Phase 4 can decrypt votes on a poll.
   */
  getMessage(key: Pick<WAMessageKey, "id"> | null | undefined): Promise<proto.IMessage | undefined>;
  /**
   * For `makeWASocket({ cachedGroupMetadata })`: a roster read in THIS
   * connection and still fresh, or undefined so Baileys fetches its own.
   */
  cachedGroupMetadata(jid: string): Promise<GroupMetadata | undefined>;
  stats(): BaileysInboundStats;
  /**
   * The inbound watchdog's probe (`baileys/watchdog.ts`): a roster read for
   * the group the last message came from (or a server ping when no group
   * is known), alongside a pass through Baileys' inbound message lock.
   * Resolves with a short label; throws or never settles when unhealthy.
   */
  healthProbe(): Promise<string>;
  /** Start times of sends still in flight. The watchdog never exits mid-send. */
  pendingSendStarts(): number[];
  /**
   * A message stayed undecryptable past the grace period: its content is
   * lost unless the sender posts it again. Fired once per message.
   */
  onUndecryptable(handler: (event: UndecryptableEvent) => void | Promise<void>): void;
}

/** Why a member will not do its job under Baileys. */
export type UnsupportedKind = "not-built-yet" | "no-baileys-equivalent";

/**
 * A driver member refusing, by name.
 *
 * Its own class so a log line or a test can tell "Baileys cannot do this"
 * apart from "WhatsApp said no".
 */
export class BaileysDriverUnsupportedError extends Error {
  override readonly name = "BaileysDriverUnsupportedError";
  constructor(
    readonly member: string,
    readonly kind: UnsupportedKind,
    detail: string,
  ) {
    super(
      `[baileys driver] ${member}: ` +
        `${kind === "not-built-yet" ? "not built yet" : "no Baileys equivalent"}. ${detail}`,
    );
  }
}

/**
 * Bounds on the awaits of the serial inbound chain (8 Dec 2026): every
 * message waits for the one before it, so one await that never settles
 * would leave every later message, in every group, unread. On a timeout the
 * message is logged and the chain moves on. Nothing can be cancelled: a
 * stuck message may still finish later, out of order.
 */
export interface InboundTimeouts {
  /** Baileys' local LID-to-phone store (`getPNForLID`). */
  lidLookupMs: number;
  /** Decrypting and mapping one poll vote. */
  pollVoteMs: number;
  /** Everything one message goes through on the chain. */
  perMessageMs: number;
}
export const DEFAULT_INBOUND_TIMEOUTS: InboundTimeouts = {
  lidLookupMs: 10_000,
  pollVoteMs: 20_000,
  perMessageMs: 45_000,
};

/** A roster read the server refused still proves the server answered. Not 408 (timed out) or 428 (closed). */
const PROBE_ANSWERED_STATUSES = new Set([401, 403, 404]);

/** The socket is down: nothing was sent, or read. */
class NotConnectedError extends Error {
  override readonly name = "NotConnectedError";
  constructor(what = "nothing was sent") {
    super(`[baileys driver] WhatsApp is not connected, so ${what}`);
  }
}

/** A self-add reported by both `groups.upsert` and a participant add is handed up once. */
const SELF_JOIN_DEDUPE_MS = 2 * 60 * 1000;

/**
 * How long after an open the catch-up waits before answering.
 *
 * `index.ts` runs `recoverGroupMessages` inside its open handler, which
 * fires the instant the socket opens. Anything WhatsApp replays arrives
 * in the seconds AFTER that, so an answer given immediately would report
 * "nothing to catch up on" every single time, whatever the truth turns
 * out to be. Ten seconds is long enough for a reconnect burst and short
 * enough that a deploy does not feel stuck.
 */
const HISTORY_SETTLE_MS = 10_000;

/** What the `[baileys][history]` line tells the reader to go and check. */
const HISTORY_OPEN_QUESTION =
  "whether WhatsApp replays messages sent while the bot was down is the plan's open " +
  "measurement (§2.15, the experiment under Phase 3b, run FIRST in Phase 5). If this served " +
  "0 after a restart that spanned real traffic, the replay did not happen and the catch-up " +
  "has to be rebuilt on sock.fetchMessageHistory";

/** `{notify: 3, append: 1}` as `notify=3 append=1`, or `none`. */
function describeUpserts(counts: Record<string, number>): string {
  const parts = Object.entries(counts).map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(" ") : "none";
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A whatsapp-web.js person JID (`@c.us`) in Baileys' spelling; anything else as it is. */
function wireChatJid(chatId: string): string {
  return chatId.endsWith("@c.us") ? `${chatId.slice(0, -"@c.us".length)}@s.whatsapp.net` : chatId;
}

type SelfUser = { id?: string | null; lid?: string | null } | null | undefined;

function emptyStats(): BaileysInboundStats {
  return {
    upserts: {},
    sinceOpen: {},
    historyRequests: 0,
    historyServed: 0,
    historyEmpty: 0,
    delivered: 0,
    skipped: 0,
    duplicates: 0,
    unresolvedSenders: 0,
    reactionsForwarded: 0,
    unresolvedReactionTargets: 0,
    ownReactionsIgnored: 0,
    listings: 0,
    listingsFromCache: 0,
    rosterReads: 0,
    rostersFromCache: 0,
    lidPairsStored: 0,
    joins: 0,
    leaves: 0,
    pollVotesForwarded: 0,
    pollVotesUndecryptable: 0,
    undecryptable: 0,
    decryptRecovered: 0,
    decryptLost: 0,
  };
}

/** `WebMessageInfo.StubType.GROUP_CREATE`: what being put in a group looks like to us. */
const GROUP_CREATE_STUB = 20;

/**
 * A join notice older than this does not open the shared-history gate: it
 * is a notice replayed after time offline, not the bot being added now.
 */
const JOIN_NOTICE_FRESH_SEC = 10 * 60;

const JOIN_HISTORY_PREFIX = "[baileys][join-history]";

/** A Unix time in seconds as ISO 8601, or null when it is not a date a server can store. */
function isoFromSeconds(sec: number): string | null {
  // 2000-01-01 to 2100-01-01: anything else is not when a chat message was sent.
  if (!Number.isFinite(sec) || sec < 946_684_800 || sec > 4_102_444_800) return null;
  try {
    return new Date(sec * 1000).toISOString();
  } catch {
    return null;
  }
}

/**
 * A read that has not finished by now is abandoned: the lock is freed and
 * the entry marked failed whatever the read does afterwards. Twice the
 * download timeout, which only asks the fetch to stop.
 */
const BUNDLE_READ_DEADLINE_MS = 30_000;

/** One bundle waiting to be read, or being read. */
interface BundleJob {
  chat: string;
  id: string;
  bundle: proto.Message.IMessageHistoryBundle;
  sharer: string | null;
  sharerAlt: string | null;
}

/** A bundle's rows, with who sent the bundle (the sharer's own messages name nobody). */
interface CapturedJoinHistory {
  rows: BundleRow[];
  sharer: string | null;
  sharerAlt: string | null;
}

export function makeBaileysDriver(deps: BaileysDriverDeps): BaileysDriver {
  const store = deps.store ?? createSentMessageStore<proto.IMessage>();
  const contacts = deps.contacts ?? createContactDirectory();
  const conn = deps.connection;
  // Phone numbers, JIDs, LIDs and display names ARE logged in full: they
  // are how a new group is debugged (Kemal, 2026-10-15). Message text,
  // media keys, invite codes/links and session keys are never logged.
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const getSocket = deps.getSocket ?? (() => conn?.openSocket() ?? null);
  const stats = emptyStats();
  const firstSighting = createSeenIds();
  const messageHandlers: Array<(msg: InboundMessage) => void | Promise<void>> = [];
  const reactionHandlers: Array<(reaction: unknown) => void | Promise<void>> = [];
  const pollHandlers: Array<(vote: InboundPollVote) => void | Promise<void>> = [];
  const joinHandlers: Array<(e: GroupMembershipEvent) => void | Promise<void>> = [];
  const leaveHandlers: Array<(e: GroupMembershipEvent) => void | Promise<void>> = [];
  const undecryptableHandlers: Array<(e: UndecryptableEvent) => void | Promise<void>> = [];
  const changeHandlers: Array<(c: MessageChangeEvent) => void | Promise<void>> = [];
  // Slice L5a: account warnings for the DM pacer. Fired synchronously.
  const warningHandlers: Array<(w: AccountWarning) => void> = [];
  const fireWarning = (w: AccountWarning | null) => {
    if (!w) return;
    for (const h of warningHandlers) {
      try {
        h(w);
      } catch (err) {
        error(`[baileys] an onAccountWarning handler failed: ${errorText(err)}`);
      }
    }
  };
  const now = deps.now ?? Date.now;
  const timeouts: InboundTimeouts = { ...DEFAULT_INBOUND_TIMEOUTS, ...deps.inboundTimeouts };
  const watchdog = deps.watchdog ?? null;
  /** The group the last inbound message came from: what the health probe reads. */
  let lastInboundGroup: string | null = null;
  /** Sends in flight, by a running number, with their start time. */
  const sendsInFlight = new Map<number, number>();
  let sendSeq = 0;
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      // Never the reason the process stays up.
      (t as { unref?: () => void }).unref?.();
      return { cancel: () => clearTimeout(t) };
    });
  // Diagnostic only (baileys/history-sync.ts): a tally of what reaches a
  // group in the minutes after we are added to it. Counts and reasons.
  const joinWatch = createJoinWatch({ now });
  function watchJoin(chat: string | null | undefined, joinedAtSec?: number): void {
    if (!joinWatch.opened(chat, joinedAtSec)) return;
    log(
      `[baileys][history-sync] after-join ${chat}: tallying everything that arrives in this group ` +
        `for the next ${Math.round(JOIN_WATCH_MS / 1000)}s`,
    );
    schedule(() => {
      for (const l of joinWatch.flush()) log(l);
    }, JOIN_WATCH_MS + 1000);
  }
  // The history WhatsApp shares when we are added to a group. An entry
  // exists ONLY for a group we were just added to; a bundle anywhere else
  // is never downloaded (baileys/join-history.ts).
  const joinHistory = createJoinHistory<CapturedJoinHistory>({ now });
  /**
   * ONE bundle is read at a time, across every group. Reading is bounded
   * (baileys/group-history-bundle.ts), and this keeps several joins at
   * once from multiplying that bound.
   */
  let readingBundle: BundleJob | null = null;
  /**
   * Bundles that arrived while another was being read: at most ONE per
   * group (so at most as many as the store holds groups), read in arrival
   * order as the lock frees, dropped if their join is over by then.
   */
  const queuedBundles = new Map<string, BundleJob>();
  /** Set by `index.ts`: a group the bot already serves never has a bundle read. */
  let servesGroup: (groupId: string) => boolean = () => false;
  /** Told when a bundle is read after the bot-added flow stopped waiting (2026-10-15). */
  const lateJoinHistoryHandlers: Array<(groupId: string) => void> = [];
  function isServed(chat: string): boolean {
    try {
      return servesGroup(chat) === true;
    } catch {
      // Cannot tell: do not read. The capture is a nicety; a club's group is not.
      return true;
    }
  }
  function openJoinHistory(chat: string | null | undefined, how: string, joinKey: string | null = null): void {
    try {
      if (!joinHistory.opened(chat, joinKey)) return;
      // A bundle queued for an earlier stay in this group is not this stay's.
      if (chat) queuedBundles.delete(chat);
      log(
        `${JOIN_HISTORY_PREFIX} ${chat}: we were just added (${how}); a shared history bundle for this ` +
          `group will be read for the next ${Math.round(JOIN_HISTORY_WINDOW_MS / 1000)}s`,
      );
      schedule(() => joinHistory.sweep(), JOIN_HISTORY_WINDOW_MS + 1000);
    } catch (err) {
      error(`${JOIN_HISTORY_PREFIX} could not open the window for ${chat ?? "?"}: ${errorText(err)}`);
    }
  }
  const undecryptable = createUndecryptableTracker({
    now,
    schedule,
    onUnrecovered(entry) {
      stats.decryptLost++;
      error(
        `CRITICAL: [baileys][msg] ${entry.id} in ${entry.chat} from ${entry.sender ?? "?"} could not ` +
          `be decrypted ("${entry.reason}") and neither the sender's re-send nor our phone's ` +
          `placeholder resend arrived within ${Math.round(UNDECRYPTABLE_GRACE_MS / 1000)}s. Its ` +
          "content is lost unless the sender posts it again. If a copy still turns up it will " +
          `be handed up and logged as recovered late. Occurrence #${stats.decryptLost}.`,
      );
      hand(undecryptableHandlers, entry, "onUndecryptable");
    },
  });
  const groupCache = deps.groupCache ?? createGroupCache({ now });
  const postability = deps.postability ?? createPostabilityTracker({ error: (l) => error(l) });
  /** One forced roster re-read per group per ten minutes (mention LIDs). */
  const rosterRefresh = createRosterRefreshLimiter({ now });
  const pollArchive = deps.pollArchive ?? createPollArchive({ io: { load: () => null, save: () => {} }, now });
  const messageSecrets = deps.messageSecrets ?? createMessageSecretStore({ io: { load: () => null, save: () => {} }, now });
  const addressingMode = deps.groupAddressingMode ?? ((jid: string) => groupCache.addressingMode(jid));
  /** Bumped on every open: `cachedGroupMetadata` trusts only this connection's reads. */
  let epoch = 0;
  const recentSelfJoins = new Map<string, number>();
  let cachedSelfIds: string[] | null = null;
  const replay = deps.replay ?? createReplayBuffer<InboundMessage>();
  const settleMs = Math.max(0, deps.historySettleMs ?? HISTORY_SETTLE_MS);
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** When this connection last opened, so the settle window can be measured. */
  let lastOpenAt = now();

  function requireConnection(member: keyof WaDriver): BaileysConnection<BaileysSocketLike> {
    if (!conn) {
      throw new Error(
        `[baileys driver] ${member}: no connection is wired into this driver, so it cannot ` +
          "start or hear anything. Build it with createBaileysDriver().",
      );
    }
    return conn;
  }

  function safeSocket(): BaileysSocketLike | null {
    try {
      return getSocket() ?? null;
    } catch {
      return null;
    }
  }

  /** Any socket, open or not: the local LID store survives a reconnect gap. */
  function anySocket(): BaileysSocketLike | null {
    try {
      return conn?.latestSocket() ?? safeSocket();
    } catch {
      return null;
    }
  }

  function currentUser(): SelfUser {
    try {
      return conn?.user() ?? safeSocket()?.user ?? null;
    } catch {
      return null;
    }
  }

  /** Our ids in the spelling everything above the seam compares. */
  function me(): { pn: string | null; lid: string | null } {
    const user = currentUser();
    return { pn: legacyJid(user?.id), lid: legacyJid(user?.lid) };
  }

  /**
   * Which of our ids a post in this chat carries as its participant. ONE
   * function for both sides of the join: the send path completes our own
   * keys with it, and the reaction path rewrites a reaction's target with
   * it.
   */
  function ownJidFor(user: SelfUser, chatJid: string): string | undefined {
    if (!user) return undefined;
    const mode = addressingMode(chatJid);
    if (mode === "lid" && user.lid) return user.lid;
    return user.id ?? undefined;
  }

  /**
   * Phone digits for a LID, from what we have been TOLD: the harvested
   * directory, then Baileys' local mapping store. Never the network: this
   * direction (`getPNForLID`) has no network path in Baileys at all. May
   * throw if the store does; every caller catches.
   */
  async function phoneForLid(lidJid: string): Promise<string | null> {
    const known = contacts.phoneForLid(lidJid);
    if (known) return known;
    const lookup = lidLookupJid(lidJid);
    const repo = anySocket()?.signalRepository?.lidMapping;
    if (!lookup || !repo) return null;
    const pn = await withTimeout(repo.getPNForLID(lookup), timeouts.lidLookupMs, `[baileys] LID lookup for ${lookup}`);
    const phone = phoneFromJid(pn);
    if (phone) contacts.learnPair(lookup, toUserJid(phone));
    return phone;
  }

  async function senderPhoneOf(key: InboundKeyLike): Promise<ReturnType<typeof resolveInboundSender>> {
    return resolveInboundSender(key, async (lid) => {
      const phone = await phoneForLid(lid);
      return phone ? toUserJid(phone) : null;
    });
  }

  /** A contact record in the shape the callers read. Never throws, never asks WhatsApp. */
  async function contactRecord(
    jid: string | null | undefined,
    hint: { phone?: string | null; pushname?: string | null; lid?: string | null; altPhone?: string | null } = {},
  ): Promise<Record<string, unknown>> {
    const key = legacyJid(jid);
    const names = contacts.namesFor(key);
    let phone = hint.phone ?? phoneFromJid(key);
    if (!phone && key && isLidJid(key)) {
      try {
        phone = await phoneForLid(key);
      } catch {
        phone = null;
      }
    }
    const self = me();
    return {
      id: { _serialized: key ?? "" },
      number: phone ?? undefined,
      pushname: hint.pushname ?? names.pushname,
      name: names.name,
      verifiedName: names.verifiedName,
      shortName: undefined,
      isMe: !!key && (key === self.pn || key === self.lid),
      // Only for an inbound message's sender (contactOf), and only when the
      // envelope said so: the DM forward's senderLid / senderAltPhone.
      ...(hint.lid ? { lid: hint.lid } : {}),
      ...(hint.altPhone ? { altPhone: hint.altPhone } : {}),
    };
  }

  /** Our ids in legacy spelling, for self checks against rosters. */
  function selfLegacy(): Set<string> {
    const self = me();
    return new Set([self.pn, self.lid].filter((s): s is string => !!s));
  }

  /**
   * Is one of these spellings an admin of the group (2026-11-15)? Its
   * roster from the cache, else ONE `groupMetadata` read, as every roster
   * read here is. NULL when it cannot be read: the delete is then kept and
   * checked again on its retry, never taken as "not an admin" for good.
   */
  async function senderIsGroupAdmin(groupJid: string, senderJids: string[]): Promise<boolean | null> {
    if (senderJids.length === 0) return false;
    try {
      const meta = await readRoster(groupJid, "onMessageChange");
      return (meta.participants ?? []).some((p) => isAdminParticipant(p) && legacyIdsOf(p).some((id) => senderJids.includes(id)));
    } catch (err) {
      log(`[baileys][msg] could not read ${groupJid}'s admins for a delete (checked again later): ${errorText(err)}`);
      return null;
    }
  }

  function pollMessage(id: string): proto.IMessage | undefined {
    return store.get({ id }) ?? decodePollMessage(pollArchive.get(id)) ?? undefined;
  }

  // ── Groups and the LID-to-phone bridge ─────────────────────────────────

  /**
   * Learn every LID-to-phone pair these participants carry, and write them
   * into Baileys' OWN store, which rc14 never seeds from group metadata.
   * The pairs are full wire JIDs (`lidPnPairs`): a bare user part or an
   * `@c.us` phone would be skipped by the store without a word. A failed
   * write is logged and does not fail the read: the roster is still good,
   * and the harvested directory already has the pairs.
   */
  async function seedFrom(participants: ReadonlyArray<ParticipantLike | string>, where: string): Promise<number> {
    const pairs = lidPnPairs(participants);
    for (const p of pairs) contacts.learnPair(p.lid, p.pn);
    if (pairs.length === 0) return 0;
    const repo = anySocket()?.signalRepository?.lidMapping;
    if (!repo?.storeLIDPNMappings) {
      error(`[baileys][groups] no mapping store to seed for ${where}; ${pairs.length} pair(s) kept in memory only`);
      return 0;
    }
    try {
      await repo.storeLIDPNMappings(pairs);
      stats.lidPairsStored += pairs.length;
      return pairs.length;
    } catch (err) {
      error(
        `[baileys][groups] storeLIDPNMappings failed for ${where}: ${errorText(err)}. ` +
          `${pairs.length} pair(s) kept in the harvested directory only.`,
      );
      return 0;
    }
  }

  /** A roster from the cache when fresh, else ONE `groupMetadata`. Throws on failure. */
  async function readRoster(groupId: string, member: keyof WaDriver): Promise<GroupMetaLike> {
    const sock = getSocket();
    if (!sock) throw new NotConnectedError(`${member} could not read ${groupId}`);
    const cached = groupCache.verified(groupId);
    if (cached) {
      stats.rostersFromCache++;
      const age = Math.round((groupCache.verifiedAgeMs(groupId) ?? 0) / 1000);
      log(`[baileys][groups] ${groupId} roster served from cache (read ${age}s ago; re-read after 15 min)`);
      return cached;
    }
    if (!sock.groupMetadata) throw new Error(`[baileys driver] ${member}: this socket has no groupMetadata`);
    const meta = await sock.groupMetadata(groupId);
    groupCache.putVerified(meta, epoch);
    postability.applyMetadata(meta, selfLegacy());
    stats.rosterReads++;
    const stored = await seedFrom(meta.participants ?? [], groupId);
    let phones = 0;
    let lidOnly = 0;
    for (const p of meta.participants ?? []) {
      if (participantPhone(p)) phones++;
      else lidOnly++;
    }
    log(
      `[baileys][groups] ${groupId} ${JSON.stringify(meta.subject ?? "")} (addressing ${meta.addressingMode ?? "?"}): ` +
        `${(meta.participants ?? []).length} participant(s), ${phones} with a phone from WhatsApp, ` +
        `${lidOnly} LID only; ${stored} LID-phone pair(s) stored`,
    );
    return meta;
  }

  function handJoin(event: GroupMembershipEvent, self: boolean): void {
    if (self && event.chatId) {
      const last = recentSelfJoins.get(event.chatId);
      if (last !== undefined && now() - last < SELF_JOIN_DEDUPE_MS) {
        log(`[baileys][groups] self-add in ${event.chatId} already handed up; not twice`);
        return;
      }
      recentSelfJoins.set(event.chatId, now());
      openJoinHistory(event.chatId, "a participants update");
    }
    stats.joins++;
    hand(joinHandlers, event, "onGroupJoin");
  }

  async function receiveParticipants(update: ParticipantsUpdateLike): Promise<void> {
    if (!update?.id) return;
    await seedFrom(update.participants ?? [], `${update.action} in ${update.id}`);
    const self = selfLegacy();
    groupCache.applyParticipants(update, self);
    postability.applyParticipants(update, self);
    const mapped = await membershipEvent(update, { phoneForLid });
    if (!mapped) return;
    const ids = mapped.event.recipientIds ?? [];
    log(
      `[baileys][groups] ${mapped.kind} in ${update.id}: [${ids.join(", ")}] author=${mapped.event.author ?? "?"}`,
    );
    if (mapped.kind === "join") {
      handJoin(mapped.event, ids.some((id) => self.has(id)));
    } else {
      // We were removed: this join is over. A re-add opens a fresh entry.
      if (ids.some((id) => self.has(id))) {
        joinHistory.closed(update.id);
        queuedBundles.delete(update.id);
      }
      stats.leaves++;
      hand(leaveHandlers, mapped.event, "onGroupLeave");
    }
  }

  /** A group created with us in it. Reported as one self-add join. */
  async function receiveGroupUpsert(meta: GroupMetaLike): Promise<void> {
    if (!meta?.id) return;
    groupCache.putVerified(meta, epoch);
    postability.applyMetadata(meta, selfLegacy());
    await seedFrom(meta.participants ?? [], `new group ${meta.id}`);
    const self = me();
    const mine = self.pn ?? self.lid;
    if (!mine) return;
    const event: GroupMembershipEvent = { chatId: meta.id, recipientIds: [mine] };
    const author = await authorId(meta.author, meta.authorPn, phoneForLid);
    if (author) event.author = author;
    const lid = authorLid(meta.author);
    if (lid) event.authorLid = lid;
    log(`[baileys][groups] added to a new group ${meta.id} ${JSON.stringify(meta.subject ?? "")} by ${author ?? "?"}`);
    watchJoin(meta.id);
    openJoinHistory(meta.id, "a new group");
    handJoin(event, true);
  }

  async function receivePollVote(m: WAMessage): Promise<void> {
    const key = m?.key ?? {};
    if (!firstSighting(`${key.remoteJid ?? "?"}|${key.id ?? "?"}`)) {
      stats.duplicates++;
      return;
    }
    const mapped = await withTimeout(
      mapPollVote(m, {
        pollMessage,
        self: () => {
          const u = currentUser();
          return { pn: u?.id ?? null, lid: u?.lid ?? null };
        },
        ownJidFor: (chat) => ownJidFor(currentUser(), chat),
        phoneForLid,
      }),
      timeouts.pollVoteMs,
      `[baileys][poll] reading the vote ${key.id ?? "?"}`,
    );
    if (mapped.kind === "forward") {
      stats.pollVotesForwarded++;
      log(
        `[baileys][poll] vote from ${mapped.payload.voter} on ${mapped.payload.parentMessage?.id?._serialized} ` +
          `options=[${(mapped.payload.selectedOptions ?? []).map((o) => o.name).join(", ")}] ${describeVia(mapped.via)}`,
      );
      hand(pollHandlers, mapped.payload, "onPollVote");
    } else if (mapped.kind === "undecryptable") {
      stats.pollVotesUndecryptable++;
      error(
        `CRITICAL: [baileys][poll] a vote on poll ${mapped.pollId} could not be read: ${mapped.reason}. ` +
          "It is not counted; MoM for that poll falls back to app voting. " +
          `Occurrence #${stats.pollVotesUndecryptable}.`,
      );
    }
  }

  // ── Group invites (2026-10-15) ───────────────────────────────────────

  /**
   * Is MatchTime already in this group? The listing and a fresh roster
   * first; otherwise ONE `groupMetadata`, which WhatsApp answers only for a
   * member. Never throws.
   */
  async function alreadyInGroup(groupJid: string): Promise<boolean> {
    if (groupCache.listing()?.some((g) => g.id === groupJid)) return true;
    const self = selfLegacy();
    const inRoster = (meta: GroupMetaLike | null | undefined) =>
      (meta?.participants ?? []).some((p) => legacyIdsOf(p).some((id) => self.has(id)));
    if (inRoster(groupCache.verified(groupJid))) return true;
    const sock = safeSocket();
    if (!sock?.groupMetadata) return false;
    try {
      return inRoster(await sock.groupMetadata(groupJid));
    } catch {
      return false;
    }
  }

  /**
   * The self-join an invite produced, handed up with the INVITER as its
   * author, exactly as a participants update would. `handJoin` dedupes it
   * against that update (rc14 emits one for a private invite, see
   * `baileys/group-invite.ts`; for a link nothing is emitted locally).
   */
  async function joinedByInvite(groupJid: string, sender: InviteSender): Promise<void> {
    const self = me();
    const mine = self.pn ?? self.lid;
    if (!mine) return;
    const event: GroupMembershipEvent = { chatId: groupJid, recipientIds: [mine] };
    const pn = sender.phone ? toUserJid(sender.phone) : null;
    const author = await authorId(sender.jid, pn, phoneForLid);
    if (author) event.author = author;
    const lid = authorLid(sender.jid);
    if (lid) event.authorLid = lid;
    watchJoin(groupJid);
    handJoin(event, true);
  }

  const invites: GroupInviteHandler | null = deps.groupInviteCheck
    ? createGroupInviteHandler({
        check: deps.groupInviteCheck,
        async acceptV4(key, invite) {
          const sock = getSocket();
          if (!sock?.groupAcceptInviteV4) throw new NotConnectedError("the invite was not accepted");
          const out = await sock.groupAcceptInviteV4(key as WAMessageKey, invite);
          return typeof out === "string" ? out : undefined;
        },
        async inviteInfo(code) {
          const sock = getSocket();
          if (!sock?.groupGetInviteInfo) throw new NotConnectedError("the link was not read");
          return sock.groupGetInviteInfo(code);
        },
        async acceptLink(code) {
          const sock = getSocket();
          if (!sock?.groupAcceptInvite) throw new NotConnectedError("the link was not joined");
          return sock.groupAcceptInvite(code);
        },
        alreadyIn: alreadyInGroup,
        joined(groupJid, sender) {
          void joinedByInvite(groupJid, sender).catch((err) =>
            error(`[baileys][group-invite] could not hand up the join: ${errorText(err)}`),
          );
        },
        now,
        log,
        error,
      })
    : null;

  /** The inviter, for the server's check. Never asks WhatsApp. */
  async function inviteSender(key: InboundKeyLike): Promise<InviteSender> {
    let phone: string | null = null;
    try {
      phone = (await senderPhoneOf(key)).phone;
    } catch {
      phone = null;
    }
    return inviteSenderOf(key, phone);
  }

  // ── Inbound wiring ───────────────────────────────────────────────────

  /** A batch at a time, in order, so a replay reaches the analyzer oldest first. */
  let inboundChain: Promise<void> = Promise.resolve();
  let reactionChain: Promise<void> = Promise.resolve();

  function ageOf(m: WAMessage): string {
    const ts = toNumber(m?.messageTimestamp);
    return ts > 0 ? String(Math.max(0, Math.round(Date.now() / 1000 - ts))) : "?";
  }

  function hand<T>(handlers: Array<(arg: T) => void | Promise<void>>, arg: T, what: string): void {
    for (const h of handlers) {
      try {
        void Promise.resolve(h(arg)).catch((err) =>
          error(`[baileys] ${what} handler failed: ${errorText(err)}`),
        );
      } catch (err) {
        error(`[baileys] ${what} handler failed: ${errorText(err)}`);
      }
    }
  }

  async function receive(m: WAMessage, upsertType: string, requestId?: string): Promise<void> {
    stats.upserts[upsertType] = (stats.upserts[upsertType] ?? 0) + 1;
    stats.sinceOpen[upsertType] = (stats.sinceOpen[upsertType] ?? 0) + 1;
    let key = m?.key ?? {};
    // Learn first, from every message, including the ones not handed up: a
    // reaction arrives as a message too, and its pushName names a reactor
    // who may never type.
    contacts.learnFromMessage(key, m?.pushName);

    const line =
      `[baileys][msg] upsert=${upsertType}${requestId ? ` requestId=${requestId}` : ""} ` +
      `chat=${key.remoteJid ?? "?"} id=${key.id ?? "?"} age=${ageOf(m)}s`;

    // Diagnostic only (baileys/history-sync.ts): names an upsert that is a
    // way history travels. It changes nothing about what happens to it.
    const historyLine = formatHistoryMarkerLine(m, upsertType);
    if (historyLine) log(historyLine);
    // The join notice itself (Baileys' stub for "you were put in this
    // group") opens the tally, so nothing that follows it is missed while
    // the group events are still being worked through on their own chain.
    if (!m?.message && (m as { messageStubType?: unknown })?.messageStubType === GROUP_CREATE_STUB) {
      watchJoin(key.remoteJid, toNumber(m?.messageTimestamp));
      const sentAt = toNumber(m?.messageTimestamp);
      if (sentAt > 0 && Math.abs(now() / 1000 - sentAt) <= JOIN_NOTICE_FRESH_SEC) {
        openJoinHistory(key.remoteJid, "the join notice", key.id ? `notice:${key.id}` : null);
      }
    }
    // Shared history (a notice, or the bundle itself). Started here and
    // NOT awaited: the download must never hold up this chain, which is
    // the one the live club's messages come through.
    noteSharedHistory(m);
    const tally = (outcome: string) =>
      joinWatch.note(key.remoteJid, { upsertType, sentAtSec: toNumber(m?.messageTimestamp), outcome });

    const drop = inboundDropReason(key, { keepOwn: true });
    if (drop) {
      stats.skipped++;
      log(`${line} skipped: ${drop}`);
      tally(`skipped: ${drop}`);
      return;
    }
    // A message Baileys could not decrypt. NOT a system notice and NOT
    // marked seen: Baileys has asked the sender and our phone for it, and
    // the content arrives later as its own upsert with this same id
    // (baileys/undecryptable.ts). Held until then, or reported lost.
    if (isCiphertextStub(m)) {
      const entry = undecryptable.noteStub(m, upsertType);
      tally(
        !entry
          ? "skipped: an undecryptable copy of a message already handed up"
          : `could not be decrypted${entry.repeat ? " again" : ""} ("${entry.reason}")`,
      );
      if (!entry) {
        log(`${line} skipped: an undecryptable copy of a message already handed up`);
      } else if (entry.repeat) {
        log(`${line} could not be decrypted again (still waiting for its content)`);
      } else {
        stats.undecryptable++;
        log(
          `${line} could not be decrypted ("${entry.reason}", sender ${entry.sender ?? "?"}); ` +
            "Baileys has asked for a re-send. Waiting up to " +
            `${Math.round(UNDECRYPTABLE_GRACE_MS / 1000)}s for its content`,
        );
      }
      return;
    }
    if (key.id && m?.message) {
      const recovered = undecryptable.resolve(key.id);
      if (recovered) {
        stats.decryptRecovered++;
        // The copy can arrive with no author at all (2026-09-29); its
        // stub named one. See `withStubAuthor`.
        const filled = withStubAuthor(m, recovered.entry);
        const authorFilled = filled !== m;
        if (authorFilled) {
          m = filled;
          key = m.key ?? {};
          contacts.learnFromMessage(key, m.pushName);
        }
        log(
          `${line} recovered${recovered.late ? " late" : ""}: the content of a message that ` +
            `failed to decrypt arrived after ${Math.round(recovered.waitedMs / 1000)}s` +
            (authorFilled ? `; its author was missing and was taken from the stub (${recovered.entry.sender ?? "?"})` : ""),
        );
      }
    }
    // A group invite DMed to us ("Invite to group"). Never handed up: it is
    // not a chat message. Checked and accepted off this chain, which the
    // live clubs' messages come through (baileys/group-invite.ts).
    if (!isGroupJid(key.remoteJid) && !key.fromMe && inviteMessageOf(m)) {
      stats.skipped++;
      log(`${line} a group invite${invites ? "" : " (invites are not handled by this process)"}`);
      tally("a group invite");
      if (invites) {
        const inviteKey = key;
        const inviteMsg = m;
        void inviteSender(inviteKey)
          .then((sender) => invites.handleInviteMessage(inviteMsg, sender))
          .catch((err) => error(`[baileys][group-invite] invite-message: failed: ${errorText(err)}`));
      }
      return;
    }
    // A poll vote is not a chat message: it is decrypted and handed to
    // onPollVote, and never reaches the analyzer.
    if (pollUpdateOf(m)) {
      log(`${line} poll vote`);
      tally("a poll vote");
      await receivePollVote(m);
      return;
    }
    // A delete for everyone, or an edit (2026-11-15): handed up on its own
    // event so the words can leave what MatchTime stored, and NEVER as a
    // chat message, so an edit is not analysed again. Our own edits are not
    // a member's words; our own deletes may be (an admin on the bot's
    // phone), so they go up. The log line carries ids, never the text.
    // An original Baileys merged its edit into (after a reconnect) is not a
    // change: it is handed up below as the message, as it arrived, plus an
    // edit (ids only), so the server forgets its stored words.
    // Each member message's technical key (T606): kept 7 days so an edit
    // sent encrypted can be read. The key only, never the words, never logged.
    const secretOf = readMessageSecret(m);
    if (secretOf) messageSecrets.remember(secretOf);
    // An edit sent encrypted (T606): decrypted with the original's kept key
    // into the plain edit notice, and read below exactly as one. When it
    // cannot be read, it falls through to the skip line with the reason.
    let secretEditFailure: string | null = null;
    let decryptedEdit = false;
    const secretEdit = decryptSecretEdit(m, (id) => messageSecrets.get(id));
    if (secretEdit.ok) {
      m = secretEdit.message;
      decryptedEdit = true;
    } else if (secretEdit.reason !== "not-an-edit") {
      secretEditFailure = secretEdit.reason;
    }
    const change = readMessageChange(m);
    if (change) {
      const what = change.kind === "revoke" ? "a delete for everyone" : "an edit";
      if (change.kind === "edit" && key.fromMe) {
        log(`${line} ${what} of ${change.targetId} by MatchTime itself, not handed up`);
        tally(`${what} (ours)`);
        return;
      }
      // An edit with no words (an event's new name, a caption removed) is
      // never handed up: the server would put nothing in place of the
      // stored words and blank them (T606 review). Ids only on the line.
      if (change.kind === "edit" && !change.text) {
        stats.skipped++;
        log(`${line} ${what}${decryptedEdit ? " (decrypted)" : ""} of ${change.targetId} has no words, not handed up`);
        tally(`${what} (no words)`);
        return;
      }
      const isGroup = isGroupJid(change.chatJid);
      // Who sent it, every spelling: MatchTime's own number for our own
      // device's delete (an admin deleting from the bot's phone).
      const senderJids = key.fromMe
        ? [...selfLegacy()]
        : [
            ...new Set(
              (isGroup ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt])
                .map((j) => legacyJid(j))
                .filter((j): j is string => !!j),
            ),
          ];
      let senderPhone: string | null = null;
      if (!key.fromMe) {
        const who = await senderPhoneOf(key);
        senderPhone = who.phone;
      }
      const event: MessageChangeEvent = {
        kind: change.kind,
        chatId: isGroup ? change.chatJid : (legacyJid(change.chatJid) ?? change.chatJid),
        isGroup,
        messageId: change.targetId,
        senderJids,
        senderPhone,
        byAdmin: false,
        fromMe: key.fromMe === true,
      };
      // An edit's new words and time (round 14), set by name: the driver
      // builds no message body here.
      if (change.kind === "edit" && change.text) event.text = change.text;
      if (change.kind === "edit" && change.editedAt) event.editedAt = change.editedAt;
      // Only a delete may come from an admin; an edit is its author's or
      // nothing. Whether the sender IS an admin is read by the change
      // handler (`isGroupAdmin`), never here: a roster read on this serial
      // queue would hold up every club's messages behind it (round 8).
      if (isGroup && change.kind === "revoke") event.adminUnknown = true;
      log(
        `${line} ${what}${decryptedEdit ? " (decrypted)" : ""} of ${change.targetId} group=${isGroup} fromMe=${event.fromMe} ` +
          `adminUnknown=${event.adminUnknown === true} handed up as a change`,
      );
      tally(what);
      hand(changeHandlers, event, "onMessageChange");
      return;
    }
    const mapped = mapInboundMessage(m);
    if (!mapped) {
      stats.skipped++;
      const reason = skipReason(m);
      // An encrypted edit (T600): which message it edits, ids only, on the
      // line and never in the tally, so a real one can be traced.
      const secret = readSecretEncrypted(m);
      const target = secret
        ? ` target=${secret.targetId ?? "?"} targetFromMe=${secret.targetFromMe ?? "?"}${secretEditFailure ? ` reason=${secretEditFailure}` : ""}`
        : "";
      log(`${line} skipped: ${reason}${target}`);
      // Diagnostic only: WHAT was on a message we could not put a type to,
      // by field name. This is where a shared-history bundle shows up.
      if (reason === "no content type") log(formatUnreadContentLine(m, upsertType));
      tally(`skipped: ${reason}`);
      return;
    }
    if (!firstSighting(`${mapped.chatJid}|${mapped.id}`)) {
      stats.duplicates++;
      log(`${line} duplicate delivery, not handed up again`);
      tally("a duplicate delivery");
      return;
    }
    undecryptable.delivered(mapped.id);

    let senderPhone: string | null = null;
    let source = "";
    if (mapped.senderJid && !mapped.fromMe) {
      const who = await senderPhoneOf(key);
      if (who.phone !== null) {
        senderPhone = who.phone;
        source = who.source;
      } else {
        stats.unresolvedSenders++;
        error(
          `[baileys][msg] sender UNRESOLVED for ${mapped.id}: ${who.reason}` +
            `${who.lid ? ` (lid ${who.lid})` : ""}. Handed up under the LID; the server will ` +
            "try the pushname.",
        );
      }
    }

    const view: BaileysInboundView = buildInboundView(m, mapped, { upsertType, senderPhone });
    // Remembered BEFORE it is handed up, and whatever the upsert type
    // was: if WhatsApp does replay an offline gap, this is where the
    // restart catch-up finds it. Keyed on the view's own `from`, which is
    // the spelling `index.ts` passes back in (baileys/replay.ts).
    if (mapped.isGroup) replay.remember(view.from, view as InboundMessage);
    stats.delivered++;
    log(
      `${line} group=${mapped.isGroup} fromMe=${mapped.fromMe} ` +
        `sender=${view.baileys.senderJid ?? "?"} phone=${senderPhone ?? "?"}${source ? `(${source})` : ""} ` +
        `name=${mapped.pushName ?? "?"} type=${mapped.type} bodyLen=${mapped.body.length} ` +
        `media=${mapped.hasMedia} mentions=${mapped.mentionedJids.length}`,
    );
    tally(`handed up (${mapped.type})`);
    // A message Baileys merged its author's edit into (after a reconnect):
    // handed up as it arrived, as any message is, and ALSO as an edit by its
    // author (ids only), so the server forgets its stored words. Nothing
    // else about it changes (2026-11-15).
    // With no words (a caption removed) it is the message only: an edit
    // with no words would blank the stored words (T606 review).
    if (mapped.isGroup && !mapped.fromMe && isMergedEdit(m) && mapped.body) {
      const senderJids = [...new Set([key.participant, key.participantAlt].map((j) => legacyJid(j)).filter((j): j is string => !!j))];
      log(`${line} a merged edit of ${mapped.id}: handed up as the message, and as an edit`);
      tally("a merged edit");
      // Its new words are the message as it arrived (round 14).
      const merged: MessageChangeEvent = { kind: "edit", chatId: mapped.chatJid, isGroup: true, messageId: mapped.id, senderJids, senderPhone, byAdmin: false, fromMe: false };
      if (mapped.body) merged.text = mapped.body;
      if (mapped.timestampSec) merged.editedAt = mapped.timestampSec * 1000;
      hand(changeHandlers, merged, "onMessageChange");
    }
    // Picture reading: handed up by the reader, once, after it is read.
    if (deps.pictures?.wants(view as InboundMessage)) {
      deps.pictures.handle(view as InboundMessage, m, (v) => hand(messageHandlers, v, "onMessage"));
      return;
    }
    // A pasted group invite link in a DM (2026-10-15). Checked off this
    // chain; handed up as before UNLESS MatchTime joined the group for a
    // verified organiser, so a stranger's link reaches dm-reply as it
    // always did.
    const linkCode = invites && !mapped.isGroup && !mapped.fromMe ? inviteLinkCode(mapped.body) : null;
    if (invites && linkCode) {
      log(`${line} carries a group invite link`);
      const inviteKey = key;
      void inviteSender(inviteKey)
        .then((sender) => invites.handleInviteLink(linkCode, sender))
        .catch((err) => {
          error(`[baileys][group-invite] invite-link: failed: ${errorText(err)}`);
          return "failed" as const;
        })
        .then((outcome) => {
          if (outcome !== "joined") hand(messageHandlers, view as InboundMessage, "onMessage");
        });
      return;
    }
    hand(messageHandlers, view as InboundMessage, "onMessage");
  }

  // ── History shared at a join ─────────────────────────────────────────

  /**
   * A shared-history notice or bundle on this message, if any. Reads the
   * bundle ONLY when the group is one we were just added to. Synchronous
   * and total: it starts the download and returns.
   */
  function noteSharedHistory(m: WAMessage): void {
    try {
      const carrier = groupHistoryCarrierOf(m);
      if (!carrier) return;
      const chat = m?.key?.remoteJid;
      const id = m?.key?.id ?? "?";
      if (!chat || !isGroupJid(chat)) return;
      if (!joinHistory.joined(chat)) {
        if (carrier.bundle) {
          log(
            `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} ignored: this is not a group we were just ` +
              "added to, so it is not downloaded",
          );
        }
        return;
      }
      // A group the bot already serves (a club removed and re-added us):
      // its history is not ours to fetch, and nothing would read it.
      if (isServed(chat)) {
        if (carrier.bundle) {
          log(
            `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} ignored: this group is already one of our ` +
              "clubs, so it is not downloaded",
          );
        }
        return;
      }
      joinHistory.announce(chat);
      if (!carrier.bundle) return;
      if (m.key?.fromMe) {
        log(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} ignored: it is one of our own messages`);
        return;
      }
      if (!joinHistory.canBegin(chat)) {
        log(
          `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} ignored: this join's shared history was ` +
            "already read, is being read, or could not be read (one bundle per join)",
        );
        return;
      }
      const job: BundleJob = {
        chat,
        id,
        bundle: carrier.bundle,
        sharer: m.key?.participant ?? (m as { participant?: string | null }).participant ?? null,
        sharerAlt: (m.key as InboundKeyLike | undefined)?.participantAlt ?? null,
      };
      if (readingBundle !== null) {
        // Not refused: the group would lose its history and its reader
        // would wait the full 25 s for nothing. One waits per group.
        queuedBundles.set(chat, job);
        log(
          `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} queued: another bundle is being read ` +
            "(one at a time); it is read next",
        );
        return;
      }
      readBundle(job);
    } catch (err) {
      error(`${JOIN_HISTORY_PREFIX} could not look at a shared-history message: ${errorText(err)}`);
    }
  }

  /** Start the next queued bundle whose join is still open, if the lock is free. */
  function readNextQueuedBundle(): void {
    while (readingBundle === null && queuedBundles.size > 0) {
      const [chat, job] = queuedBundles.entries().next().value as [string, BundleJob];
      queuedBundles.delete(chat);
      if (!joinHistory.canBegin(chat)) {
        log(
          `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${job.id} dropped from the queue: its join is over ` +
            "or its history was already read",
        );
        continue;
      }
      readBundle(job);
    }
  }

  /**
   * Read one bundle. Synchronous and total: it starts the read and
   * returns. The lock and the entry's "being read" mark are released on
   * EVERY path: a result, a failure, a throw while starting, and a read
   * that never settles (`BUNDLE_READ_DEADLINE_MS`). Whichever comes first
   * wins; anything after it is discarded.
   */
  function readBundle(job: BundleJob): void {
    const { chat, id } = job;
    let stay: number | null = null;
    let begun = false;
    let over = false;
    let deadline: { cancel(): void } | null = null;
    const finish = (apply: () => void): void => {
      if (over) return;
      over = true;
      try {
        deadline?.cancel();
        apply();
      } catch (err) {
        try {
          error(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: could not record the outcome: ${errorText(err)}`);
        } catch {
          /* the log itself is failing */
        }
      } finally {
        if (begun) {
          try {
            // A no-op when the outcome was recorded; frees the entry when it was not.
            joinHistory.fail(chat, stay);
          } catch {
            /* nothing left to do */
          }
        }
        if (readingBundle === job) readingBundle = null;
        try {
          readNextQueuedBundle();
        } catch {
          /* the next arrival will try again */
        }
      }
    };
    try {
      readingBundle = job;
      stay = joinHistory.stay(chat);
      begun = joinHistory.begin(chat);
      if (!begun) {
        finish(() => log(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id} ignored: its join is over`));
        return;
      }
      log(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: downloading`);
      deadline = schedule(() => {
        finish(() => {
          joinHistory.fail(chat, stay);
          log(
            `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: FAILED: the read did not finish within ` +
              `${Math.round(BUNDLE_READ_DEADLINE_MS / 1000)}s and was abandoned`,
          );
        });
      }, BUNDLE_READ_DEADLINE_MS);
      readGroupHistoryBundle(job.bundle, chat, { fetchBundle: deps.fetchMedia, limit: MAX_BUNDLE_MESSAGES }).then(
        (result) =>
          finish(() => {
            if (joinHistory.stay(chat) !== stay) {
              log(
                `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: discarded: it belongs to an earlier stay ` +
                  "in this group (we were removed or added again while it was being read)",
              );
              return;
            }
            for (const l of formatBundleReport(result.report)) log(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: ${l}`);
            if (!result.ok) {
              joinHistory.fail(chat, stay);
              return;
            }
            const late = joinHistory.gaveUp(chat);
            joinHistory.resolve(chat, { rows: result.rows, sharer: job.sharer, sharerAlt: job.sharerAlt }, stay);
            if (late) {
              log(
                `${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: read AFTER the bot-added flow had stopped waiting ` +
                  "and posted without it. It is kept until this join's window closes; " +
                  (lateJoinHistoryHandlers.length > 0
                    ? "handed to the late-history sender"
                    : "nothing is listening, so it is NOT sent to the server by itself"),
              );
              for (const h of lateJoinHistoryHandlers) {
                try {
                  h(chat);
                } catch (err) {
                  error(`${JOIN_HISTORY_PREFIX} ${chat}: the late-history handler threw: ${errorText(err)}`);
                }
              }
            }
          }),
        (err) =>
          finish(() => {
            joinHistory.fail(chat, stay);
            error(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: reading it failed unexpectedly: ${errorText(err)}`);
          }),
      );
    } catch (err) {
      finish(() => {
        error(`${JOIN_HISTORY_PREFIX} ${chat}: bundle ${id}: could not start reading it: ${errorText(err)}`);
      });
    }
  }

  /**
   * The captured rows as the server takes them: an author name, a phone
   * where one is known, the text. Resolved when READ rather than when the
   * bundle arrived, because by then the bot-added flow has read the
   * group's roster, which is what stores most LID-to-phone pairs.
   */
  async function resolveJoinHistory(
    captured: CapturedJoinHistory,
    selfIds: string[],
  ): Promise<{ messages: JoinHistoryMessage[]; counts: string }> {
    const self = new Set(selfIds);
    for (const id of selfLegacy()) self.add(id);
    let own = 0;
    let noAuthor = 0;
    let unusable = 0;
    const resolved: Array<{
      row: BundleRow;
      who: string;
      phone: string | null;
      name: string | null;
      timestamp: string;
    }> = [];
    for (const row of captured.rows) {
      // The stamp is the sender's claim. One that is not a date drops its
      // own row, never the capture (`toISOString` throws past year 275760).
      const timestamp = isoFromSeconds(row.timestampSec > 0 ? row.timestampSec : now() / 1000);
      if (!timestamp) {
        unusable++;
        continue;
      }
      const fromSharer = !row.senderJid && row.fromBundleSender;
      const sender = row.senderJid ?? (fromSharer ? captured.sharer : null);
      if (!sender) {
        noAuthor++;
        continue;
      }
      let phone: string | null = null;
      try {
        const who = await senderPhoneOf({
          participant: sender,
          participantAlt: fromSharer ? captured.sharerAlt : null,
        });
        phone = who.phone;
      } catch {
        phone = null;
      }
      const legacy = legacyJid(sender);
      const phoneJid = phone ? toLegacyUserJid(phone) : null;
      if ((legacy && self.has(legacy)) || (phoneJid && self.has(phoneJid))) {
        own++;
        continue;
      }
      const known = { ...contacts.namesFor(phoneJid), ...contacts.namesFor(legacy) };
      const name =
        row.pushName?.trim() || known.pushname?.trim() || known.name?.trim() || known.verifiedName?.trim() || null;
      resolved.push({ row, who: phone ?? legacy ?? sender, phone, name, timestamp });
    }

    // One name per person: a name seen on any of their messages serves all
    // of them. Somebody with no name anywhere gets a neutral stand-in, so
    // the reader can still tell the speakers apart (the server drops a row
    // with no author, and counts distinct authors).
    const nameOf = new Map<string, string>();
    for (const r of resolved) if (r.name && !nameOf.has(r.who)) nameOf.set(r.who, r.name);
    const named = nameOf.size;
    let standIns = 0;
    for (const r of resolved) {
      if (!nameOf.has(r.who)) nameOf.set(r.who, `Member ${++standIns}`);
    }
    const messages = resolved.map((r) => ({
      author: nameOf.get(r.who) as string,
      authorPhone: r.phone,
      // Capped when the bundle was read; held to it again here, where it leaves the Pi.
      text: r.row.text.slice(0, MAX_BUNDLE_TEXT_CHARS),
      timestamp: r.timestamp,
    }));
    return {
      messages,
      counts:
        `${messages.length} message(s) from ${nameOf.size} author(s): ${named} with a known name, ` +
        `${standIns} given a stand-in name; ${messages.filter((x) => x.authorPhone).length} message(s) with a ` +
        `phone number; ${resolved.filter((r) => r.row.truncated).length} cut to ${MAX_BUNDLE_TEXT_CHARS} characters; ` +
        `left out: ${own} of our own, ${noAuthor} with no author, ${unusable} with an unusable date`,
    };
  }

  async function receiveReaction(evt: ReactionEvent): Promise<void> {
    const mapped = await mapReaction(evt, {
      ownJidFor: (chat) => ownJidFor(currentUser(), chat),
      phoneForLid,
    });
    if (mapped.kind === "own") {
      stats.ownReactionsIgnored++;
      return;
    }
    const { payload, unresolved } = mapped;
    if (unresolved) {
      stats.unresolvedReactionTargets++;
      error(
        `CRITICAL: [baileys][reaction] a ${payload.reaction} reaction from ${payload.senderId || "?"} ` +
          `could not be joined to the message it was on: ${unresolved.reason}` +
          `${unresolved.lid ? ` (chat ${unresolved.lid})` : ""}. It is handed up with no id, so ` +
          "index.ts records reaction-forwarding degraded; the stored id would have been the " +
          `phone form, not ${unresolved.wouldHaveBeen ?? "the LID form"}. Occurrence ` +
          `#${stats.unresolvedReactionTargets}.`,
      );
    }
    stats.reactionsForwarded++;
    log(
      `[baileys][reaction] ${payload.reaction || "(removed)"} from=${payload.senderId || "?"} ` +
        `on=${payload.msgId?._serialized ?? "UNRESOLVED"}`,
    );
    hand(reactionHandlers, payload as unknown, "onReaction");
  }

  if (conn) {
    // The connection's own warnings (reach-out timelock, a 463 bad ack on
    // our message, a 401/403 close: baileys/lifecycle.ts). Optional
    // chaining: a hand-built test connection may not have it.
    conn.onAccountWarning?.((w) => fireWarning(w));
    conn.on("messages.upsert", ({ messages, type, requestId }) => {
      const batch = Array.isArray(messages) ? [...messages] : [];
      // The earliest point an inbound message is visible to us: the watchdog
      // counts silence from here, before anything on the chain can stall.
      // Our own sends (fromMe, including the 'append' echo of each send) are
      // not inbound: they prove nothing about messages reaching us.
      const fromOthers = batch.filter((m) => m?.key?.fromMe !== true);
      if (fromOthers.length > 0) {
        try {
          watchdog?.noteInbound();
        } catch {
          /* never the reason a message is lost */
        }
        for (const m of fromOthers) {
          const chat = m?.key?.remoteJid;
          if (chat && isGroupJid(chat)) lastInboundGroup = chat;
        }
      }
      const upsertType = String(type ?? "?");
      inboundChain = inboundChain
        .then(async () => {
          for (const m of batch) {
            const id = m?.key?.id ?? "?";
            try {
              await withTimeout(receive(m, upsertType, requestId), timeouts.perMessageMs, `[baileys][msg] ${id} processing`);
            } catch (err) {
              const why = errorText(err);
              if (why.startsWith(`[baileys][msg] ${id} processing timed out`)) {
                error(`${why}; moving on to the next message (this one may still finish later)`);
              } else {
                error(`[baileys][msg] could not process ${id}: ${why}`);
              }
            }
          }
        })
        .catch((err) => error(`[baileys][msg] batch failed: ${errorText(err)}`));
    });

    conn.on("messages.reaction", (events) => {
      const batch = Array.isArray(events) ? [...events] : [];
      reactionChain = reactionChain
        .then(async () => {
          for (const evt of batch) {
            try {
              await receiveReaction(evt as ReactionEvent);
            } catch (err) {
              error(`[baileys][reaction] could not process a reaction: ${errorText(err)}`);
            }
          }
        })
        .catch((err) => error(`[baileys][reaction] batch failed: ${errorText(err)}`));
    });

    // Diagnostic only: what WhatsApp hands us as history, in counts. The
    // messages are NOT remembered, replayed or handed up; Baileys builds
    // this event whether or not anyone listens (baileys/history-sync.ts).
    conn.on("messaging-history.set", (set) => {
      for (const l of formatHistorySetLines(set)) log(l);
    });
    conn.on("messaging-history.status", (status) => log(formatHistoryStatusLine(status)));

    conn.on("contacts.upsert", (list) => {
      for (const c of Array.isArray(list) ? list : []) contacts.learnContact(c);
    });
    conn.on("contacts.update", (list) => {
      for (const c of Array.isArray(list) ? list : []) contacts.learnContact(c);
    });
    conn.on("lid-mapping.update", (m) => contacts.learnPair(m?.lid, m?.pn));

    // Group events on one chain, in order: a create and the add that may
    // follow it must be seen in the order WhatsApp sent them.
    let groupChain: Promise<void> = Promise.resolve();
    const onGroupChain = (what: string, work: () => Promise<void>) => {
      groupChain = groupChain
        .then(work)
        .catch((err) => error(`[baileys][groups] ${what} failed: ${errorText(err)}`));
    };
    conn.on("group-participants.update", (update) =>
      onGroupChain("group-participants.update", () => receiveParticipants(update as ParticipantsUpdateLike)),
    );
    conn.on("groups.upsert", (metas) =>
      onGroupChain("groups.upsert", async () => {
        for (const meta of Array.isArray(metas) ? metas : []) await receiveGroupUpsert(meta as GroupMetaLike);
      }),
    );
    conn.on("groups.update", (partials) => {
      for (const p of Array.isArray(partials) ? partials : []) {
        groupCache.applyGroupUpdate(p as Partial<GroupMetaLike> & { id?: string | null });
        postability.applyGroupUpdate(p as { id?: string | null; announce?: boolean | null });
      }
    });

    // Registered here, at construction, so it runs before any handler
    // index.ts adds: every read after this open belongs to the new epoch.
    conn.onOpen(() => {
      // Who may add MatchTime to a group, once per process (never awaited,
      // never throws: baileys/group-add-privacy.ts).
      if (deps.privacyCheck) {
        const sock = safeSocket();
        void deps.privacyCheck.onOpen(sock).catch((err) => error(`[baileys][privacy] check failed: ${errorText(err)}`));
      }
      epoch++;
      lastOpenAt = now();
      try {
        watchdog?.opened();
      } catch (err) {
        error(`[baileys][watchdog] opened failed: ${errorText(err)}`);
      }
      // The §2.15 measurement is "what arrived after THIS open", so the
      // tally starts again here. The process total in `upserts` does not.
      for (const k of Object.keys(stats.sinceOpen)) delete stats.sinceOpen[k];
    });
    conn.onClose(() => {
      try {
        watchdog?.closed();
      } catch (err) {
        error(`[baileys][watchdog] closed failed: ${errorText(err)}`);
      }
      deps.flushState?.();
    });
  }

  /**
   * The one door. Refuses without an open socket, sends, remembers what
   * went out, and returns the result in the shape `send-result.ts` reads.
   */
  async function send(
    chatJid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions,
    pin = false,
  ): Promise<BaileysSendResult | undefined> {
    const sock = getSocket();
    if (!sock) throw new NotConnectedError();
    let sent: Awaited<ReturnType<typeof sock.sendMessage>>;
    const seq = ++sendSeq;
    sendsInFlight.set(seq, now());
    try {
      sent = await sock.sendMessage(chatJid, content, options);
    } catch (err) {
      // A refusal that names a rate limit or a restriction is an account
      // warning (slice L5a). The error still goes to the caller unchanged.
      fireWarning(warningFromSendError(err));
      throw err;
    } finally {
      sendsInFlight.delete(seq);
    }
    // Undefined stays undefined, so the scheduler's CRITICAL
    // missing-result line still fires exactly as it did.
    if (!sent) return undefined;
    store.remember(sent, { pin });
    const key = completeOwnKey(sent.key, ownJidFor(sock.user, chatJid));
    const id = serializeKey(key);
    return id ? { id: { _serialized: id }, key, message: sent } : { key, message: sent };
  }

  async function healthProbe(): Promise<string> {
    const sock = getSocket();
    if (!sock) throw new NotConnectedError("no open socket to probe");
    const group = lastInboundGroup ?? groupCache.listing()?.[0]?.id ?? null;
    let server: Promise<string>;
    if (group && sock.groupMetadata) {
      server = sock.groupMetadata(group).then(
        () => `groupMetadata ${group}`,
        (err) => {
          const status = (err as { output?: { statusCode?: unknown } })?.output?.statusCode;
          if (typeof status === "number" && PROBE_ANSWERED_STATUSES.has(status)) {
            return `groupMetadata ${group} answered ${status}`;
          }
          throw err;
        },
      );
    } else if (sock.query) {
      server = sock
        // Exactly Baileys' own keepalive (socket.js): S_WHATSAPP_NET is "@s.whatsapp.net".
        .query({ tag: "iq", attrs: { to: S_WHATSAPP_NET, type: "get", xmlns: "w:p" }, content: [{ tag: "ping", attrs: {} }] })
        .then(() => "ping");
    } else {
      server = Promise.reject(new Error("the socket offers no probe"));
    }
    const lock = sock.messageMutex
      ? sock.messageMutex.mutex(async () => undefined).then(() => ", message lock free")
      : Promise.resolve("");
    const [a, b] = await Promise.all([server, lock]);
    return a + b;
  }

  return {
    name: "baileys",

    healthProbe,

    pendingSendStarts() {
      return [...sendsInFlight.values()];
    },

    healthLine() {
      return watchdog ? watchdog.summary() : null;
    },

    // ── Lifecycle ────────────────────────────────────────────────────
    async start() {
      await requireConnection("start").start();
    },

    async close() {
      deps.flushState?.();
      // end(), never logout(). logout() unlinks the device.
      if (conn) {
        await conn.close();
        return;
      }
      const sock = safeSocket();
      try {
        sock?.end(undefined);
      } catch {
        /* already closed */
      }
    },

    onOpen(handler) {
      requireConnection("onOpen").onOpen(handler);
    },

    onClose(handler) {
      requireConnection("onClose").onClose(handler);
    },

    onAccountWarning(handler) {
      warningHandlers.push(handler);
    },

    // ── Identity ─────────────────────────────────────────────────────
    selfId() {
      return me().pn ?? undefined;
    },

    selfIdentities() {
      const self = me();
      return [self.pn ?? undefined, self.lid ?? undefined];
    },

    async selfIds() {
      if (cachedSelfIds) return cachedSelfIds;
      const self = me();
      const ids = [self.pn, self.lid].filter((s): s is string => !!s);
      if (self.pn && self.lid) cachedSelfIds = ids;
      return ids;
    },

    // ── Inbound ──────────────────────────────────────────────────────
    onMessage(handler) {
      requireConnection("onMessage");
      messageHandlers.push(handler);
    },

    onReaction(handler) {
      requireConnection("onReaction");
      reactionHandlers.push(handler);
    },

    onPollVote(handler) {
      requireConnection("onPollVote");
      pollHandlers.push(handler);
    },

    onUndecryptable(handler) {
      undecryptableHandlers.push(handler);
    },

    onMessageChange(handler) {
      requireConnection("onMessageChange");
      changeHandlers.push(handler);
    },

    isGroupAdmin(groupId, jids) {
      return senderIsGroupAdmin(groupId, jids);
    },

    async phoneForLid(lidJid) {
      try {
        return await phoneForLid(lidJid);
      } catch {
        return null;
      }
    },

    onGroupJoin(handler) {
      requireConnection("onGroupJoin");
      joinHandlers.push(handler);
    },

    onGroupLeave(handler) {
      requireConnection("onGroupLeave");
      leaveHandlers.push(handler);
    },

    // ── Outbound ─────────────────────────────────────────────────────
    sendText(chatId, text) {
      return send(wireChatJid(chatId), textContent(text));
    },

    sendTextWithMentions(chatId, text, mentionPhones) {
      return send(wireChatJid(chatId), mentionContent(text, mentionPhones));
    },

    async sendDirectText(phone, text) {
      const jid = toUserJid(String(phone ?? ""));
      if (!phoneFromJid(jid)) {
        throw new Error(
          `[baileys driver] sendDirectText: ${JSON.stringify(phone)} is not a phone number, ` +
            "so there is nobody to DM",
        );
      }
      return send(jid, textContent(text));
    },

    async sendPoll(chatId, question, options, allowMultipleAnswers) {
      // Pinned: votes are decrypted against this message for a day and a
      // half after kickoff (§2.12). And archived on disk, so a restart in
      // that window does not cost the votes still to come.
      const chat = wireChatJid(chatId);
      const result = await send(chat, pollContent(question, options, allowMultipleAnswers), undefined, true);
      const sent = result?.message?.message;
      const id = result?.key?.id;
      if (sent && id) {
        try {
          pollArchive.remember(id, chat, encodePollMessage(sent));
        } catch (err) {
          error(`[baileys][poll] could not archive poll ${id}: ${errorText(err)}`);
        }
      }
      return result;
    },

    // A list poster or team sheet in the admin group (2026-10-14). The same
    // one door as every send: no socket is a throw, the result is read for
    // the ack exactly as a text's is.
    sendImage(chatId, png, caption) {
      return send(wireChatJid(chatId), imageContent(png, caption));
    },

    async sendReaction(waMessageId, emoji): Promise<ReactionOutcome> {
      // Never throws: the attendance write already happened, and a
      // reaction is only its confirmation.
      const key = parseKey(waMessageId);
      if (!key) {
        return {
          ok: false,
          reason: "unparseable-id",
          detail: `not a whatsapp-web.js message id: ${String(waMessageId).slice(0, 120)}`,
        };
      }
      try {
        await send(key.remoteJid, reactionContent(key, emoji));
      } catch (err) {
        if (err instanceof NotConnectedError) return { ok: false, reason: "not-connected" };
        return { ok: false, reason: "send-threw", detail: errorText(err) };
      }
      return { ok: true };
    },

    async replyTo(msg, text) {
      // A quote needs the whole WAMessage, not just the id. What onMessage
      // hands up is a view with the raw message behind it; a bare
      // WAMessage is accepted as itself.
      const raw = rawOf(msg);
      const chat = raw?.key?.remoteJid;
      if (!raw || !chat) {
        throw new Error(
          "[baileys driver] replyTo: the message has no key.remoteJid, so there is no chat to " +
            "reply in",
        );
      }
      await send(chat, textContent(text), { quoted: raw });
    },

    async sendTextViaChat() {
      // See the header: a second attempt down the same path can only fail
      // again or post the reply twice.
      throw new BaileysDriverUnsupportedError(
        "sendTextViaChat",
        "no-baileys-equivalent",
        "Baileys has one send path, and sendText has just failed on it. Retrying the same " +
          "path could only fail again or, if the first send got out, post the reply twice, so " +
          "this refuses instead.",
      );
    },

    async leaveGroup(groupId) {
      // MAY THROW: the platform poller reports the throw as a failed job.
      const jid = typeof groupId === "string" ? groupId.trim() : "";
      if (!jid.endsWith("@g.us")) {
        throw new Error(`[baileys driver] leaveGroup: ${JSON.stringify(groupId)} is not a group JID`);
      }
      const sock = getSocket();
      if (!sock) throw new NotConnectedError(`the group ${jid} was not left`);
      if (!sock.groupLeave) throw new Error("[baileys driver] leaveGroup: this socket has no groupLeave");
      await sock.groupLeave(jid);
      // Stop serving what we no longer see: the roster, and the listing
      // that still names the group (re-read on the next listGroups).
      groupCache.forget(jid);
      postability.forget(jid);
      log(`[baileys][groups] left ${jid}`);
    },

    async groupInviteCode(groupId) {
      // MAY THROW: the platform poller reports the throw as a failed job.
      // Reads the code; never `groupRevokeInvite`, which would break every
      // link the organisers already shared (pool L8).
      const jid = typeof groupId === "string" ? groupId.trim() : "";
      if (!jid.endsWith("@g.us")) {
        throw new Error(`[baileys driver] groupInviteCode: ${JSON.stringify(groupId)} is not a group JID`);
      }
      const sock = getSocket();
      if (!sock) throw new NotConnectedError(`no invite code was read for ${jid}`);
      if (!sock.groupInviteCode) throw new Error("[baileys driver] groupInviteCode: this socket has no groupInviteCode");
      const code = await sock.groupInviteCode(jid);
      if (typeof code !== "string" || !code) throw new Error(`[baileys driver] groupInviteCode: WhatsApp returned no invite code for ${jid}`);
      return code;
    },

    // ── Groups and roster ────────────────────────────────────────────
    async listGroups() {
      // MAY THROW, and must: the throw records group-enumeration degraded.
      const sock = getSocket();
      if (!sock) throw new NotConnectedError("no group list was read");
      const cached = groupCache.listing();
      if (cached) {
        stats.listingsFromCache++;
        const age = Math.round((groupCache.listingAgeMs() ?? 0) / 1000);
        log(`[baileys][groups] group list served from cache (read ${age}s ago; re-read after 15 min)`);
        return cached;
      }
      if (!sock.groupFetchAllParticipating) {
        throw new Error("[baileys driver] listGroups: this socket has no groupFetchAllParticipating");
      }
      const all = Object.values((await sock.groupFetchAllParticipating()) ?? {});
      groupCache.putListing(all);
      const self = selfLegacy();
      for (const g of all) postability.applyMetadata(g, self);
      stats.listings++;
      // Whatever pairs the listing does carry are genuine. It is never
      // used as a roster: Baileys marks its LID/PN parsing as a TODO.
      for (const g of all) await seedFrom(g.participants ?? [], `listing of ${g.id}`);
      return groupCache.listing() ?? all.map((g) => ({ id: g.id, name: g.subject ?? "" }));
    },

    async groupParticipants(groupId) {
      // MAY THROW, and must: the throw records participant-sync degraded.
      // Phone form wherever a phone is known, so index.ts's sweep posts
      // phones; a LID nobody can resolve stays a LID, never its digits.
      const meta = await readRoster(groupId, "groupParticipants");
      const out: string[] = [];
      for (const p of meta.participants ?? []) {
        const id = handedUpId(p, await resolveParticipantPhone(p, phoneForLid));
        if (id) out.push(id);
      }
      return out;
    },

    async groupSnapshot(groupId, selfIds) {
      // Total: whatever fails goes into notes, as the contract says.
      try {
        const meta = await readRoster(groupId, "groupSnapshot");
        const reading = postability.get(groupId);
        const snap = await snapshotFromMetadata(meta, selfIds.length ? selfIds : [...selfLegacy()], {
          phoneForLid,
          pushnameFor: (ids) => {
            for (const id of ids) {
              const n = contacts.namesFor(id);
              if (n.pushname || n.name) return n.pushname ?? n.name;
            }
            return undefined;
          },
        });
        return reading ? { ...snap, postability: reading } : snap;
      } catch (err) {
        return {
          subject: groupCache.subject(groupId),
          participants: [],
          source: "none",
          notes: [`groupMetadata failed: ${errorText(err)}`],
        };
      }
    },

    async refreshGroupRoster(groupId) {
      // Total: false for "did not read", never a throw. ONE groupMetadata,
      // the same request readRoster makes every fifteen minutes; the
      // cache is dropped first so the read is real. Never a directory
      // lookup (§2.2).
      if (!rosterRefresh.tryAcquire(groupId)) {
        log(`[baileys][groups] ${groupId} roster re-read for a mention refused: one per 10 min`);
        return false;
      }
      try {
        groupCache.forget(groupId);
        await readRoster(groupId, "refreshGroupRoster");
        return true;
      } catch (err) {
        error(`[baileys][groups] ${groupId} roster re-read for a mention failed: ${errorText(err)}`);
        return false;
      }
    },

    // ── Can MatchTime post here (2026-10-14, group-postability.ts) ────
    groupPostability(groupId) {
      return postability.get(groupId);
    },

    onGroupPostability(handler) {
      postability.onChange(handler);
    },

    getContact(jid) {
      return contactRecord(jid);
    },

    async contactOf(msg) {
      const facts = (msg as Partial<BaileysInboundView> | null | undefined)?.baileys;
      if (facts) {
        return contactRecord(facts.senderJid, {
          phone: facts.senderPhone,
          pushname: facts.pushName,
          lid: facts.senderLid,
          altPhone: facts.altPhone,
        });
      }
      // A bare WAMessage (the history path, one day): resolve it the same way.
      const raw = rawOf(msg);
      if (!raw) return contactRecord(null);
      const key = raw.key ?? {};
      const sender = key.participant || key.remoteJid;
      let phone: string | null = null;
      try {
        phone = (await senderPhoneOf(key)).phone;
      } catch {
        phone = null;
      }
      return contactRecord(sender, { phone, pushname: raw.pushName ?? null });
    },

    // ── History and recovery ─────────────────────────────────────────
    /**
     * The restart catch-up, served from what the socket actually
     * delivered (`baileys/replay.ts`).
     *
     * ── This is the version that works IF the replay happens ────────
     * whatsapp-web.js answered this out of the browser's own message
     * store. Baileys keeps no store, but it is a real linked device, so
     * the theory is that WhatsApp buffers an offline gap and delivers it
     * on reconnect, which would mean the catch-up can simply read what
     * has already arrived. Nobody has measured that (§2.15), and this
     * member does not pretend otherwise: it hands back what came in,
     * says how much that was, and says in the same line what to conclude
     * if the answer is nothing.
     *
     * It does NOT throw when it has nothing. Throwing would record
     * `message-recovery` degraded on every quiet restart, which on a club
     * that plays once a week is most of them, and a CRITICAL line that
     * cries wolf every deploy is how a log stops being read. The honest
     * signal is the number, and the numbers travel: `historyServed`,
     * `historyEmpty` and `sinceOpen` are all on `stats()`.
     *
     * If the shadow run shows the replay does not happen, the rebuild is
     * `sock.fetchMessageHistory(count, oldestMsgKey, oldestMsgTimestamp)`,
     * which in rc14 returns a request id and delivers asynchronously on
     * `messaging-history.set` with `syncType = ON_DEMAND` and
     * `peerDataRequestSessionId` set to that id. See Phase 5 in the plan.
     */
    async fetchRecentGroupMessages(groupId, limit) {
      // Wait out the rest of the window after an open before answering,
      // so this does not race the very delivery it exists to collect.
      const elapsed = now() - lastOpenAt;
      const remaining = Math.max(0, settleMs - elapsed);
      if (remaining > 0) {
        log(
          `[baileys][history] ${groupId}: the line opened ${Math.round(elapsed / 1000)}s ago, ` +
            `waiting ${Math.round(remaining / 1000)}s for anything WhatsApp replays before ` +
            "answering the catch-up",
        );
        await wait(remaining);
      }

      const held = replay.count(groupId);
      const out = replay.recent(groupId, limit);
      stats.historyRequests++;
      stats.historyServed += out.length;
      if (out.length === 0) stats.historyEmpty++;
      log(
        `[baileys][history] ${groupId}: served ${out.length} of the last ${limit} from the ` +
          `live buffer (holding ${held}) | since this open: ${describeUpserts(stats.sinceOpen)} | ` +
          `${HISTORY_OPEN_QUESTION}`,
      );
      return out;
    },

    /**
     * The history shared when we were added, once it is ready
     * (`baileys/join-history.ts` for the waiting rules). Never throws.
     */
    async joinHistory(groupId, selfIds) {
      try {
        const outcome = await joinHistory.wait(groupId, { schedule });
        // Looked at, not taken: nothing is forgotten until the hand-over
        // below has succeeded, and giving up empty-handed must not close
        // the door on a bundle that lands later in the window.
        const captured = outcome === "captured" ? joinHistory.peek(groupId) : null;
        if (!captured) {
          log(
            `${JOIN_HISTORY_PREFIX} ${groupId}: nothing to hand to the bot-added flow (${outcome}): ` +
              (outcome === "none"
                ? "no shared-history notice or bundle was seen for this group"
                : outcome === "timeout"
                  ? "shared history was announced but was not ready in time"
                  : "the bundle could not be read; see the line above"),
          );
          return { outcome: outcome === "captured" ? "failed" : outcome, messages: [] };
        }
        const { messages, counts } = await resolveJoinHistory(captured, Array.isArray(selfIds) ? selfIds : []);
        joinHistory.take(groupId);
        log(`${JOIN_HISTORY_PREFIX} ${groupId}: handed to the bot-added flow: ${counts}`);
        return { outcome: "captured", messages };
      } catch (err) {
        error(`${JOIN_HISTORY_PREFIX} ${groupId}: could not hand over the shared history: ${errorText(err)}`);
        return { outcome: "failed", messages: [] };
      }
    },

    ignoreJoinHistoryWhen(isServedGroup) {
      servesGroup = isServedGroup;
    },

    onLateJoinHistory(handler) {
      lateJoinHistoryHandlers.push(handler);
    },

    async listDmChats() {
      throw new BaileysDriverUnsupportedError(
        "listDmChats",
        "no-baileys-equivalent",
        "Baileys keeps no chat store, so there are no DM chats to list (plan §1.4 item 43). " +
          "Unset BOT_RECOVER_DM_REPLIES; recover DM replies with a script against the database.",
      );
    },

    // ── Not on WaDriver ──────────────────────────────────────────────
    async getMessage(key) {
      // Memory first; a poll sent before a restart comes back from disk.
      return store.get(key) ?? (key?.id ? decodePollMessage(pollArchive.get(key.id)) ?? undefined : undefined);
    },

    async cachedGroupMetadata(jid) {
      return groupCache.forSend(jid, epoch) as GroupMetadata | undefined;
    },

    stats() {
      return { ...stats, upserts: { ...stats.upserts }, sinceOpen: { ...stats.sinceOpen } };
    },
  };
}

// ── The real thing ────────────────────────────────────────────────────

const BOT_DIR = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The Baileys process lock. Its OWN path, not `index.ts`'s
 * `/tmp/matchtime-bot.pid`, and the same one Phase 1's observer takes: two
 * sockets on one auth folder evict each other in a 440 loop, so the
 * observer and a Baileys-driven bot must never run at once.
 */
const DEFAULT_BAILEYS_LOCK_PATH = "/tmp/matchtime-baileys.pid";

/** Pairing requests and the logged-out latch, kept beside the keys. */
const LEDGER_FILE = "matchtime-session-ledger.json";

/**
 * Harvested names and LID-to-phone pairs (`baileys/contacts.ts`), so a
 * restart no longer forgets who everyone is. Beside the keys for the same
 * reasons as the ledger: `0700`, never deleted, moved aside as a unit on a
 * re-pair. Written `0600`, at most once a minute, and on every close.
 */
const CONTACTS_FILE = "matchtime-contacts.json";
const CONTACTS_SAVE_DELAY_MS = 60_000;

/** Polls we sent, so votes after a restart can still be decrypted. */
const POLLS_FILE = "matchtime-polls.json";
/** Member messages' technical keys, 7 days (T606). Beside the session, 0600. */
const MESSAGE_SECRETS_FILE = "matchtime-message-secrets.json";

/**
 * When the inbound watchdog last exited the process and how many times in a
 * row (`baileys/watchdog.ts`), for the escalating backoff: a bot that keeps
 * coming back sick waits 10 minutes, 30 minutes, 2 hours, then only logs. In the checkout root, beside `bot.log`; untracked, never deleted.
 * `MT_WATCHDOG_STATE_PATH` overrides it, `MT_WATCHDOG=0` turns the watchdog off.
 */
const WATCHDOG_STATE_FILE = ".watchdog-last-exit.json";

/**
 * The watchdog's exit store: `{ "atMs": <epoch ms>, "count": <exits in a
 * row> }`, or null. A file with no count (the first version) reads as one exit.
 */
export function watchdogExitStore(path: string): {
  load(): WatchdogExitRecord | null;
  save(rec: WatchdogExitRecord): void;
} {
  const io = jsonFileIO(path);
  return {
    load() {
      const v = io.load() as { atMs?: unknown; count?: unknown } | null;
      if (!v || typeof v.atMs !== "number" || !Number.isFinite(v.atMs)) return null;
      const count = v.count === undefined ? 1 : v.count;
      if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
      return { atMs: v.atMs, count };
    },
    save(rec) {
      io.save({ atMs: rec.atMs, count: rec.count, atIso: new Date(rec.atMs).toISOString() });
    },
  };
}

/**
 * Build the real Baileys driver. Reachable only through `driver-select.ts`
 * with `WA_SHADOW=1` or `WA_BAILEYS_LIVE=1`. Building it opens nothing;
 * the first socket is built, and connects, only in `start()`.
 *
 * No test calls this: `makeWASocket` connects the moment it is called.
 * `baileys.source.test.ts` pins its options instead.
 */
export function createBaileysDriver(env: NodeJS.ProcessEnv = process.env): BaileysDriver {
  const config = resolveBaileysConfig(env, BOT_DIR);
  const logger = makeBaileysLogger(config.logLevel);
  // libsignal prints whole session records (root and base keys) straight to
  // the console, around Baileys' logger. Once, for the process.
  installLibsignalConsoleFilter();
  console.log(
    `Baileys driver: session ${config.authDir} | log level ${config.logLevel} | ` +
      `login ${config.pairPhone ? `pairing code for ${config.pairPhone}` : "QR"}`,
  );

  async function prepare() {
    const lock = acquireInstanceLock({ path: env.MT_BAILEYS_LOCK_PATH ?? DEFAULT_BAILEYS_LOCK_PATH });
    if (!lock.acquired) {
      throw new Error(
        `CRITICAL: another Baileys process already holds this session (pid ${lock.holderPid}). ` +
          "Two sockets on one auth folder evict each other in a 440 loop. Stop the Phase 1 " +
          "observer (npm run start:baileys) or the other bot first.",
      );
    }
    // 0700: this directory is the whole session. Never deleted by us.
    await mkdir(config.authDir, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await loadMultiFileAuthState(config.authDir);
    // An LRU in front of the multi-file store: without it every Signal
    // operation is a directory read on an SD card.
    const keys = makeCacheableSignalKeyStore(state.keys, logger);
    return { state, saveCreds, keys };
  }
  let prepared: ReturnType<typeof prepare> | null = null;

  // Declared before the connection so the socket factory can reach
  // getMessage and cachedGroupMetadata; assigned straight after.
  let driver: BaileysDriver | null = null;

  // A missing file (first run, or before the folder exists) reads as empty.
  const contactsIO = jsonFileIO(join(config.authDir, CONTACTS_FILE));
  let contactsWriter: DebouncedWriter | null = null;
  const contacts = createContactDirectory(undefined, { onChange: () => contactsWriter?.markDirty() });
  contacts.importState(contactsIO.load());
  contactsWriter = createDebouncedWriter(() => contactsIO.save(contacts.exportState()), {
    delayMs: CONTACTS_SAVE_DELAY_MS,
  });
  const pollArchive = createPollArchive({ io: jsonFileIO(join(config.authDir, POLLS_FILE)) });
  const messageSecrets = createMessageSecretStore({ io: jsonFileIO(join(config.authDir, MESSAGE_SECRETS_FILE)) });
  // Hourly, unref'd: expired keys leave the file on a quiet week too.
  startMessageSecretPurgeTimer(messageSecrets);

  // Once per process, not per socket: see baileys/retry-cache.ts.
  const msgRetryCounterCache = createRetryCounterCache();

  // The WhatsApp Web version we announce (baileys/wa-version.ts). Looked
  // up before the first socket, kept across reconnects, and looked up
  // again after a 405 close (WhatsApp refusing the announced version).
  let waVersion: Promise<WaVersion> | null = null;

  const connection = createBaileysConnection<BaileysSocketLike>({
    makeSocket: async () => {
      prepared ??= prepare();
      const { state, saveCreds, keys } = await prepared;
      waVersion ??= resolveWaVersion({
        env: env.WA_WEB_VERSION,
        fetchLatest: (opts) => fetchLatestWaWebVersion(opts),
        defaultVersion: DEFAULT_CONNECTION_CONFIG.version,
      }).then((r) => r.version);
      const version = await waVersion;
      const sock = makeWASocket({
        version,
        auth: { creds: state.creds, keys },
        logger,
        // Default TRUE: the phone would stop getting push notifications.
        markOnlineOnConnect: false,
        // Default TRUE: a full history pull onto a Pi. Phase 5 decides
        // whether we need any of it.
        syncFullHistory: false,
        getMessage: (key) => driver?.getMessage(key) ?? Promise.resolve(undefined),
        // Retry counts survive a reconnect (Baileys otherwise builds a
        // fresh cache inside every socket).
        msgRetryCounterCache,
        // Ours, because Baileys ships none: without it every group send
        // costs a groupMetadata round trip. Answers only for a roster read
        // in the current connection (see the header).
        cachedGroupMetadata: (jid) => driver?.cachedGroupMetadata(jid) ?? Promise.resolve(undefined),
      });
      sock.ev.on("creds.update", () => void saveCreds());
      // rc14 never acks <status> stanzas; WhatsApp then closes the stream
      // 50 minutes after open (4 to 6 Dec 2026). Ack only, see status-ack.ts.
      installStatusAck(sock);
      return sock as unknown as BaileysSocketLike;
    },
    pairPhone: config.pairPhone,
    ledger: createSessionLedger(fileLedgerIO(join(config.authDir, LEDGER_FILE))),
    printQr: (qr) => qrcode.generate(qr, { small: true }),
    closeTally: createCloseTally(),
  });
  connection.on("connection.update", (update) => {
    if (update.connection !== "close") return;
    const err = update.lastDisconnect?.error as { output?: { statusCode?: unknown } } | undefined;
    const code = err?.output?.statusCode;
    const status = typeof code === "number" ? code : undefined;
    if (shouldReresolveOnClose(status)) waVersion = null;
  });

  // The inbound watchdog (incident 8 Dec 2026): reaches the driver lazily,
  // because the driver is built with it.
  const watchdog =
    env.MT_WATCHDOG === "0"
      ? null
      : createInboundWatchdog({
          probe: () => (driver ? driver.healthProbe() : Promise.reject(new Error("no driver yet"))),
          pendingSendStarts: () => driver?.pendingSendStarts() ?? [],
          exitStore: watchdogExitStore(env.MT_WATCHDOG_STATE_PATH ?? join(BOT_DIR, "..", WATCHDOG_STATE_FILE)),
          // index.ts's graceful shutdown (graceful-shutdown.ts), capped at 20s.
          shutdown: () => runWatchdogShutdown(),
        });
  if (!watchdog) console.warn("[watchdog] MT_WATCHDOG=0: the inbound watchdog is OFF");

  driver = makeBaileysDriver({
    connection,
    watchdog,
    contacts,
    pollArchive,
    messageSecrets,
    flushState: () => {
      contactsWriter?.flush();
      messageSecrets.flush();
    },
    pictures: createLivePictureReader(),
    // Group invites from verified organisers (2026-10-15). Refused in
    // shadow mode by group-invite-api.ts, so a shadow bot never joins.
    groupInviteCheck: (body) => postGroupInviteCheck(body),
    privacyCheck: createGroupAddPrivacyCheck({
      enabled: groupAddPrivacyEnabled(env),
      // A shadow process changes nothing on WhatsApp: it reads and logs.
      readOnly: shadowMode().enabled,
      log: (l) => console.log(l),
      error: (l) => console.error(l),
    }),
  });
  return driver;
}
