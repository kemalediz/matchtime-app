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
import { exactSpecFilter, listSpecFiles } from "./batches";

export { exactSpecFilter };

/** playwright.config.ts's testMatch. */
const TEST_MATCH = /(api|web|sim|rehearsal)\/.*\.spec\.ts/;

/** Playwright flags that take a separate value (`--grep pay`, `-j 1`). */
const VALUE_FLAGS = new Set([
  "--grep",
  "-g",
  "--grep-invert",
  "--project",
  "--reporter",
  "--workers",
  "-j",
  "--timeout",
  "--retries",
  "--repeat-each",
  "--max-failures",
  "--output",
  "--config",
  "-c",
  "--shard",
  "--global-timeout",
  "--trace",
  "--tsconfig",
  "--browser",
]);

export function splitPlaywrightArgs(argv: string[]): { filters: string[]; flags: string[] } {
  const filters: string[] = [];
  const flags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("-")) filters.push(a);
    else {
      flags.push(a);
      if (VALUE_FLAGS.has(a) && i + 1 < argv.length) flags.push(argv[++i]);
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
 * An unbatched run that resolves to more web specs than one batch holds is
 * refused: that is the one-server-for-all-of-web shape that grew to 12 GB,
 * and no spelling of the filter (`web`, `e2e/web`, `eb/`, `web/p`, `.`)
 * gets around it, because the count is of resolved files.
 */
export function unbatchedWebRefusal(resolved: string[], batchSize: number): string | null {
  const web = resolved.filter((f) => f.startsWith("web/")).length;
  if (web <= batchSize) return null;
  return (
    `e2e: REFUSING to run ${web} web specs on one server (more than a batch of ${batchSize}). ` +
    `Web specs run in batches, a fresh server each:\n  npm run test:e2e:web\n` +
    `  npm run test:e2e:web -- web/play      (just the specs a filter selects, batched)`
  );
}

/** `--batch` paths: a folder or spec file that exists is listed; anything
 *  else is a Playwright-style filter over every spec. */
export function resolveBatchPaths(e2eRoot: string, paths: string[]): string[] {
  const out = new Set<string>();
  let all: string[] | null = null;
  for (const p of paths) {
    const hits = existsSync(path.join(e2eRoot, p))
      ? listSpecFiles(e2eRoot, [p])
      : selectSpecs(e2eRoot, (all ??= allSpecFiles(e2eRoot)), [p]);
    if (hits.length === 0) throw new Error(`e2e: --batch ${p} selects no spec file`);
    for (const h of hits) out.add(h);
  }
  return [...out];
}
