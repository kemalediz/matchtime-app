/**
 * The scan window and the state file that carries it between runs.
 *
 * Rules (T604):
 *  - `--since <ISO>` wins and is not capped (a deliberate look-back).
 *  - Otherwise the window starts where the last run ended, capped at
 *    `capMs` (6 hours) so a scanner that was off overnight does not
 *    replay a whole day.
 *  - The first run, with no state, looks back `firstRunMs` (60 minutes).
 *
 * A DM is only judged once its reply grace has passed, so DMs are judged
 * over [from - grace, to - grace): consecutive runs judge each DM exactly
 * once, and the last few minutes wait for the next run.
 */

export const DEFAULT_CAP_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_FIRST_RUN_MS = 60 * 60 * 1000;

export interface ScanState {
  /** ISO end of the last completed run's window. */
  lastRunTo?: string;
  /** Ongoing findings already reported ("code:id" -> ISO), so a stall prints once a day. */
  reported?: Record<string, string>;
}

export interface WindowInput {
  now: Date;
  since?: string | null;
  state?: ScanState | null;
  capMs?: number;
  firstRunMs?: number;
}

export function computeWindow(input: WindowInput): { from: Date; to: Date; basis: "since" | "state" | "state-capped" | "first-run" } {
  const to = input.now;
  const cap = input.capMs ?? DEFAULT_CAP_MS;
  const first = input.firstRunMs ?? DEFAULT_FIRST_RUN_MS;
  if (input.since) {
    const from = new Date(input.since);
    if (Number.isNaN(from.getTime())) throw new Error(`--since is not a date: ${input.since}`);
    if (from.getTime() >= to.getTime()) throw new Error(`--since ${input.since} is not before now`);
    return { from, to, basis: "since" };
  }
  const last = input.state?.lastRunTo ? new Date(input.state.lastRunTo) : null;
  if (last && !Number.isNaN(last.getTime()) && last.getTime() < to.getTime()) {
    const floor = to.getTime() - cap;
    if (last.getTime() < floor) return { from: new Date(floor), to, basis: "state-capped" };
    return { from: last, to, basis: "state" };
  }
  return { from: new Date(to.getTime() - first), to, basis: "first-run" };
}

/** The range in which an inbound DM is judged: its reply grace must have passed. */
export function dmJudgeRange(window: { from: Date; to: Date }, graceMs: number): { from: Date; to: Date } {
  return {
    from: new Date(window.from.getTime() - graceMs),
    to: new Date(window.to.getTime() - graceMs),
  };
}

/** Parses the state file's JSON; anything unreadable is treated as no state. */
export function parseState(raw: string | null | undefined): ScanState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === "object" && typeof (v as ScanState).lastRunTo === "string") {
      const r = (v as ScanState).reported;
      return { lastRunTo: (v as ScanState).lastRunTo, ...(r && typeof r === "object" ? { reported: r } : {}) };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/**
 * The state to save after a run. The window only moves on when EVERY source
 * read OK: a source that failed is read again next run over the same span
 * (capped at 6 hours), so nothing it held is skipped. The reported map is
 * saved either way.
 */
export function nextState(
  prev: ScanState | null,
  window: { to: Date },
  sources: { ok: boolean }[],
  reported: Record<string, string>,
): ScanState {
  const allOk = sources.every((s) => s.ok);
  const lastRunTo = allOk ? window.to.toISOString() : prev?.lastRunTo;
  return { ...(lastRunTo ? { lastRunTo } : {}), reported };
}
