import { config } from "./config.js";
import type { HeartbeatPayload } from "./heartbeat.js";
import type { BotRemovedResponse } from "./bot-added.js";
import { refuseServerWriteInShadow } from "./shadow.js";
import { notePolledClubSetVersion, parseClubSetVersion } from "./org-refresh.js";

const headers = {
  "Content-Type": "application/json",
  "x-api-key": config.apiKey,
};

/**
 * THE ONLY PLACE THIS MODULE TOUCHES THE NETWORK.
 *
 * Every call below goes through here so that shadow mode (`shadow.ts`,
 * Phase 5 of the Baileys migration) can refuse a WRITE in one place
 * instead of in fourteen. Switching off the scheduler and the flush is not
 * enough on its own: a reaction, a poll vote, a DM reply and above all a
 * self-add are forwarded straight from their inbound handlers, and a
 * shadow number added to a throwaway group would otherwise create a real
 * onboarding session in the production database.
 *
 * A refused write returns a 200 carrying `{"shadowMode":true}`, so every
 * caller takes its ordinary "the server had nothing to say" path: no
 * CRITICAL line, no retry, no `introText` to post. Reads (GET) are left
 * alone, because knowing which orgs exist changes nothing.
 *
 * `shadow.source.test.ts` fails if a second `fetch(` appears in this file.
 */
async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD" && refuseServerWriteInShadow(url, init?.body)) {
    return new Response('{"shadowMode":true}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return fetch(url, init);
}

export async function postAttendance(
  phoneNumber: string,
  action: "IN" | "OUT",
  groupId: string,
  displayName?: string,
) {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/attendance`, {
    method: "POST",
    headers,
    body: JSON.stringify({ phoneNumber, action, groupId, displayName }),
  });
  return res.json();
}

export async function postScore(params: {
  fromPhone: string;
  redScore: number;
  yellowScore: number;
  groupId: string;
}) {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/score`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  return res.json();
}

export interface EnabledOrgsResponse {
  orgs?: Array<{ id?: string; name?: string | null; slug?: string; whatsappGroupId?: string | null }>;
  /** Groups mid-setup with no bot-enabled org yet (active session, not stale). */
  onboardingGroups?: string[];
  /** Self-join slice 6: the reconnect sweep instruction, or null. Parsed
   *  defensively by org-refresh.ts. */
  selfJoinSweep?: unknown;
}

export async function getEnabledOrgs(): Promise<EnabledOrgsResponse> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/orgs`, { headers });
  if (!res.ok) throw new Error(`GET /api/whatsapp/orgs → ${res.status}`);
  return (await res.json()) as EnabledOrgsResponse;
}

// ─────────────────── Scheduler endpoints (new) ───────────────────────

export type DueInstruction =
  | { kind: "group-message"; key: string; text: string; matchId?: string }
  | {
      kind: "group-poll";
      key: string;
      question: string;
      options: string[];
      multi?: boolean;
      matchId?: string;
    }
  | {
      kind: "dm";
      key: string;
      phone: string;
      text: string;
      matchId?: string;
      targetUser?: string;
    }
  | {
      kind: "bench-prompt";
      key: string;
      phone: string;
      text: string;
      matchId: string;
      userId: string;
    }
  | {
      // Retroactively swap the bot's reaction on an existing message.
      // The bot looks up the message via getMessageById and calls
      // msg.react(emoji), which replaces any prior reaction the bot
      // account placed. Used when slots shift after a drop, or when
      // historical reactions need fixing after a rule change.
      kind: "update-reaction";
      key: string;
      waMessageId: string;
      emoji: string;
    }
  | {
      // Slice 2a: a post in a club's linked ADMIN group, which is not the
      // group being polled, so it carries its own group id. Sent only to a
      // group in this Pi's admin-group set (handlers.ts). The server emits
      // it only to a Pi that sends PI_CAPS_HEADER with "admin-group".
      kind: "admin-group-message";
      key: string;
      groupId: string;
      text: string;
      matchId?: string;
      /** A list poster or team sheet (2026-10-14): fetch this signed PNG
       *  from our own server and post it with `text` as its caption. */
      imageUrl?: string;
      /** Phones (no +) to tag as real WhatsApp mentions (2026-11-03); the
       *  text carries each as "@<phone>". Absent: a plain post. */
      mentions?: string[];
    };

/**
 * Sent on every due-posts poll: "this build polls /platform-jobs itself".
 * Without it (a Pi built before self-join slice 3) the server bridges
 * sign-up codes through due-posts instead. The server reads the same
 * literal (`PLATFORM_JOBS_CAPABLE_HEADER` in src/lib/platform-jobs.ts); an
 * older server ignores it.
 */
export const PLATFORM_JOBS_CAPABLE_HEADER = "x-mt-platform-jobs";

/**
 * Slice 2a: what this build can do, on every due-posts poll. "admin-group":
 * it knows the admin groups (/orgs `adminGroups`) and posts
 * `admin-group-message` instructions there. Without it (an older or
 * rolled-back Pi) the server sends admin notices to the owner by DM
 * instead. The server reads the same literals (src/lib/admin-channel-rules.ts);
 * an older server ignores the header.
 */
export const PI_CAPS_HEADER = "x-mt-pi-caps";
/** "quoted-id" (cross-club ask, S0): this Pi forwards a reply's quoted
 *  message id; the server posts a partner club's ask only when it sees it. */
export const PI_CAPS = "admin-group,quoted-id";

/** This group's messages not yet analysed, on every poll (Sutton FC,
 *  2026-11-29). The server's twin is src/lib/analysis-hold.ts. */
export const ANALYSIS_PENDING_HEADER = "x-mt-analysis-pending";

export async function getDuePosts(groupId: string, analysisPending?: number): Promise<{
  instructions: DueInstruction[];
  waGroupId: string;
  orgId: string;
  /** The server held this group's posts because messages are waiting:
   *  flush the group, wait for the analysis, poll again. */
  analysisFirst?: boolean;
} | null> {
  const res = await apiFetch(
    `${config.apiUrl}/api/whatsapp/due-posts?groupId=${encodeURIComponent(groupId)}`,
    {
      headers: {
        ...headers,
        [PLATFORM_JOBS_CAPABLE_HEADER]: "1",
        [PI_CAPS_HEADER]: PI_CAPS,
        ...(analysisPending !== undefined ? { [ANALYSIS_PENDING_HEADER]: String(analysisPending) } : {}),
      },
    },
  );
  if (!res.ok) {
    const body = await res.text();
    console.error("due-posts request failed:", res.status, body);
    return null;
  }
  return res.json();
}

export async function ackInstruction(ack: {
  key: string;
  kind: string;
  matchId?: string;
  targetUser?: string;
  waMessageId?: string;
  benchUserId?: string;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/ack`, {
    method: "POST",
    headers,
    body: JSON.stringify(ack),
  });
  if (!res.ok) {
    console.error("ack failed:", res.status, await res.text());
  }
}

/**
 * Give a claimed instruction back to the server without sending it.
 *
 * Since 2026-07-19 the server CLAIMS an instruction (writes its dedupe
 * row) at the moment it hands it to us, so duplicate bot processes can't
 * each send the same message. That makes delivery at-most-once: anything
 * we're handed but don't send is otherwise lost forever. The DM rate
 * limiter deliberately holds DMs back expecting them to be re-emitted, so
 * it must release the claim. The server only deletes rows that carry no
 * waMessageId, i.e. that were never actually sent.
 */
export async function releaseInstruction(key: string): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/ack`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key, release: true }),
  });
  if (!res.ok) {
    console.error("release failed:", res.status, await res.text());
  }
}

// ─────────────── Platform channel (self-join slice 3) ────────────────

/** A job that belongs to no club, already CLAIMED by the server for us. */
export type PlatformJob =
  | { id: string; kind: "dm"; phone: string; text: string; purpose?: string }
  | { id: string; kind: "leave-group"; groupId: string }
  /** Pool L8: read the club group's current invite code (MatchTime is an
   *  admin there) and report it back. Never a revoke. */
  | { id: string; kind: "invite-code"; groupId: string };

export type PlatformJobReport =
  | { id: string; outcome: "sent"; waMessageId?: string; inviteCode?: string }
  | { id: string; outcome: "failed"; error: string }
  | { id: string; outcome: "release" };

/**
 * The platform jobs due now, or null.
 *
 * TOTAL, like the heartbeat: a server that predates slice 3 answers 404,
 * which is logged ONCE per process and is otherwise a no-op (that server
 * still sends sign-up codes through due-posts). Any other failure is
 * logged and means "nothing this tick"; the jobs stay queued server side.
 */
let platformJobs404Logged = false;

export async function getPlatformJobs(): Promise<PlatformJob[] | null> {
  try {
    const res = await apiFetch(`${config.apiUrl}/api/whatsapp/platform-jobs`, { headers });
    if (res.status === 404) {
      if (!platformJobs404Logged) {
        platformJobs404Logged = true;
        console.warn(
          "[platform] the server has no /api/whatsapp/platform-jobs yet (404): it predates " +
            "self-join slice 3 and still sends sign-up codes through due-posts. Not logged again.",
        );
      }
      return null;
    }
    if (!res.ok) {
      console.error("[platform] platform-jobs request failed:", res.status, await res.text().catch(() => ""));
      return null;
    }
    platformJobs404Logged = false;
    const body = (await res.json()) as { jobs?: unknown };
    // The server's club set stamp rides on this poll (2026-10-13): the one
    // request made every tick whatever the clubs' switches say. The
    // scheduler compares it with the stamp of the snapshot in use
    // (org-refresh.ts, `refreshIfClubSetChanged`). An older server sends
    // none, which is recorded as none. A poll that failed never gets here,
    // so the last stamp stands.
    notePolledClubSetVersion(parseClubSetVersion(body));
    return Array.isArray(body?.jobs) ? (body.jobs as PlatformJob[]) : [];
  } catch (err) {
    console.error("[platform] could not reach platform-jobs:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Report one job's outcome. Throws on transport failure; the poller catches. */
export async function reportPlatformJob(report: PlatformJobReport): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/platform-jobs`, {
    method: "POST",
    headers,
    body: JSON.stringify(report),
  });
  if (!res.ok) {
    console.error(`[platform] report for ${report.id} failed:`, res.status, await res.text().catch(() => ""));
  }
}

export async function postDmReply(params: {
  phone: string;
  body: string;
  waMessageId: string;
  authorName?: string; // pushname — server uses for @lid fallback
  /** Self-join slice 5: the sender's LID and the envelope's alt phone
   *  (dm-identity.ts). Absent when unknown; an older server ignores them. */
  senderLid?: string;
  senderAltPhone?: string;
  /** Quoted-reply context (slice S1, 2026-10-20): what a swipe-reply
   *  quotes, read by `readQuotedFields` (wa-read.ts), the reader the group
   *  doors use. Absent for a DM that is not a reply; an older server
   *  ignores them. */
  quotedMessageId?: string;
  quotedText?: string;
  quotedFromMatchTime?: boolean;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/dm-reply`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("dm-reply post failed:", res.status, await res.text());
  }
}

export async function postReaction(params: {
  waMessageId: string;
  emoji: string;
  fromPhone: string;
  /** Reactor pushname — forwarded for @lid privacy reactors whose
   *  senderId carries no phone. Server uses it to verify the reactor
   *  is the expected bench player. Mirrors postPollVote's fallback. */
  fromAuthorName?: string;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/reaction`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("reaction post failed:", res.status, await res.text());
  }
}

export async function postPollVote(params: {
  waMessageId: string;
  voterPhone: string;
  /** Optional voter pushname — useful when WhatsApp's @lid privacy hides
   *  the phone. Server uses it as a fuzzy-match fallback. */
  voterName?: string;
  optionName: string | null;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/poll-vote`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("poll-vote post failed:", res.status, await res.text());
  }
}

export async function postSyncParticipants(params: {
  groupId: string;
  participants: Array<{
    phone?: string | null;
    lidId?: string | null;
    pushname?: string | null;
  }>;
}): Promise<{
  added?: number;
  alreadyKnown?: number;
  skippedNoPhone?: number;
  restoredMembership?: number;
  total?: number;
} | null> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/sync-participants`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("sync-participants post failed:", res.status, await res.text());
    return null;
  }
  return res.json() as Promise<{
    added?: number;
    alreadyKnown?: number;
    skippedNoPhone?: number;
    restoredMembership?: number;
    total?: number;
  }>;
}

/**
 * Phase 1 autonomous onboarding: the bot detected ITSELF being added
 * to a group. The server decides everything (ONBOARDING_AUTOSTART flag
 * gate, live-org short-circuit, session create) and returns the intro
 * text to post — or introText:null when the bot should stay silent.
 */
export async function postBotAdded(params: {
  groupId: string;
  groupSubject?: string | null;
  addedByPhone?: string | null;
  participants?: Array<{
    phone?: string | null;
    lidId?: string | null;
    pushname?: string | null;
  }>;
  /** Chat history the Pi captured shortly after join (it can only fetch
   *  WhatsApp history around join time). The server PERSISTS it on the
   *  OnboardingSession and uses it later as the enrichment fallback at
   *  completion. Oldest→newest; blank rows are dropped server-side. */
  enrichmentHistory?: Array<{
    author: string;
    authorPhone?: string | null;
    text: string;
    timestamp: string | number;
  }>;
  /** Self-join slice 6: the adder's LID, bare digits, when it was LID-addressed
   *  (even if a phone was found too). An older server ignores it. */
  addedByLid?: string | null;
  /** Self-join slice 6: found by the reconnect sweep, not by an add event.
   *  Only sent when /orgs asked for a sweep. */
  discovered?: boolean;
  /** The group's description, as WhatsApp returned it (2026-10-12). The
   *  server masks numbers out of it before storing it; an older server
   *  ignores it. Never logged here, and this function logs no request. */
  groupDescription?: string;
  /** Whether MatchTime can post there (2026-10-14): only admins can send,
   *  a community announcements group, MatchTime an admin. Absent when the
   *  read could not tell. An older server ignores it. */
  postability?: { announce: boolean; communityAnnounce: boolean; botIsAdmin: boolean };
  /** The group's place in a WhatsApp community (2026-10-15): a community's
   *  parent group or announcements group is never linked. An older server
   *  ignores it. */
  community?: { isCommunity: boolean; isCommunityAnnounce: boolean; linkedParent: string | null };
  /** A shared-history bundle read AFTER the add post (2026-10-15), sent on
   *  its own with `enrichmentHistory`. The server stores it on the request
   *  linked to the group and treats it as nothing else. */
  lateHistory?: boolean;
}): Promise<BotAddedResult | null> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/bot-added`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("bot-added post failed:", res.status, await res.text());
    return null;
  }
  return res.json() as Promise<BotAddedResult>;
}

export interface BotAddedResult {
  ok?: boolean;
  ignored?: string;
  existing?: boolean;
  introText?: string | null;
  language?: string;
  /** Self-join slice 6: stay silent in this group from now on. */
  silent?: boolean;
  /** Self-join slice 6: what the linker decided ("linked", "unsolicited", ...). */
  selfJoin?: string;
  /** A late history post (2026-10-15): what the server did with it. */
  lateHistory?: string;
}

/**
 * Self-join slice 6: MatchTime was removed from a group it was SILENT in
 * (a club waiting for approval, an unsolicited group). The server returns
 * a pending club to draft and marks an unsolicited group left. False on
 * any failure, a 404 from a server built before slice 6 included. Never
 * throws.
 */
/**
 * MatchTime itself was removed from a group. The server's answer (for a
 * live club's group, slice B5: `billing` says whether the club fee was
 * paused), or null when the post failed. A body that is not JSON still
 * counts as told: `{}`.
 */
export async function postBotRemoved(params: { groupId: string }): Promise<BotRemovedResponse | null> {
  try {
    const res = await apiFetch(`${config.apiUrl}/api/whatsapp/bot-removed`, {
      method: "POST",
      headers,
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      console.error("bot-removed post failed:", res.status, await res.text());
      return null;
    }
    const body = (await res.json().catch(() => null)) as BotRemovedResponse | null;
    return body && typeof body === "object" ? body : {};
  } catch (err) {
    console.error("bot-removed post failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Whether MatchTime can post in a group, as the Pi last read it
 * (2026-10-14, postability-report.ts). Group id and four booleans, nothing
 * else. True when the server took it; false on any failure (a 404 from an
 * older server included). Never throws.
 */
export async function postGroupPostability(body: {
  groupId: string;
  announce: boolean;
  communityAnnounce: boolean;
  botIsAdmin: boolean;
  canPost: boolean;
}): Promise<boolean> {
  try {
    const res = await apiFetch(`${config.apiUrl}/api/whatsapp/group-postability`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error(`group-postability post failed: ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("group-postability post failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

// ─────────────── Deletes and edits (2026-11-15) ───────────────────────

/** A group message deleted for everyone, or edited (message-change.ts).
 *  An edit is a purge: it carries no words, old or new. */
export type MessageChangeBody =
  | { kind: "revoke"; chatId: string; messageId: string; byAdmin: boolean; senderJids: string[]; senderPhone: string | null }
  | { kind: "edit"; chatId: string; messageId: string; senderJids: string[]; senderPhone: string | null; text?: string; editedAt?: number };

/** Counts only: the server never sends the words back. */
export interface MessageChangeResponse {
  ok: boolean;
  analyzed?: number;
  archived?: number;
  hq?: number;
  mentions?: number;
  refused?: number;
  /** Shadow mode refused the write here (`apiFetch`): nothing to retry. */
  shadowMode?: boolean;
}

/**
 * Housekeeping only: the server records the delete or the edit and takes
 * the message's original words out of what it stored (an edit is posted
 * only for a message already sent, and carries no words). Null on any
 * failure (a 404 from a server older than the route included). Never
 * throws, and never logs the body.
 */
export async function postMessageChange(body: MessageChangeBody): Promise<MessageChangeResponse | null> {
  try {
    const res = await apiFetch(`${config.apiUrl}/api/whatsapp/message-change`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (res.status === 404) {
      console.error("message-change post failed: 404 (the server predates /api/whatsapp/message-change)");
      return null;
    }
    if (!res.ok) {
      console.error(`message-change post failed: ${res.status}`);
      return null;
    }
    return (await res.json().catch(() => null)) as MessageChangeResponse | null;
  } catch (err) {
    console.error("message-change post failed:", err instanceof Error ? err.message : "failed");
    return null;
  }
}

// ─────────────── Admin groups (slice 2a, 2026-09-30) ──────────────────

/** What the Pi forwards from an admin group or a link command. */
export interface AdminGroupForward {
  groupId: string;
  messageId: string;
  text: string;
  botMentioned: boolean;
  senderPhone: string;
  senderLid?: string;
  timestamp: string;
  mentionNames?: Array<{ jid: string; name?: string; phone?: string; pushname?: string }>;
  groupSubject?: string;
  /** A WhatsApp reply (2026-10-16). See `readGroupMessageForServer`. */
  quotedMessageId?: string;
  quotedText?: string;
  quotedFromMatchTime?: boolean;
  /** Who wrote the quoted message (slice S4): their WhatsApp name
   *  (unverified) and phone. Absent for a reply to MatchTime. */
  quotedAuthorName?: string;
  quotedAuthorPhone?: string;
  /** The quoted message's author as WhatsApp named it, `@c.us` or `@lid` (2026-11-15). */
  quotedAuthorJid?: string;
}

export interface AdminGroupAnswer {
  replyText?: string | null;
  /** The key the server claimed `replyText` under: ack the sent reply with it. */
  replyKey?: string;
  adminGroup?: { groupId?: unknown; orgId?: unknown } | null;
  outcome?: string;
  /** Why an "ignored" answer was ignored; "not-a-link-command" sends the
   *  message on as any other (2026-10-30). */
  reason?: string;
  /** The emoji to place on the admin's message: "✅" when MatchTime acted
   *  on it (2026-10-16). Absent or null: none. */
  react?: string | null;
}

/**
 * POST a forward and read the answer. TOTAL: a 404 (a server built before
 * slice 2a), any other error or a network failure is logged and returns
 * null, and the Pi posts nothing. Never throws into the message handler.
 */
async function postAdminGroupForward(path: string, body: Record<string, unknown>): Promise<AdminGroupAnswer | null> {
  try {
    const res = await apiFetch(`${config.apiUrl}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) {
      console.error(`${path} post failed:`, res.status, await res.text());
      return null;
    }
    return (await res.json()) as AdminGroupAnswer;
  } catch (err) {
    console.error(`${path} post failed:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** A message in a linked admin group, forwarded at once and never analysed. */
export function postAdminGroupMessage(msg: AdminGroupForward): Promise<AdminGroupAnswer | null> {
  return postAdminGroupForward("/api/whatsapp/admin-group", { channel: "admin-group", ...msg });
}

/** A message tagging MatchTime with a code-shaped token, from a group that is not an admin group. */
export function postAdminGroupLink(msg: AdminGroupForward): Promise<AdminGroupAnswer | null> {
  return postAdminGroupForward("/api/whatsapp/admin-group-link", { ...msg });
}

export async function postGroupJoin(params: {
  groupId: string;
  phones: string[]; // E.164 without the leading "+"
  /** Known WhatsApp names, keyed as in `phones` (2026-09-30). Optional. */
  names?: Record<string, string>;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/group-join`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("group-join post failed:", res.status, await res.text());
  }
}

export async function postGroupLeave(params: {
  groupId: string;
  phones: string[];
  /** Who removed them (2026-10-31), when the event said: group-leave.ts. */
  removedByPhone?: string;
  removedByLid?: string;
}): Promise<void> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/group-leave`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    console.error("group-leave post failed:", res.status, await res.text());
  }
}

// ───────────────────── Smart-analysis endpoints ──────────────────────

export interface AnalyzeInboundMessage {
  waMessageId: string;
  body: string;
  authorPhone: string;
  authorName: string | null;
  timestamp: string; // ISO
  /** Raw WhatsApp mention JIDs (e.g. "447700900123@c.us", "…@lid"),
   *  forwarded UNCHANGED for the onboarding admin parser. */
  mentions?: string[];
  /**
   * The display name the Pi's contact lookup gave for each mentioned JID.
   * UNVERIFIED, and deliberately NOT pasted into `body` by the Pi: it is
   * the mentioned person's own WhatsApp pushname, which is often not the
   * name the club uses and is a string that person controls (2026-09-08 —
   * "@David David 67" reached the analyzer as "@割::::.̸̢̤̋…" and the drop
   * was lost). The server matches it against the org roster and only then
   * writes a name into the text. Absent from older Pi builds, and absent
   * whenever no mention had a usable name.
   *
   * `phone` (2026-09-30): the phone behind a LID mention, digits only,
   * when the Pi has been told it (group metadata, message envelopes). The
   * server's exact key. An entry carries a name, a phone, or both.
   */
  mentionNames?: Array<{ jid: string; name?: string; phone?: string; pushname?: string }>;
  /** Did this message @-mention the bot's own JID? Computed on the Pi
   *  (only it knows the bot's selfId). PRIMARY signal for the server's
   *  @Match Time interaction-contract gate; the server falls back to body
   *  text matching when this is absent (older Pi builds). */
  botMentioned?: boolean;
  /** A WhatsApp reply (2026-10-16): the quoted message's text, and whether
   *  it was this bot's own. A reply to MatchTime's own message is
   *  addressed to it, like a tag. Absent when the message is not a reply. */
  quotedBody?: string;
  quotedFromMatchTime?: boolean;
  /** The quoted message's WhatsApp id (cross-club ask, S0). */
  quotedMessageId?: string;
  /** Who wrote the quoted message (slice S4): their WhatsApp name
   *  (unverified) and phone. Absent for a reply to MatchTime. */
  quotedAuthorName?: string;
  quotedAuthorPhone?: string;
  /** The quoted message's author as WhatsApp named it, `@c.us` or `@lid` (2026-11-15). */
  quotedAuthorJid?: string;
}

export interface AnalyzeInboundHistory {
  authorName: string | null;
  body: string;
  timestamp: string; // ISO
  /** The line's own message id (2026-11-15): the server leaves out a changed one too. */
  waMessageId?: string;
}

export interface AnalyzeResult {
  waMessageId: string;
  handledBy: "fast-path" | "llm" | "ignored" | "error" | "deduped";
  intent: string | null;
  react: string | null;
  reply: string | null;
  reasoning?: string;
  /** The key the server claimed `reply` under (slice S4 review): ack the
   *  sent reply with it, so a reply quoting it resolves by its id. */
  replyKey?: string;
}

export async function postAnalyze(params: {
  groupId: string;
  messages: AnalyzeInboundMessage[];
  history?: AnalyzeInboundHistory[];
}): Promise<AnalyzeResult[]> {
  const full = await postAnalyzeFull(params);
  return full.results;
}

export interface AnalyzeFullResponse {
  results: AnalyzeResult[];
  /** ms since epoch of the next upcoming match's kickoff, or null if none. */
  nextKickoffMs: number | null;
  /** Present when a setup conversation owned this batch (2026-09-17).
   *  `completed` is the Pi's cue to re-read the org list at once. */
  onboarding?: { stage: string; completed: boolean; language: string };
}

export async function postAnalyzeFull(params: {
  groupId: string;
  messages: AnalyzeInboundMessage[];
  history?: AnalyzeInboundHistory[];
}): Promise<AnalyzeFullResponse> {
  const res = await apiFetch(`${config.apiUrl}/api/whatsapp/analyze`, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    // THROW. Do not return an empty result set.
    //
    // 2026-08-30 audit §4.1: this used to `console.error` and return
    // `{results: [], nextKickoffMs: null}`. `flushGroup` clears the group
    // buffer optimistically and requeues ONLY from a `catch` — a `catch`
    // that a non-throwing function can never enter. So `planFlushRetry`,
    // written specifically to stop a batch of IN/OUT messages being
    // binned, was dead code for the most likely failure of all: the
    // analyze route runs an LLM, and a 5xx or a Vercel 504 is its
    // EXPECTED failure mode, not an exotic one. A stale API key (401) did
    // the same thing. In every case the buffer was already cleared, no
    // requeue happened, nothing said CRITICAL, and the flush went on to
    // log `sent N, 0/0 actionable` as though all was well.
    //
    // Throwing hands control to the caller's existing retry path, which
    // requeues up to `MAX_FLUSH_ATTEMPTS` and then logs a CRITICAL naming
    // the message ids whose attendance is NOT recorded.
    const body = await res.text().catch(() => "");
    throw new Error(`analyze post failed: ${res.status} ${body}`.trim());
  }
  const json = (await res.json()) as {
    results?: AnalyzeResult[];
    nextKickoffMs?: number | null;
    onboarding?: { stage?: unknown; completed?: unknown; language?: unknown };
  };
  const onboarding =
    json.onboarding && typeof json.onboarding === "object"
      ? {
          stage: String(json.onboarding.stage ?? ""),
          completed: json.onboarding.completed === true,
          language: String(json.onboarding.language ?? "en"),
        }
      : undefined;
  return {
    results: json.results ?? [],
    nextKickoffMs: typeof json.nextKickoffMs === "number" ? json.nextKickoffMs : null,
    ...(onboarding ? { onboarding } : {}),
  };
}


// ─────────────────────── Heartbeat (off-Pi signal) ───────────────────

/**
 * Report this process's health to the server.
 *
 * Called from the batch-flush timer on EVERY tick, including the tick
 * where the buffer was empty. That is the whole point: the failure being
 * hunted (August 2026 — every inbound message dropped before the buffer)
 * produces nothing but empty flushes, so a report conditional on having
 * something to say would have been silent for exactly the three days it
 * was needed. It is also why this is not piggybacked on the analyze POST,
 * which only happens when there ARE messages.
 *
 * TOTAL, by design. It swallows every failure and returns `undefined`.
 *   - Wire compatibility: a NEW Pi routinely runs against an OLDER server
 *     (the server ships on merge; the Pi is deployed by hand), where this
 *     route does not exist and the call 404s. That must be a no-op.
 *   - Priority: monitoring must never be able to break the thing it
 *     monitors. A heartbeat is worth exactly zero customer messages.
 *
 * A failure is logged ONCE per process rather than every ten minutes,
 * because a line every ten minutes forever is how a log stops being read
 * — the failure this whole feature exists to fix. The server's own
 * staleness sweep is what notices the missing heartbeats anyway, and it
 * does not need the Pi's cooperation to do it.
 */
let heartbeatFailureLogged = false;

export async function postHeartbeat(payload: HeartbeatPayload): Promise<void> {
  try {
    const res = await apiFetch(`${config.apiUrl}/api/whatsapp/heartbeat`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      if (!heartbeatFailureLogged) {
        heartbeatFailureLogged = true;
        console.warn(
          `[heartbeat] the server rejected the health report (${res.status}). ` +
            "If this is a 404 the server predates the heartbeat endpoint and the Pi's " +
            "half of the health signal is simply not armed yet; the server-side " +
            "staleness sweep still runs. Not retried, and not logged again this process.",
        );
      }
      return;
    }
    // A recovered heartbeat re-arms the one-shot log, so a LATER outage
    // still gets its line.
    heartbeatFailureLogged = false;
  } catch (err) {
    if (!heartbeatFailureLogged) {
      heartbeatFailureLogged = true;
      console.warn(
        "[heartbeat] could not reach the server to report health (not logged again " +
          "this process):",
        err instanceof Error ? err.message : err,
      );
    }
  }
}
