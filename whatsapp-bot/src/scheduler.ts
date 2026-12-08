/**
 * Schedule poller.
 *
 * Every 5 minutes per org we call /api/whatsapp/due-posts, receive a list
 * of instructions, and execute each one. The server decides timing,
 * content, and idempotency — this code just dispatches.
 *
 * After every successful action we POST to /api/whatsapp/ack so the server
 * writes a SentNotification row and the same instruction doesn't fire again.
 *
 * Each tick FIRST runs the platform channel (self-join slice 3,
 * platform-jobs.ts): sends that belong to no club, sign-up codes above
 * all. It runs with zero clubs, before the clubs, and takes the same
 * DM slot through the same per-tick gate.
 *
 * ── DM pacing (slice L5a, 24 Oct 2026) ───────────────────────────────
 * The gap between DMs comes from ONE place, `dm-pacer.ts` (rules in
 * `dm-pacing.ts`): 60 s by default, about 10 s once DM_GAP_SEC is set and
 * the number is past its 14-day warm-up, back to 60 s for 24 hours on any
 * WhatsApp warning. Each tick builds one `TickGate`; club DMs and platform
 * DMs both go through it, so they share one slot. With a fast gap the gate
 * may WAIT for the slot inside the tick (never longer than the gap, never
 * more than TICK_DM_WAIT_BUDGET_MS in total) so a 30 s poll can send
 * about three DMs; whatever does not fit is released as before. At the
 * 60 s safe gap it never waits: one DM, the rest released, the old code
 * path exactly. Group messages, polls and reactions are never paced.
 */
import type { WaDriver } from "./driver.js";
import {
  getDuePosts,
  ackInstruction,
  releaseInstruction,
  getPlatformJobs,
  reportPlatformJob,
  type DueInstruction,
} from "./api.js";
import { runPlatformJobs } from "./platform-jobs.js";
import { refreshIfClubSetChanged } from "./org-refresh.js";
import { runPendingCatchUps } from "./club-catch-up.js";
import { withTimeout } from "./with-timeout.js";
import { config } from "./config.js";
import { createTickGate, getDmPacer } from "./dm-pacer.js";
import { reactAndReport } from "./react-with-id.js";
import { isAdminGroup } from "./handlers.js";
import { fetchGraphic } from "./graphic-fetch.js";
import { flushGroupAndWait, pendingAnalysisCount, pendingAnalysisIds } from "./smart-analysis.js";
import {
  waMessageIdFrom,
  isMissingSendResult,
  missingSendResultMessage,
} from "./send-result.js";

interface Org {
  groupId: string;
  orgName: string;
}

let driver: WaDriver | null = null;
let orgs: Org[] = [];
let intervalId: ReturnType<typeof setInterval> | null = null;

// Outbound DM rate-limit. WhatsApp imposed a 21h spam restriction on
// the MatchTime account on 2026-04-30 after the bot fired ~56 survey
// DMs in quick succession. Since then every DM takes the shared slot in
// `dm-pacer.ts` (the gap is set there, nowhere else). DMs whose turn
// hasn't come are not sent: their claim is released and the server
// re-emits them on a later poll. Group messages, polls, bench prompts and
// reactions are unaffected (they fire inside an existing chat and don't
// trigger anti-spam).
//
// The slot is reserved BEFORE the (awaited) send, so a slow or hung send
// cannot be double-gated by a later instruction, and the timer only
// advances when we commit to a DM, never merely on holding one back.

/**
 * The most a tick may spend WAITING for the DM slot, in total. Why 25 s:
 *   - under one 30 s poll, so a tick normally ends before the next fires
 *     (an overrun just skips one tick: ticks are serialised below);
 *   - a DM the gate is waiting on is already CLAIMED by the server, and
 *     there is no claim timeout (src/lib/platform-jobs.ts, due-posts'
 *     claim-on-dispatch; src/lib/club-setup-stale-claims.ts says so). If
 *     the Pi dies mid-wait the DM is lost, as at-most-once intends, so the
 *     window is kept short: at most 25 s per tick, never one whole gap of
 *     60 s (the safe gap never waits at all). The only server clock it
 *     meets is the 15-minute stale-claim alert for setup DMs, and the
 *     10-minute life of a sign-up code, both far longer.
 */
export const TICK_DM_WAIT_BUDGET_MS = 25_000;

// The in-tick wait, interruptible: stopScheduler() (a disconnect, SIGINT,
// SIGTERM) wakes every sleeper at once, and the gate then HOLDS the DM it
// was waiting for, so it is released to the server rather than sent into a
// closing socket (which would ack it as failed) or lost with the process.
// A generation, not a flag: a tick that began before a stop stays stopped
// even if a reconnect starts the scheduler again while it is still running.
let stopGeneration = 0;
const sleepers = new Set<() => void>();
function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      sleepers.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    sleepers.add(wake);
  });
}

// Max time we'll wait for a single outbound send before giving up on it.
// 2026-06-12: a send to an invalid / not-on-WhatsApp number can hang
// indefinitely inside whatsapp-web.js (the underlying promise never
// settles). Since every outbound message is serialized behind this one
// throttle, one hung send wedges ALL groups. A timeout lets the queue
// advance past a stuck send instead of deadlocking forever.
const SEND_TIMEOUT_MS = 30_000;

/**
 * The longest a tick waits for a group's analysis before polling again
 * (Sutton FC, 2026-11-29). One analysis normally takes seconds. Ticks are
 * serialised, so this bounds how long one group can delay the others'
 * posts (review of #643, M3); a stop ends the wait at once (L6).
 */
export const ANALYSIS_FIRST_WAIT_MS = 45_000;

/**
 * The hard ceiling on holding (review of #643, M1). A group whose posts have
 * been held on this many ticks, or for this long, polls with a zero count:
 * the post goes out regardless. The episode ends on the first poll that is
 * not held.
 */
export const MAX_HELD_TICKS = 2;
export const MAX_HELD_MS = 120_000;
const heldEpisodes = new Map<string, { since: number; ticks: number }>();

/** Aborted by `stopScheduler`, so a tick waiting on an analysis stops. */
let stopController = new AbortController();

// Re-entrancy guard. setInterval() fires tick() on a fixed cadence and
// does NOT wait for the previous (async) tick to finish. With the poll
// interval (30s) shorter than the DM gap (60s then), ticks overlapped: while
// tick A was awaiting a slow/hung send, tick B fired, re-read the same
// due-posts, and raced the rate-limit gate on a STALE last-DM time. The
// successful ticks kept bumping it to "now", so the held DMs'
// "next allowed" countdown perpetually reset (the observed 31s/1s/60s
// cycle on 2026-06-12) and nothing was ever released — a ~2h deadlock.
// Serializing ticks makes the gate check + timer advance atomic again.
let tickRunning = false;

export function initScheduler(waDriver: WaDriver, orgConfigs: Org[]) {
  // `ready` fires again, in the SAME process, whenever whatsapp-web.js
  // re-injects after a page navigation (two `WhatsApp bot is ready!` lines
  // under one PID on 2026-09-16). A second interval here is the
  // duplicate-dispatch class that flooded a customer group on 2026-07-19
  // (scripts/deploy-pi.sh). The server's atomic claim keeps one key from
  // going out twice, but a doubled poll rate against a 1 DM/min gate is
  // still wrong. One interval, ever; stopScheduler() is the only reset.
  // A repeat call is routine, not a fault: index.ts calls this on every
  // 5-minute org refresh to hand over the current org list (8 Dec 2026).
  // Logged only when the number of orgs changes.
  if (intervalId) {
    if (orgConfigs.length !== orgs.length) {
      console.log(`[scheduler] org list refreshed: ${orgs.length} -> ${orgConfigs.length} org(s); the poll keeps running`);
    }
    driver = waDriver;
    orgs = orgConfigs;
    return;
  }
  driver = waDriver;
  orgs = orgConfigs;

  // Poll cadence comes from config (env-driven). Server handles all
  // timing precision; the poll just decides "how stale can a queued
  // instruction get before it lands". Defaults to 30s — fast enough
  // that OTP DMs feel real-time without flooding the API.
  const intervalMs = config.schedulerIntervalMs;
  intervalId = setInterval(tick, intervalMs);
  // Kick off immediately so startup picks up any overdue instructions.
  tick().catch((err) => console.error("Initial scheduler tick failed:", err));

  console.log(
    `Scheduler started: polling due-posts every ${intervalMs / 1000}s for ${orgs.length} org(s)`,
  );
}

export function stopScheduler() {
  // A tick waiting for the DM slot stops waiting and releases what it held.
  stopGeneration++;
  for (const wake of [...sleepers]) wake();
  stopController.abort();
  stopController = new AbortController();
  heldEpisodes.clear();
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

async function tick(): Promise<void> {
  if (!driver) return;

  // 2026-06-12 deadlock fix: refuse to run a new tick while the previous
  // one is still in flight. setInterval keeps firing on its cadence even
  // if a tick is mid-await (e.g. a slow send). Overlapping ticks used to
  // race the DM rate-limit gate on a stale last-DM time and reset the
  // "next allowed" countdown forever. One tick at a time = the gate
  // check and the timer advance below stay consistent.
  if (tickRunning) return;
  tickRunning = true;
  const tickGeneration = stopGeneration;
  const stopSignal = stopController.signal;
  // One gate per tick, shared by the platform channel and every club: one
  // DM slot, one in-tick waiting budget, and once a DM is held every later
  // DM in this tick is held too (so none overtakes the server's order).
  const dmGate = createTickGate(getDmPacer(), {
    sleep,
    budgetMs: TICK_DM_WAIT_BUDGET_MS,
    stopped: () => stopGeneration !== tickGeneration,
  });
  try {
    // The platform channel first: no club needed, and a sign-up code beats
    // a reminder to the DM slot. Never allowed to stop the clubs.
    try {
      await runPlatformJobs({
        driver,
        fetchJobs: getPlatformJobs,
        report: reportPlatformJob,
        takeDmSlot: (label) => dmGate.acquire(label),
        sendTimeoutMs: SEND_TIMEOUT_MS,
      });
    } catch (err) {
      console.error("[platform] platform-jobs tick failed:", err);
    }

    // The poll above carried the server's club set stamp. If it is not the
    // one the org picture was read at, a club has gone live, been
    // suspended or paused, or a group has changed hands: refresh NOW,
    // before the loop below, so this very tick serves the new club (its
    // hello is waiting) and stops serving the old one. One string
    // comparison when nothing changed; nothing at all against an older
    // server. Never throws, and gives up waiting after ten seconds.
    try {
      await refreshIfClubSetChanged();
    } catch (err) {
      console.error("[org-refresh] club set check failed:", err instanceof Error ? err.message : err);
    }

    // A catch-up for a newly live group that met a running sweep waits on
    // a small list and is tried again here, every tick, until it runs or
    // is too old (club-catch-up.ts). Not awaited: reading a group back can
    // take seconds, and the clubs below must not wait for it. A no-op
    // when nothing is waiting. Never throws.
    void runPendingCatchUps();

    for (const org of orgs) {
      try {
        const runAll = async (instructions: DueInstruction[]) => {
          if (instructions.length === 0) return;
          console.log(`[${org.orgName}] ${instructions.length} due instruction(s)`);
          for (const instr of instructions) {
            if (instr.kind === "dm") {
              if (!(await dmGate.acquire(`DM ${instr.key}`))) {
                // Since claim-on-dispatch (2026-07-19) the server has
                // ALREADY written this key's dedupe row, so simply skipping
                // would drop the DM permanently. Release the claim so the
                // server re-emits it on a later tick — restoring the
                // original "not acked → comes back" behaviour.
                await releaseInstruction(instr.key).catch((e) =>
                  console.error(`[rate-limit] failed to release ${instr.key}:`, e),
                );
                continue;
              }
            }
            await executeInstruction(instr, org.groupId);
          }
        };

        // ANALYSIS BEFORE A GROUP POST (Sutton FC, 2026-11-29). The poll
        // says how many of this group's messages are not analysed yet; the
        // server holds the players' group posts while there are any and
        // answers `analysisFirst`. Then flush the group, wait for THOSE
        // messages to be analysed (bounded, stoppable), and poll again
        // counting only them (review of #643, M1), so the post is composed
        // with them. Once per tick. After MAX_HELD_TICKS held ticks or
        // MAX_HELD_MS, the count is zero and the post goes out regardless.
        const g = org.groupId;
        const episode = heldEpisodes.get(g);
        const forced = episode != null && (episode.ticks >= MAX_HELD_TICKS || Date.now() - episode.since >= MAX_HELD_MS);
        const snapshot = new Set(forced ? [] : pendingAnalysisIds(g));
        const result = await getDuePosts(g, snapshot.size);
        if (!result) continue;
        await runAll(result.instructions);
        if (!result.analysisFirst || snapshot.size === 0) {
          heldEpisodes.delete(g);
          continue;
        }
        heldEpisodes.set(g, { since: episode?.since ?? Date.now(), ticks: (episode?.ticks ?? 0) + 1 });
        if (!driver) continue;
        console.log(`[${org.orgName}] group post(s) held: flushing ${g} for analysis first (${snapshot.size} message(s))`);
        await flushGroupAndWait(driver, g, { budgetMs: ANALYSIS_FIRST_WAIT_MS, signal: stopSignal, only: snapshot });
        if (stopSignal.aborted) break;
        const again = await getDuePosts(g, pendingAnalysisCount(g, snapshot));
        if (!again) continue;
        await runAll(again.instructions);
        if (!again.analysisFirst) heldEpisodes.delete(g);
      } catch (err) {
        console.error(`[${org.orgName}] scheduler tick failed:`, err);
      }
    }
  } finally {
    tickRunning = false;
  }
}

/**
 * Read the WhatsApp message id out of a `sendMessage()` result, shouting if
 * the library gave us nothing.
 *
 * 2026-08-28: `client.sendMessage()` resolves to `undefined` whenever its
 * injected page code can't build a Message model — which is what WhatsApp
 * Web's summer frontend change caused. The old direct property read threw a
 * TypeError on `msg` itself (optional chaining guards `id`, not `msg`), which
 * aborted `executeInstruction` BEFORE the ACK. The group post had already
 * been delivered; the ACK never ran, so `SentNotification.waMessageId` stayed
 * NULL and — because the instruction was already claimed on dispatch — it
 * could never be retried either.
 *
 * We ACK ANYWAY in that case. Reasoning, deliberately:
 *   - Under claim-on-dispatch the server has ALREADY written the dedupe row,
 *     so NOT acking does not cause a retry — it just leaves the row without a
 *     waMessageId and skips the per-key ACK side effects (BotJob.sentAt,
 *     BenchSlotOffer.waMessageId, tentative-followup notifiedAt).
 *   - The only way to get a retry is an explicit `release`, and releasing a
 *     send that very likely landed is exactly how the 2026-07-19 duplicate
 *     flood happened. At-most-once is the deliberate design.
 *   - A missing waMessageId costs reaction tracking on one message. A
 *     duplicate send costs customer trust. Take the former.
 */
function ackMessageId(kind: string, key: string, sent: unknown): string | undefined {
  if (isMissingSendResult(sent)) {
    console.error(missingSendResultMessage(kind, key));
    return undefined;
  }
  const id = waMessageIdFrom(sent);
  if (!id) {
    console.warn(
      `[ack] ${kind} (${key}): send result carried no usable message id — ` +
        "acking without one (reaction tracking unavailable for this message)",
    );
  }
  return id;
}

/**
 * A club's list poster or team sheet for its admin group (2026-10-14): an
 * `admin-group-message` with an `imageUrl`. Fetch the PNG from our own
 * server (`graphic-fetch.ts`: own host only, PNG only, size-capped, timed
 * out), post it with the text as its caption, ack with its id.
 *
 * A fetch that fails posts NOTHING: the caption alone would announce a
 * picture nobody can see. It is acked all the same (nothing was sent, and
 * a release would re-emit it every poll if the route keeps failing); the
 * admin can ask again. Logged by key and size, never the URL: it carries
 * a token.
 */
async function sendAdminGroupGraphic(instr: Extract<DueInstruction, { kind: "admin-group-message" }> & { imageUrl: string }): Promise<void> {
  if (!driver) return;
  let png: Buffer;
  try {
    png = await fetchGraphic(instr.imageUrl, { apiUrl: config.apiUrl });
  } catch (err) {
    console.error(
      `[graphics] ${instr.key}: could not fetch the picture, nothing posted: ${err instanceof Error ? err.message : String(err)}`,
    );
    await ackInstruction({ key: instr.key, kind: instr.kind, matchId: instr.matchId });
    return;
  }
  const msg = await withTimeout(
    driver.sendImage(instr.groupId, png, instr.text),
    SEND_TIMEOUT_MS,
    `admin-group image send to ${instr.groupId}`,
  );
  console.log(`[graphics] ${instr.key}: posted ${png.length} bytes in ${instr.groupId}`);
  await ackInstruction({
    key: instr.key,
    kind: instr.kind,
    matchId: instr.matchId,
    waMessageId: ackMessageId(instr.kind, instr.key, msg),
  });
}

async function executeInstruction(instr: DueInstruction, groupId: string): Promise<void> {
  if (!driver) return;

  try {
    if (instr.kind === "group-message") {
      // Server may pass `mentions` — an array of phone numbers (no +)
      // that should be tagged as real WhatsApp mentions. The text uses
      // @<phone> inline; WhatsApp swaps those for proper tags when the
      // matching id appears in this array. The driver owns the id form,
      // because the suffix is library-specific (`@c.us` under
      // whatsapp-web.js, `@s.whatsapp.net` under Baileys) and a
      // find-and-replace across this file is exactly how that goes wrong.
      type GroupMessageWithMentions = typeof instr & { mentions?: string[] };
      const withMentions = instr as GroupMessageWithMentions;
      const msg = await driver.sendTextWithMentions(
        groupId,
        instr.text,
        withMentions.mentions ?? [],
      );
      await ackInstruction({
        key: instr.key,
        kind: instr.kind,
        matchId: instr.matchId,
        waMessageId: ackMessageId(instr.kind, instr.key, msg),
      });
      return;
    }

    if (instr.kind === "group-poll") {
      const msg = await driver.sendPoll(
        groupId,
        instr.question,
        instr.options,
        instr.multi ?? false,
      );
      await ackInstruction({
        key: instr.key,
        kind: instr.kind,
        matchId: instr.matchId,
        waMessageId: ackMessageId(instr.kind, instr.key, msg),
      });
      return;
    }

    if (instr.kind === "dm") {
      try {
        const msg = await withTimeout(
          driver.sendDirectText(instr.phone, instr.text),
          SEND_TIMEOUT_MS,
          `DM send to ${instr.phone}`,
        );
        await ackInstruction({
          key: instr.key,
          kind: instr.kind,
          matchId: instr.matchId,
          targetUser: instr.targetUser,
          waMessageId: ackMessageId(instr.kind, instr.key, msg),
        });
      } catch (e) {
        // 2026-06-12: a failed/timed-out DM (bad number, not on WhatsApp)
        // must NOT be retried forever — left un-acked, the server re-emits
        // it every poll and it re-claims the rate-limit slot indefinitely,
        // starving every other DM. ACK it so the server records it as
        // handled and the queue advances past it. The window was already
        // reserved by the caller, so pacing is preserved.
        console.error(`DM send failed for ${instr.phone} (${instr.key}), acking to skip:`, e);
        await ackInstruction({
          key: instr.key,
          kind: instr.kind,
          matchId: instr.matchId,
          targetUser: instr.targetUser,
        });
      }
      return;
    }

    if (instr.kind === "bench-prompt") {
      // Post in the group (@mention the user).
      const msg = await driver.sendTextWithMentions(groupId, instr.text, [instr.phone]);
      await ackInstruction({
        key: instr.key,
        kind: instr.kind,
        matchId: instr.matchId,
        benchUserId: instr.userId,
        waMessageId: ackMessageId(instr.kind, instr.key, msg),
      });
      return;
    }

    if (instr.kind === "update-reaction") {
      // Replace the bot account's reaction on the original message.
      // Placing a reaction swaps any prior one from the same account on the
      // same message — no separate clear step.
      //
      // We already HAVE the id (`instr.waMessageId`, straight from the
      // server), so react with it directly. The old code did
      // `getMessageById(id)` and then `msg.react(emoji)`, which threw both
      // ids away: `Message.react()` re-reads `this.id._serialized`, which the
      // live WhatsApp Web build made unreadable, and then its page code does
      // `if (!messageId) return null` — resolving without placing anything.
      // Two round-trips through the injected layer to achieve a silent no-op.
      // See react-with-id.ts.
      //
      // A failure is logged with a specific reason and we still ACK, so the
      // server stops re-emitting an instruction we cannot satisfy.
      await reactAndReport(driver, instr.waMessageId, instr.emoji, "update-reaction");
      await ackInstruction({
        key: instr.key,
        kind: instr.kind,
      });
      return;
    }

    if (instr.kind === "admin-group-message") {
      // Slice 2a: a post in a club's linked ADMIN group. It names its own
      // group, so the Pi only ever sends it to a group it knows as an
      // admin group. Anything else is released (not sent, not lost): the
      // server re-emits it after this Pi's next /orgs refresh has caught
      // up with a link, or sends it elsewhere once the link is gone.
      if (!isAdminGroup(instr.groupId)) {
        console.warn(
          `[admin-group] ${instr.key}: ${instr.groupId} is not a known admin group on this Pi; releasing the claim`,
        );
        await releaseInstruction(instr.key);
        return;
      }
      if (instr.imageUrl) {
        await sendAdminGroupGraphic(instr as typeof instr & { imageUrl: string });
        return;
      }
      // Real tags (2026-11-03): phones (no +) the text carries as "@<phone>",
      // sent the way group-message sends them. None (or an older server):
      // today's plain sendText.
      const mentions = instr.mentions ?? [];
      const msg = await withTimeout(
        mentions.length > 0
          ? driver.sendTextWithMentions(instr.groupId, instr.text, mentions)
          : driver.sendText(instr.groupId, instr.text),
        SEND_TIMEOUT_MS,
        `admin-group send to ${instr.groupId}`,
      );
      await ackInstruction({
        key: instr.key,
        kind: instr.kind,
        matchId: instr.matchId,
        waMessageId: ackMessageId(instr.kind, instr.key, msg),
      });
      return;
    }

    // Unknown kind (server is ahead of this bot build). We definitely did
    // not send anything, and the server has already claimed the key — so
    // release it, otherwise the instruction is silently lost until this
    // bot is upgraded.
    const unknown = instr as { kind: string; key: string };
    console.warn(`Unknown instruction kind "${unknown.kind}" (${unknown.key}) — releasing claim`);
    await releaseInstruction(unknown.key);
  } catch (err) {
    // Deliberately NOT released. Delivery is at-most-once by design: a
    // send that threw may still have reached WhatsApp (e.g. a timeout
    // after the message landed), and re-emitting it risks the duplicate
    // flood this whole mechanism exists to prevent. The next scheduled
    // post covers the gap.
    console.error(`Failed to execute instruction ${instr.kind} (${instr.key}):`, err);
  }
}
