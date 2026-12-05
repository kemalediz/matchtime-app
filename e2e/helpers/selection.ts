/**
 * What a run will actually execute, resolved BEFORE its server is chosen.
 *
 * Playwright reads each positional argument as a regular expression
 * (case-insensitive) and matches it against the spec's absolute path, and
 * on Windows against its file URL too. So `web/play` selects every
 * `web/play-*.spec.ts`, `play-signup` among them, and `web` also selects
 * `api/cloud-webhook.spec.ts`. The server, and the whole-web-folder
 * refusal, are decided from the files this resolves to, never from how
 * the argument was spelled (review of e6b68ef1).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DEV_BATCH_SIZE_ENV, batchPlaywrightArgs, exactSpecFilter, listSpecFiles, planBatches, shellWord } from "./batches";

export { exactSpecFilter };

/** playwright.config.ts's testMatch. */
const TEST_MATCH = /(api|web|sim|rehearsal)\/.*\.spec\.ts/;

type FlagValue = { kind: "required" | "optional" | "variadic"; choices?: readonly string[] };

/**
 * Every `playwright test` option that takes a value, as Playwright 1.60
 * declares them (node_modules/playwright/lib/program.js, testOptions;
 * selection.test.ts fails if the two drift apart). A value flag missing
 * here once let `-u changed` read "changed" as a spec filter. Commander's
 * rules: a required value is the next word; an optional one is the next
 * word unless it starts with "-" (for a flag with choices, only when it is
 * one of them; any other word is then the filter it looks like); a
 * variadic one is every word up to the next flag.
 */
export const PLAYWRIGHT_VALUE_FLAGS: ReadonlyMap<string, FlagValue> = new Map<string, FlagValue>([
  ["--browser", { kind: "required" }],
  ["-c", { kind: "required" }],
  ["--config", { kind: "required" }],
  ["--debug", { kind: "optional", choices: ["inspector", "cli"] }],
  ["--global-timeout", { kind: "required" }],
  ["-g", { kind: "required" }],
  ["--grep", { kind: "required" }],
  ["--grep-invert", { kind: "required" }],
  ["--max-failures", { kind: "required" }],
  ["--output", { kind: "required" }],
  ["--only-changed", { kind: "optional" }],
  ["--project", { kind: "variadic" }],
  ["--repeat-each", { kind: "required" }],
  ["--reporter", { kind: "required" }],
  ["--retries", { kind: "required" }],
  ["--run-agents", { kind: "required" }],
  ["--shard", { kind: "required" }],
  ["--test-list", { kind: "required" }],
  ["--test-list-invert", { kind: "required" }],
  ["--timeout", { kind: "required" }],
  ["--trace", { kind: "required" }],
  ["--tsconfig", { kind: "required" }],
  ["--ui-host", { kind: "required" }],
  ["--ui-port", { kind: "required" }],
  ["-u", { kind: "optional", choices: ["all", "changed", "missing", "none"] }],
  ["--update-snapshots", { kind: "optional", choices: ["all", "changed", "missing", "none"] }],
  ["--update-source-method", { kind: "required" }],
  ["-j", { kind: "required" }],
  ["--workers", { kind: "required" }],
]);

/** Positional words are spec filters; everything after `--` is a filter too. */
export function splitPlaywrightArgs(argv: string[]): { filters: string[]; flags: string[] } {
  const filters: string[] = [];
  const flags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      filters.push(...argv.slice(i + 1));
      break;
    }
    if (!a.startsWith("-")) {
      filters.push(a);
      continue;
    }
    flags.push(a);
    const spec = PLAYWRIGHT_VALUE_FLAGS.get(a);
    if (!spec) continue;
    const next = argv[i + 1];
    if (spec.kind === "required") {
      if (next !== undefined) flags.push(argv[++i]);
    } else if (spec.kind === "optional") {
      if (next !== undefined && !next.startsWith("-") && (!spec.choices || spec.choices.includes(next))) flags.push(argv[++i]);
    } else {
      while (argv[i + 1] !== undefined && !argv[i + 1].startsWith("-")) flags.push(argv[++i]);
    }
  }
  return { filters, flags };
}

/** Every spec Playwright would collect, relative to e2e/, forward slashes. */
export function allSpecFiles(e2eRoot: string): string[] {
  return listSpecFiles(e2eRoot, ["."])
    .map((f) => f.replace(/^\.\//, ""))
    .filter((f) => TEST_MATCH.test(f));
}

/** Playwright's `forceRegExp`, then its file matcher, on one path. */
function playwrightMatches(filter: string, abs: string): boolean {
  const file = /^(.*?):(\d+):?(\d+)?$/.exec(filter)?.[1] ?? filter;
  const m = /^\/(.*)\/([gi]*)$/.exec(file);
  const re = m ? new RegExp(m[1], m[2].replace("g", "")) : new RegExp(file, "i");
  return re.test(abs) || re.test(pathToFileURL(abs).href);
}

/** The specs a set of Playwright file filters selects. */
export function selectSpecs(e2eRoot: string, specs: string[], filters: string[]): string[] {
  return specs.filter((rel) => {
    const abs = path.join(e2eRoot, ...rel.split("/"));
    return filters.some((f) => playwrightMatches(f, abs));
  });
}

/**
 * The specs the filters select, refusing any filter that selects none: a
 * word that is really a flag's value (`-u changed`), or a typo, must stop
 * the run, never quietly widen or empty it.
 */
export function resolveFilters(e2eRoot: string, specs: string[], filters: string[]): string[] {
  const dead = filters.filter((f) => selectSpecs(e2eRoot, specs, [f]).length === 0);
  if (dead.length) {
    throw new Error(
      `e2e: REFUSING: ${dead.map((f) => `"${f}"`).join(", ")} ${dead.length === 1 ? "matches" : "match"} no spec file.\n` +
        `  Each word that is not a flag is read as a spec filter. If it is a flag's value, put it straight after ` +
        `that flag (\`-u changed\`, \`--grep pay\`), or use the --flag=value form.`,
    );
  }
  return selectSpecs(e2eRoot, specs, filters);
}

/**
 * The flags a batched or full-suite run forwards to every part, checked:
 *   - `--last-failed` reads the last run's record from ONE output folder,
 *     and every part has its own, so it would re-run the wrong thing;
 *   - in batch mode a word after `--` is a filter Playwright adds to every
 *     batch's exact file list, which puts other specs on that batch's server.
 */
export function forwardedFlagsProblem(flags: string[], mode: "batch" | "full"): string | null {
  const { filters, flags: own } = splitPlaywrightArgs(flags);
  const interactive = interactiveIn(own);
  if (interactive.length) {
    return (
      `e2e: REFUSING ${interactive.join(", ")} in ${mode === "batch" ? "a batched" : "the full-suite"} run: every part would open its own ` +
      `interactive session. Open a handful of specs instead: \`npm run test:e2e:ui -- web/pay.spec.ts\`.`
    );
  }
  if (own.includes("--last-failed")) {
    return (
      `e2e: REFUSING --last-failed in ${mode === "batch" ? "a batched" : "the full-suite"} run: each part has its own ` +
      `output folder, so there is no single last run to read.\n  Re-run the failed part instead (the summary names it), ` +
      `or run --last-failed on a filtered run: \`npm run test:e2e -- web/pay.spec.ts --last-failed\`.`
    );
  }
  if (mode === "batch" && filters.length) {
    return (
      `e2e: REFUSING ${filters.map((f) => `"${f}"`).join(", ")} after -- in a batched run: Playwright would add ` +
      `${filters.length === 1 ? "that filter" : "those filters"} to every batch. Name spec paths before --: ` +
      `\`tsx e2e/run.ts --batch web/play api -- --grep pay\`.`
    );
  }
  return null;
}

/** Where a batched or full-suite run's parts write, unless --output says. */
export const PART_OUTPUT_BASE = ".e2e/test-results";

/** A folder name from a part's label: `web batch 3/12` → `web-batch-3-of-12`. */
const partSlug = (label: string) =>
  label
    .replace(/\//g, " of ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-of$/, "");

/** A part's flags with its own output folder: `<--output or .e2e/test-results>/<part>`,
 *  so one part's artifacts and last-run record never overwrite another's. */
export function withPartOutputDir(flags: string[], label: string): string[] {
  let base = PART_OUTPUT_BASE;
  const out: string[] = [];
  for (let i = 0; i < flags.length; i++) {
    const a = flags[i];
    if (a === "--output" && i + 1 < flags.length) base = flags[++i];
    else if (a.startsWith("--output=")) base = a.slice("--output=".length);
    else out.push(a);
  }
  return [...out, "--output", `${base.replace(/[\\/]+$/, "")}/${partSlug(label)}`];
}

/**
 * An unbatched run that resolves to more web specs than one batch holds is
 * refused: that is the one-server-for-all-of-web shape that grew to 12 GB,
 * and no spelling of the filter (`web`, `e2e/web`, `eb/`, `web/p`, `.`)
 * gets around it, because the count is of resolved files.
 */
export function unbatchedWebRefusal(resolved: string[], batchSize: number, filters: string[] = [], flags: string[] = []): string | null {
  const web = resolved.filter((f) => f.startsWith("web/")).length;
  if (web <= batchSize) return null;
  // `npm run test:e2e:web -- <filter>` would add the filter to `--batch web`,
  // which runs every web spec; the filter alone goes straight to --batch,
  // and the run's Playwright flags follow `--`.
  const batched = ["npx", "tsx", "e2e/run.ts", "--batch", ...(filters.length ? filters : ["web/play"]), ...(flags.length ? ["--", ...flags] : [])]
    .map(shellWord)
    .join(" ");
  return (
    `e2e: REFUSING to run ${web} web specs on one server (more than a batch of ${batchSize}). ` +
    `Web specs run in batches, a fresh server each:\n  npm run test:e2e:web                  (every web spec)\n` +
    `  ${batched}      (just the specs ${filters.length ? "this filter selects" : "a filter selects"}, batched)`
  );
}

/**
 * The same refusal for the specs that need `next dev` (NEEDS_DEV_SERVER):
 * the dev server grows to several GB over a batch, so their batches are
 * smaller (helpers/batches.ts DEFAULT_DEV_BATCH_SIZE), and an unbatched run
 * that selects more of them than one dev batch holds is refused too.
 */
export function unbatchedDevRefusal(
  resolved: string[],
  devBatchSize: number,
  isDev: (file: string) => boolean,
  filters: string[] = [],
  flags: string[] = [],
): string | null {
  const dev = resolved.filter((f) => f.startsWith("web/") && isDev(f)).length;
  if (dev <= devBatchSize) return null;
  const batched = ["npx", "tsx", "e2e/run.ts", "--batch", ...(filters.length ? filters : ["web/play"]), ...(flags.length ? ["--", ...flags] : [])]
    .map(shellWord)
    .join(" ");
  return (
    `e2e: REFUSING to run ${dev} web specs that need the dev server on one next dev server ` +
    `(more than a dev batch of ${devBatchSize}; next dev grows to several GB). Batch them:\n` +
    `  ${batched}\n` +
    `  (${DEV_BATCH_SIZE_ENV} or --dev-size changes the dev batch size.)`
  );
}

/** Flags that open an interactive session (the UI, the inspector). */
const INTERACTIVE_FLAGS = ["--ui", "--ui-host", "--ui-port", "--debug"];

const interactiveIn = (flags: string[]) =>
  [...new Set(flags.map((f) => f.split("=")[0]).filter((f) => INTERACTIVE_FLAGS.includes(f)))];

/**
 * An interactive run serves every spec it selects from one next dev server,
 * so with no filter it is the whole suite on one server, the 10 to 12 GB
 * shape. Refused; name the specs to open.
 */
export function interactiveFlagsProblem(flags: string[], filters: string[]): string | null {
  const found = interactiveIn(flags);
  if (!found.length || filters.length) return null;
  const ui = found.some((f) => f.startsWith("--ui"));
  return (
    `e2e: REFUSING ${found.join(", ")} without a spec filter: an interactive run serves every spec it selects ` +
    `from one next dev server, and with no filter that is the whole suite.\n` +
    (ui
      ? `  npm run test:e2e:ui needs a spec filter after --, e.g. \`npm run test:e2e:ui -- web/pay\` ` +
        `(every spec whose path matches web/pay) or \`npm run test:e2e:ui -- web/pay.spec.ts\` (one file).`
      : `  Name the specs to debug, e.g. \`npm run test:e2e -- web/pay.spec.ts --debug\`.`)
  );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A Playwright filter that selects every spec under e2e/<dir>/ and nothing else. */
export function folderFilter(dir: string): string {
  return `e2e/${escapeRe(dir)}/`;
}

/** One part of the full suite: a whole folder on one server, or one web batch. */
export interface SuitePart {
  kind: "folder" | "web-batch";
  label: string;
  /** The top-level folder, for a folder run. */
  dir?: string;
  files: string[];
}

/**
 * The unscoped `npm run test:e2e`, made safe (coordinator's decision, 4 Dec
 * 2026): one server for everything put the web specs on `next dev`, which is
 * what used 10 to 12 GB. So every top-level folder but web/ runs on its own
 * server, one folder per run (api/, rehearsal/, sim/: next dev, as before),
 * and web/ runs in the same batches as `npm run test:e2e:web` (same order,
 * same numbering, NEEDS_DEV_SERVER specs last in batches of
 * `devBatchSize`), each part with a fresh server and Postgres.
 */
export function planFullSuite(
  specs: string[],
  batchSize: number,
  isolate: (file: string) => boolean,
  devBatchSize: number = batchSize,
): SuitePart[] {
  const top = (f: string) => f.split("/")[0];
  const dirs = [...new Set(specs.map(top))].filter((d) => d !== "web").sort();
  const parts: SuitePart[] = dirs.map((dir) => ({
    kind: "folder",
    label: `${dir}/`,
    dir,
    files: specs.filter((f) => top(f) === dir).sort(),
  }));
  const web = planBatches(specs.filter((f) => top(f) === "web"), batchSize, isolate, devBatchSize);
  web.forEach((files, i) => parts.push({ kind: "web-batch", label: `web batch ${i + 1}/${web.length}`, files }));
  return parts;
}

/** A part's `playwright test` arguments, with the run's flags forwarded. */
export function partPlaywrightArgs(part: SuitePart, flags: string[]): string[] {
  if (part.kind === "web-batch") return batchPlaywrightArgs(part.files, flags);
  const args = [folderFilter(part.dir!), ...flags];
  if (!args.includes("--pass-with-no-tests")) args.push("--pass-with-no-tests");
  return args;
}

/** `--batch` paths: a folder or spec file that exists is listed; anything
 *  else is a Playwright-style filter over every spec. Files come back named
 *  as they are on disk, however the path was typed (Windows paths ignore
 *  case, and the server choice and batch folders compare names). */
export function resolveBatchPaths(e2eRoot: string, paths: string[]): string[] {
  const out = new Set<string>();
  const all = allSpecFiles(e2eRoot);
  const real = new Map(all.map((f) => [f.toLowerCase(), f] as const));
  for (const p of paths) {
    const hits = existsSync(path.join(e2eRoot, p))
      ? listSpecFiles(e2eRoot, [p]).map((f) => real.get(f.toLowerCase()) ?? f)
      : selectSpecs(e2eRoot, all, [p]);
    if (hits.length === 0) throw new Error(`e2e: --batch ${p} selects no spec file`);
    for (const h of hits) out.add(h);
  }
  return [...out];
}

/**
 * For each full-suite part, the command that runs it again (`rerun`) and the
 * commands that carry on from it after a stop (`resume`), with the run's
 * forwarded flags. Web batch k of the full suite is batch k of
 * `npm run test:e2e:web` (same plan, same numbering): every web command
 * names the run's dev-server batch size, so a shell with another
 * MT_E2E_DEV_BATCH_SIZE resumes the same batches.
 */
export function fullSuiteCommands(parts: SuitePart[], flags: string[], devBatchSize: number): Array<{ rerun: string; resume: string }> {
  const fl = flags.map(shellWord);
  const folderCmd = (dir: string) => ["npm run test:e2e --", shellWord(`e2e/${dir}/`), ...fl].join(" ");
  const webCmd = (range: string[]) => {
    const words = ["npm run test:e2e:web", "--", "--dev-size", String(devBatchSize), ...range];
    if (fl.length) words.push("--", ...fl);
    return words.join(" ");
  };
  let k = 0;
  return parts.map((part, i) => {
    if (part.kind === "folder") {
      const later = parts
        .slice(i)
        .filter((p) => p.kind === "folder")
        .map((p) => folderCmd(p.dir!));
      const hasWeb = parts.some((p) => p.kind === "web-batch");
      return { rerun: folderCmd(part.dir!), resume: [...later, ...(hasWeb ? [webCmd([])] : [])].join(", ") };
    }
    k += 1;
    return { rerun: webCmd(["--start", String(k), "--end", String(k)]), resume: webCmd(["--start", String(k)]) };
  });
}
