/**
 * Batched e2e runs and the free-memory floor.
 *
 * Owner's decision (4 Dec 2026): web e2e runs a few spec files at a time,
 * each batch on a FRESH server and a fresh embedded Postgres, both killed
 * by pid when the batch ends, and a batch stops the moment the machine's
 * free memory drops under 8 GB. One server serving the whole web folder
 * is what grew to 12 GB.
 *
 *   npm run test:e2e:web                         every web spec, 8 files a batch
 *   npm run test:e2e:web -- --size 4             4 a batch
 *   npm run test:e2e:web -- --start 6            resume from batch 6
 *   npm run test:e2e:web -- --start 2 --end 2    just batch 2
 *   tsx e2e/run.ts --batch web/play              the specs a filter selects, batched
 *   tsx e2e/run.ts --batch api web -- --grep pay several folders, flags to every batch
 *
 * Playwright's flags go after `--` (npm needs its own `--` first:
 * `npm run test:e2e:web -- -- --grep pay`).
 *
 * The pure half lives here; run.ts does the processes.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

export const DEFAULT_BATCH_SIZE = 8;
export const MIN_FREE_GB_ENV = "MT_E2E_MIN_FREE_GB";
export const DEFAULT_MIN_FREE_GB = 8;
/** Escape hatch for the whole-web-folder refusal in an unbatched run. */
export const UNBATCHED_ENV = "MT_E2E_UNBATCHED";

const GB = 1024 ** 3;

/** Spec files grouped by folder, each folder in name order, cut into
 *  chunks of `size`. A batch never spans two folders. Files `isolate`
 *  picks (the web specs that need the dev server) go in batches of their
 *  own after the rest of their folder, so no batch mixes the two servers. */
export function planBatches(files: string[], size: number, isolate: (file: string) => boolean = () => false): string[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error(`e2e: batch size must be a whole number of at least 1, got ${size}`);
  const byDir = new Map<string, string[]>();
  for (const f of files) {
    const dir = path.posix.dirname(f);
    byDir.set(dir, [...(byDir.get(dir) ?? []), f]);
  }
  const batches: string[][] = [];
  const chunk = (list: string[]) => {
    for (let i = 0; i < list.length; i += size) batches.push(list.slice(i, i + size));
  };
  for (const dir of [...byDir.keys()].sort()) {
    const list = byDir.get(dir)!.sort();
    chunk(list.filter((f) => !isolate(f)));
    chunk(list.filter(isolate));
  }
  return batches;
}

/** Every `*.spec.ts` under e2e/<dir> (or that one spec file), as Playwright
 *  filters relative to e2e/. */
export function listSpecFiles(e2eRoot: string, dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    if (!statSync(abs).isDirectory()) {
      if (abs.endsWith(".spec.ts")) out.push(path.relative(e2eRoot, abs).split(path.sep).join("/"));
      return;
    }
    for (const name of readdirSync(abs)) {
      const p = path.join(abs, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".spec.ts")) out.push(path.relative(e2eRoot, p).split(path.sep).join("/"));
    }
  };
  for (const d of dirs) walk(path.join(e2eRoot, d));
  return out;
}

export interface BatchArgs {
  dirs: string[];
  size: number;
  /** 1-based batch to start from (resume after a stop). */
  start: number;
  /** 1-based last batch to run, inclusive; null for the last one. */
  end: number | null;
  /** Flags forwarded to every batch's `playwright test`. */
  passthrough: string[];
}

const normDir = (d: string) => d.replace(/\\/g, "/").replace(/^e2e\//, "").replace(/\/+$/, "");

/**
 * `<paths...> [--size n] [--start n] [--end n] [-- <playwright flags>]`.
 * Playwright's flags go after `--` only: guessing whether the word after a
 * flag is its value let `--headed web` swallow the folder.
 */
export function parseBatchArgs(argv: string[]): BatchArgs {
  const dirs: string[] = [];
  let size = DEFAULT_BATCH_SIZE;
  let start = 1;
  let end: number | null = null;
  const dd = argv.indexOf("--");
  const own = dd === -1 ? argv : argv.slice(0, dd);
  const passthrough = dd === -1 ? [] : argv.slice(dd + 1);
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a === "--size" || a === "--start" || a === "--end") {
      const n = Number(own[++i]);
      if (!Number.isInteger(n) || n < 1) throw new Error(`e2e: ${a} needs a whole number of at least 1`);
      if (a === "--size") size = n;
      else if (a === "--start") start = n;
      else end = n;
    } else if (a.startsWith("-")) {
      throw new Error(
        `e2e: ${a} is not a batch option (--size, --start, --end). Playwright's flags go after --, ` +
          `e.g. \`tsx e2e/run.ts --batch web -- --grep pay\` (\`npm run test:e2e:web -- -- --grep pay\`).`,
      );
    } else {
      dirs.push(normDir(a));
    }
  }
  if (dirs.length === 0) throw new Error("e2e: --batch needs at least one spec folder, e.g. `--batch web`");
  if (end !== null && end < start) throw new Error(`e2e: --end ${end} is before --start ${start}`);
  return { dirs, size, start, end, passthrough };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A Playwright filter that selects exactly this spec and nothing that
 *  merely contains its path (`web/pay` would also pick `web/payment-*`). */
export function exactSpecFilter(rel: string): string {
  return `e2e/${escapeRegExp(rel)}$`;
}

/** One batch's `playwright test` arguments: its files named exactly, the
 *  forwarded flags, and `--pass-with-no-tests`, so a `--grep` that matches
 *  nothing in this batch is not reported as a failed batch. */
export function batchPlaywrightArgs(files: string[], passthrough: string[]): string[] {
  const args = [...files.map(exactSpecFilter), ...passthrough];
  if (!args.includes("--pass-with-no-tests")) args.push("--pass-with-no-tests");
  return args;
}

export function minFreeBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env[MIN_FREE_GB_ENV];
  if (raw === undefined || raw === "") return DEFAULT_MIN_FREE_GB * GB;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`e2e: ${MIN_FREE_GB_ENV}="${raw}" is not a number of GB`);
  return n * GB;
}

export const fmtGb = (bytes: number) => `${(bytes / GB).toFixed(1)} GB`;

export function memoryVerdict(freeBytes: number, floorBytes: number): { ok: true } | { ok: false; message: string } {
  if (freeBytes >= floorBytes) return { ok: true };
  return {
    ok: false,
    message:
      `e2e: STOPPED: free system memory is ${fmtGb(freeBytes)}, under the ${fmtGb(floorBytes)} floor.\n` +
      `  Other sessions on this machine need that memory, so the run stops rather than starve them.\n` +
      `  Free some memory and resume with --start <batch>, or set ${MIN_FREE_GB_ENV} to change the floor.`,
  };
}

export type PartStatus = "passed" | "failed" | "stopped" | "errored" | "not run";

export interface PartOutcome {
  label: string;
  status: PartStatus;
  /** Playwright's exit code, for a failed part. */
  code?: number;
  /** Why a part stopped or errored, one line. */
  detail?: string;
}

const STATUS_TEXT: Record<PartStatus, (o: PartOutcome) => string> = {
  passed: () => "passed",
  failed: (o) => `FAILED (exit ${o.code ?? 1})`,
  stopped: () => "STOPPED",
  errored: () => "ERRORED",
  "not run": () => "not run",
};

/**
 * The end-of-run summary of a batched or full-suite run: every part, the
 * ones a memory stop or an error never reached included, so a run that
 * stopped halfway still says what passed, what failed and where to resume.
 */
export function formatRunSummary(title: string, outcomes: PartOutcome[], hint?: string): string {
  const texts = outcomes.map((o) => STATUS_TEXT[o.status](o));
  const width = Math.max(0, ...texts.map((t) => t.length));
  const lines = outcomes.map((o, i) => `  ${texts[i].padEnd(width)}  ${o.label}${o.detail ? `  (${o.detail})` : ""}`);
  const count = (s: PartStatus) => outcomes.filter((o) => o.status === s).length;
  const rest = (["failed", "stopped", "errored", "not run"] as const).filter((s) => count(s) > 0).map((s) => `${count(s)} ${s}`);
  const tally = `${count("passed")}/${outcomes.length} passed${rest.length ? `, ${rest.join(", ")}` : ""}.`;
  return [`[e2e] ${title} summary:`, ...lines, `[e2e] ${title}: ${tally}${hint ? ` ${hint}` : ""}`].join("\n");
}
