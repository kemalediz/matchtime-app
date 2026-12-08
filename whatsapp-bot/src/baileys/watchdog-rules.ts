/**
 * When the inbound watchdog restarts the bot. Pure: no clock, no socket.
 *
 * ── Why (incident 8 Dec 2026, 17:12 to 17:21 UTC) ───────────────────
 * The process stayed up and its websocket stayed open: Baileys' 30s
 * keepalive kept getting answers, so nothing ever closed. But no inbound
 * message was decrypted for nine minutes (the auth folder's session files
 * were not written), and a tagged message from the owner was lost for good.
 * Root cause not confirmed. A keepalive proves the socket answers pings;
 * it does not prove messages flow. The watchdog (`watchdog.ts`) runs a
 * real probe every 5 minutes and asks this module what to do.
 *
 * ── The rules ────────────────────────────────────────────────────────
 * Only while the connection is open:
 *   1. Two probes in a row failed: exit.
 *   2. One probe failed AND nothing inbound arrived for 20 minutes of an
 *      open connection (silence counted from the later of the open and the
 *      last inbound message): exit.
 * An exit is turned into:
 *   - "hold" (log only) when the watchdog itself exited less than 10
 *     minutes ago, so a bot that comes back sick never restarts in a loop;
 *   - "defer" (look again shortly) while a send that started under a
 *     minute ago is still in flight, for at most 2 minutes in all.
 * systemd (Restart=on-failure, RestartSec=10) brings the bot back after
 * process.exit(1), with the same auth folder: no re-pairing.
 */

export const WATCHDOG_PROBE_INTERVAL_MS = 5 * 60_000;
export const WATCHDOG_PROBE_TIMEOUT_MS = 30_000;
export const WATCHDOG_FAILURES_TO_EXIT = 2;
export const WATCHDOG_SILENCE_MS = 20 * 60_000;
export const WATCHDOG_MIN_EXIT_GAP_MS = 10 * 60_000;
/** A send pending longer than this is stuck, not mid-way: it does not hold an exit. */
export const WATCHDOG_SEND_GRACE_MS = 60_000;
/** How soon a deferred exit is looked at again. */
export const WATCHDOG_DEFER_RECHECK_MS = 15_000;
/** The longest sends in flight may hold back an exit. */
export const WATCHDOG_MAX_DEFER_MS = 2 * 60_000;

export interface WatchdogInput {
  now: number;
  /** When this connection opened; null when it is not open. */
  openedAt: number | null;
  /** The last inbound message, any connection; null if none this process. */
  lastInboundAt: number | null;
  /** Failed probes in a row, including the latest. */
  consecutiveFailures: number;
  /** Start times of sends still in flight. */
  pendingSendStarts: readonly number[];
  /** The last exit the watchdog itself caused (persisted across restarts). */
  lastWatchdogExitAt: number | null;
  /** When the current deferral began, if one is running. */
  deferringSince: number | null;
}

export type WatchdogDecision =
  | { action: "none"; reason?: undefined }
  | { action: "exit" | "hold" | "defer"; reason: string };

/** Why the bot should exit, or null. Before the loop and send guards. */
function exitReason(i: WatchdogInput): string | null {
  if (i.openedAt === null || i.consecutiveFailures <= 0) return null;
  if (i.consecutiveFailures >= WATCHDOG_FAILURES_TO_EXIT) {
    return `the health probe failed ${i.consecutiveFailures} times in a row`;
  }
  const quietSince = Math.max(i.openedAt, i.lastInboundAt ?? i.openedAt);
  const silentMs = i.now - quietSince;
  if (silentMs >= WATCHDOG_SILENCE_MS) {
    return `no inbound message for ${Math.round(silentMs / 1000)}s on an open connection and the health probe failed`;
  }
  return null;
}

export function decideWatchdog(i: WatchdogInput): WatchdogDecision {
  const reason = exitReason(i);
  if (!reason) return { action: "none" };

  const sinceLastExit = i.lastWatchdogExitAt === null ? null : i.now - i.lastWatchdogExitAt;
  if (sinceLastExit !== null && sinceLastExit >= 0 && sinceLastExit < WATCHDOG_MIN_EXIT_GAP_MS) {
    return { action: "hold", reason };
  }

  const midSend = i.pendingSendStarts.some((t) => i.now - t < WATCHDOG_SEND_GRACE_MS);
  const deferredFor = i.deferringSince === null ? 0 : i.now - i.deferringSince;
  if (midSend && deferredFor < WATCHDOG_MAX_DEFER_MS) return { action: "defer", reason };

  return { action: "exit", reason };
}
