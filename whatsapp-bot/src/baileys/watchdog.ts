/**
 * The inbound watchdog: an ACTIVE health probe for a socket that looks
 * alive but may not be passing messages (incident 8 Dec 2026, see
 * `watchdog-rules.ts` for the story and the exact rules).
 *
 * While the connection is open it runs `probe` every 5 minutes (5 minutes
 * after the previous one FINISHED, so two never overlap), bounded at 30s by
 * `withTimeout`, and hands the result to `decideWatchdog`. On "exit" it logs
 * `CRITICAL: [watchdog] ...`, records the exit (time and how many in a row,
 * for the escalating backoff), runs the graceful shutdown hook (capped at
 * 20s) and exits 1; systemd brings it back. A passing probe resets the
 * count of exits in a row. Twenty quiet minutes are logged once per spell.
 *
 * `noteInbound()` is called at the very top of the `messages.upsert`
 * handler: the earliest point an inbound message is visible to us.
 */
import { withTimeout } from "../with-timeout.js";
import {
  WATCHDOG_DEFER_RECHECK_MS,
  WATCHDOG_PROBE_INTERVAL_MS,
  WATCHDOG_PROBE_TIMEOUT_MS,
  WATCHDOG_SHUTDOWN_CAP_MS,
  decideWatchdog,
  type WatchdogExitRecord,
} from "./watchdog-rules.js";

export interface InboundWatchdogDeps {
  /** Resolves (with a short label) when the socket proved healthy; throws otherwise. */
  probe(): Promise<string | void>;
  /** Start times of sends still in flight. */
  pendingSendStarts(): readonly number[];
  /** The last watchdog exit and the run it ends, kept across restarts (a small file beside the log). */
  exitStore: { load(): WatchdogExitRecord | null; save(rec: WatchdogExitRecord): void };
  /**
   * The bot's graceful shutdown (index.ts: stop the scheduler, flush the
   * analysis buffers, close the driver), run before the exit and cut off
   * after `shutdownCapMs`.
   */
  shutdown?(): Promise<void>;
  shutdownCapMs?: number;
  now?(): number;
  exit?(code: number): void;
  log?(line: string): void;
  error?(line: string): void;
  intervalMs?: number;
  timeoutMs?: number;
}

export interface InboundWatchdogSnapshot {
  open: boolean;
  openedAt: number | null;
  lastInboundAt: number | null;
  consecutiveFailures: number;
  lastProbe: { ok: boolean; at: number; detail: string } | null;
}

export interface InboundWatchdog {
  opened(): void;
  closed(): void;
  noteInbound(): void;
  snapshot(): InboundWatchdogSnapshot;
  /** One log line: connection state, seconds since the last inbound, last probe. */
  summary(): string;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createInboundWatchdog(deps: InboundWatchdogDeps): InboundWatchdog {
  const now = deps.now ?? Date.now;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const log = deps.log ?? ((l: string) => console.log(l));
  const error = deps.error ?? ((l: string) => console.error(l));
  const intervalMs = deps.intervalMs ?? WATCHDOG_PROBE_INTERVAL_MS;
  const timeoutMs = deps.timeoutMs ?? WATCHDOG_PROBE_TIMEOUT_MS;
  const shutdownCapMs = deps.shutdownCapMs ?? WATCHDOG_SHUTDOWN_CAP_MS;
  /** The quiet spell already logged (its start), so it is logged once. */
  let silenceLoggedFor: number | null = null;

  let epoch = 0;
  let openedAt: number | null = null;
  let lastInboundAt: number | null = null;
  let failures = 0;
  let lastProbe: InboundWatchdogSnapshot["lastProbe"] = null;
  let deferringSince: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let exiting = false;

  function later(fn: () => void, ms: number): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, ms);
    (timer as { unref?: () => void }).unref?.();
  }

  function lastExit(): WatchdogExitRecord | null {
    try {
      const v = deps.exitStore.load();
      return v && Number.isFinite(v.atMs) && Number.isFinite(v.count) ? v : null;
    } catch {
      return null;
    }
  }

  function saveExit(rec: WatchdogExitRecord): void {
    try {
      deps.exitStore.save(rec);
    } catch (err) {
      error(`[watchdog] could not save the exit record: ${errorText(err)}`);
    }
  }

  async function shutdownThenExit(): Promise<void> {
    if (deps.shutdown) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const capped = new Promise<"cap">((resolve) => {
        timer = setTimeout(() => resolve("cap"), shutdownCapMs);
      });
      try {
        const outcome = await Promise.race([
          Promise.resolve()
            .then(() => deps.shutdown!())
            .then(() => "done" as const),
          capped,
        ]);
        if (outcome === "cap") {
          error(`[watchdog] the graceful shutdown did not finish within ${Math.round(shutdownCapMs / 1000)}s; exiting anyway`);
        }
      } catch (err) {
        error(`[watchdog] the graceful shutdown failed: ${errorText(err)}; exiting anyway`);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    exit(1);
  }

  function evaluate(myEpoch: number): void {
    if (myEpoch !== epoch || exiting) return;
    const t = now();
    let pending: readonly number[] = [];
    try {
      pending = deps.pendingSendStarts();
    } catch {
      pending = [];
    }
    const prev = lastExit();
    const d = decideWatchdog({
      now: t,
      openedAt,
      lastInboundAt,
      consecutiveFailures: failures,
      pendingSendStarts: pending,
      lastExit: prev,
      deferringSince,
    });
    if (d.silentForMs !== undefined) {
      const spell = t - d.silentForMs;
      if (silenceLoggedFor !== spell) {
        silenceLoggedFor = spell;
        log(`[watchdog] no inbound message for ${Math.round(d.silentForMs / 1000)}s on an open connection; logging only (it takes 2 failed probes to restart)`);
      }
    }
    if (d.action === "none") {
      deferringSince = null;
      later(() => void runProbe(myEpoch), intervalMs);
      return;
    }
    if (d.action === "defer") {
      deferringSince ??= t;
      log(`[watchdog] ${d.reason}; a send in flight, so exiting in ${WATCHDOG_DEFER_RECHECK_MS / 1000}s at the earliest`);
      later(() => evaluate(myEpoch), WATCHDOG_DEFER_RECHECK_MS);
      return;
    }
    if (d.action === "hold") {
      deferringSince = null;
      const n = prev?.count ?? 0;
      error(
        `CRITICAL: [watchdog] ${d.reason}, but the watchdog has restarted the bot ${n} time(s) in a row ` +
          `(last at ${prev ? new Date(prev.atMs).toISOString() : "?"}); only logging, so it never restarts in a loop. ` +
          "A passing probe resets the count.",
      );
      later(() => void runProbe(myEpoch), intervalMs);
      return;
    }
    exiting = true;
    if (timer) clearTimeout(timer);
    timer = null;
    const count = (prev?.count ?? 0) + 1;
    error(
      `CRITICAL: [watchdog] ${d.reason}. ${summary()}. Shutting down and exiting so systemd restarts the bot ` +
        `(same session, no re-pairing; watchdog exit ${count} in a row).`,
    );
    // Recorded first: a shutdown that hangs or crashes still counts.
    saveExit({ atMs: t, count });
    void shutdownThenExit();
  }

  async function runProbe(myEpoch: number): Promise<void> {
    if (myEpoch !== epoch || exiting) return;
    let ok = false;
    let detail = "";
    try {
      const label = await withTimeout(Promise.resolve().then(() => deps.probe()), timeoutMs, "watchdog probe");
      ok = true;
      detail = label || "ok";
    } catch (err) {
      detail = errorText(err);
    }
    if (myEpoch !== epoch) return; // the connection closed while we waited
    lastProbe = { ok, at: now(), detail };
    if (ok) {
      failures = 0;
      const prev = lastExit();
      if (prev && prev.count > 0) {
        saveExit({ atMs: prev.atMs, count: 0 });
        log(`[watchdog] probe passed; the count of watchdog restarts in a row (${prev.count}) is reset`);
      }
    } else {
      failures++;
      error(`[watchdog] health probe failed (${failures} in a row): ${detail}`);
    }
    evaluate(myEpoch);
  }

  function summary(): string {
    const t = now();
    const ago = (at: number) => `${Math.max(0, Math.round((t - at) / 1000))}s ago`;
    const probe = !lastProbe
      ? "none"
      : lastProbe.ok
        ? `ok (${lastProbe.detail}) ${ago(lastProbe.at)}`
        : `FAILED (${lastProbe.detail}) ${ago(lastProbe.at)}, ${failures} in a row`;
    return (
      `[watchdog] connection=${openedAt !== null ? "open" : "closed"} ` +
      `lastInbound=${lastInboundAt === null ? "never" : ago(lastInboundAt)} probe=${probe}`
    );
  }

  return {
    opened() {
      epoch++;
      openedAt = now();
      failures = 0;
      deferringSince = null;
      const mine = epoch;
      later(() => void runProbe(mine), intervalMs);
    },
    closed() {
      epoch++;
      openedAt = null;
      failures = 0;
      deferringSince = null;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    noteInbound() {
      lastInboundAt = now();
      silenceLoggedFor = null;
    },
    snapshot() {
      return { open: openedAt !== null, openedAt, lastInboundAt, consecutiveFailures: failures, lastProbe };
    },
    summary,
  };
}
