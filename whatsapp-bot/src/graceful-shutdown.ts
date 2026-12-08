/**
 * The graceful shutdown an inbound-watchdog exit runs before
 * process.exit(1) (review of 94c8ec79). Built in index.ts, which owns the
 * scheduler, the timers, the analysis buffers and the driver, and handed to
 * the Baileys driver's watchdog through `setWatchdogShutdown`, so the
 * watchdog never duplicates any of it.
 *
 * In order, each step guarded so a failure does not skip the rest:
 *   1. stop the scheduler: a tick waiting for the DM slot releases its claims;
 *   2. stop the flush and org-refresh timers;
 *   3. flush the smart-analysis buffers to the server, within a budget, so
 *      a buffered bare IN/OUT is analysed rather than lost with the process;
 *   4. close the driver (`driver.close()` also flushes the contacts writer).
 * The watchdog caps the whole thing at 20s, then exits 1 regardless.
 */
export interface ShutdownSteps {
  stopScheduler(): void;
  stopTimers(): void;
  flushBuffers(budgetMs: number): Promise<unknown>;
  closeDriver(): Promise<void>;
  log?(line: string): void;
  error?(line: string): void;
}

export const SHUTDOWN_FLUSH_BUDGET_MS = 12_000;

export function makeGracefulShutdown(
  steps: ShutdownSteps,
  opts: { flushBudgetMs?: number } = {},
): () => Promise<void> {
  const log = steps.log ?? ((l: string) => console.log(l));
  const error = steps.error ?? ((l: string) => console.error(l));
  const budget = opts.flushBudgetMs ?? SHUTDOWN_FLUSH_BUDGET_MS;
  async function step(name: string, fn: () => unknown): Promise<void> {
    try {
      await fn();
    } catch (err) {
      error(`[shutdown] ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return async () => {
    log("[shutdown] graceful shutdown: scheduler, timers, analysis buffers, driver");
    await step("stopScheduler", () => steps.stopScheduler());
    await step("stopTimers", () => steps.stopTimers());
    await step("flushBuffers", () => steps.flushBuffers(budget));
    await step("closeDriver", () => steps.closeDriver());
    log("[shutdown] done");
  };
}

let watchdogShutdown: (() => Promise<void>) | null = null;

/** index.ts registers its shutdown here; null clears it (tests). */
export function setWatchdogShutdown(fn: (() => Promise<void>) | null): void {
  watchdogShutdown = fn;
}

/** What the watchdog calls before it exits. Resolves at once when nothing is registered. */
export async function runWatchdogShutdown(): Promise<void> {
  if (watchdogShutdown) await watchdogShutdown();
}
