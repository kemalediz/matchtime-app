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
 *   - Two probes in a row failed: exit. Never on one failure: a quiet night
 *     plus one long messageMutex hold (history sync, app-state resync) is
 *     not a sick bot.
 *   - 20 minutes with nothing inbound is NOTED (logged), never acted on.
 * An exit is turned into:
 *   - "hold" (log only) by the escalating backoff: after consecutive
 *     watchdog exits the next one waits 10 minutes, then 30 minutes, then
 *     2 hours; after the fourth it only logs until a probe passes, which
 *     resets the count (`watchdog.ts`, kept in the state file);
 *   - "defer" (look again shortly) while a send that started under a
 *     minute ago is still in flight, for at most 2 minutes in all.
 * The exit itself runs a bounded graceful shutdown, then process.exit(1);
 * systemd (Restart=on-failure, RestartSec=10) brings the bot back with the
 * same auth folder: no re-pairing.
 */

const MIN = 60_000;

export const WATCHDOG_PROBE_INTERVAL_MS = 5 * MIN;
export const WATCHDOG_PROBE_TIMEOUT_MS = 30_000;
export const WATCHDOG_FAILURES_TO_EXIT = 2;
/** Silence this long is logged. Only logged. */
export const WATCHDOG_SILENCE_MS = 20 * MIN;
/** How long the next exit waits after the 1st, 2nd and 3rd consecutive exit. After that: never. */
export const WATCHDOG_EXIT_HOLDS_MS: readonly number[] = [10 * MIN, 30 * MIN, 120 * MIN];
/** A send pending longer than this is stuck, not mid-way: it does not hold an exit. */
export const WATCHDOG_SEND_GRACE_MS = 60_000;
/** How soon a deferred exit is looked at again. */
export const WATCHDOG_DEFER_RECHECK_MS = 15_000;
/** The longest sends in flight may hold back an exit. */
export const WATCHDOG_MAX_DEFER_MS = 2 * MIN;
/** The graceful shutdown before an exit is cut off after this. */
export const WATCHDOG_SHUTDOWN_CAP_MS = 20_000;

/** The last watchdog exit and how many came in a row (no passing probe between). */
export interface WatchdogExitRecord {
  atMs: number;
  count: number;
}

export interface WatchdogInput {
  now: number;
  /** When this connection opened; null when it is not open. */
  openedAt: number | null;
  /** The last inbound message from someone else, any connection; null if none this process. */
  lastInboundAt: number | null;
  /** Failed probes in a row, including the latest. */
  consecutiveFailures: number;
  /** Start times of sends still in flight. */
  pendingSendStarts: readonly number[];
  /** Persisted across restarts. */
  lastExit: WatchdogExitRecord | null;
  /** When the current deferral began, if one is running. */
  deferringSince: number | null;
}

export type WatchdogDecision =
  | { action: "none"; reason?: undefined; silentForMs?: number }
  | { action: "exit" | "hold" | "defer"; reason: string; silentForMs?: number };

/** How long the next exit must wait, or Infinity for "log only from now on". */
export function holdAfterExits(count: number): number {
  if (count <= 0) return 0;
  return count <= WATCHDOG_EXIT_HOLDS_MS.length ? WATCHDOG_EXIT_HOLDS_MS[count - 1] : Infinity;
}

export function decideWatchdog(i: WatchdogInput): WatchdogDecision {
  if (i.openedAt === null) return { action: "none" };
  const quietSince = Math.max(i.openedAt, i.lastInboundAt ?? i.openedAt);
  const silentMs = i.now - quietSince;
  const silentForMs = silentMs >= WATCHDOG_SILENCE_MS ? silentMs : undefined;

  if (i.consecutiveFailures < WATCHDOG_FAILURES_TO_EXIT) return { action: "none", silentForMs };
  const reason = `the health probe failed ${i.consecutiveFailures} times in a row`;

  const count = i.lastExit?.count ?? 0;
  const hold = holdAfterExits(count);
  if (hold === Infinity) return { action: "hold", reason, silentForMs };
  if (hold > 0 && i.lastExit) {
    const since = i.now - i.lastExit.atMs;
    if (since >= 0 && since < hold) return { action: "hold", reason, silentForMs };
  }

  const midSend = i.pendingSendStarts.some((t) => i.now - t < WATCHDOG_SEND_GRACE_MS);
  const deferredFor = i.deferringSince === null ? 0 : i.now - i.deferringSince;
  if (midSend && deferredFor < WATCHDOG_MAX_DEFER_MS) return { action: "defer", reason, silentForMs };

  return { action: "exit", reason, silentForMs };
}
