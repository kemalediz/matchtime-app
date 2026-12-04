/**
 * Which Next server the e2e suite runs against.
 *
 * WEB SPECS: a PRODUCTION BUILD (`next build`, then `next start`). Owner's
 * decision, 4 Dec 2026: `next dev` grew past 10 to 12 GB on Windows
 * during the web specs and starved every other session on the machine,
 * and `NODE_OPTIONS=--max-old-space-size` did not hold it (the dev
 * server's memory is mostly the bundler's, outside the V8 heap).
 *
 * api/ and sim/ keep `next dev`, and so do the web specs on
 * NEEDS_DEV_SERVER below (the production server refuses a test stub they
 * need). `serverModeForRun` is the one rule; `MT_E2E_SERVER=dev|prod`
 * overrides it for everything but NEEDS_DEV_SERVER.
 *
 * The production build goes to its own folder, `.e2e/next`, never `.next`,
 * so a run cannot clobber a developer's own build or dev cache. next.config.ts
 * reads `MT_E2E_DIST_DIR` for that and for nothing else; unset (every real
 * deploy), the config is exactly what it was.
 *
 * The build is made ONCE and reused while its inputs are unchanged: the
 * fingerprint covers the source tree and the full env the build saw
 * (`NEXT_PUBLIC_*` values are inlined at build time, and a statically
 * rendered page captures whatever it read then). Server code reads every
 * other variable at request time, so the stubbed-LLM settings
 * (`MT_TEST_*_STUB_FILE`, the empty `ANTHROPIC_API_KEY`) still come from
 * the server's runtime env, which is the same `buildTestEnv()` overlay.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SERVER_MODE_ENV = "MT_E2E_SERVER";
export type ServerMode = "prod" | "dev";

/** The folder next.config.ts builds into when the harness asks. Relative
 *  to the repo root (Next refuses a distDir outside the project), and
 *  inside the gitignored `.e2e/`. */
export const E2E_DIST_DIR_ENV = "MT_E2E_DIST_DIR";
export const E2E_DIST_DIR = ".e2e/next";

/** `MT_E2E_FORCE_BUILD=1` rebuilds even when the stamp says current. */
export const FORCE_BUILD_ENV = "MT_E2E_FORCE_BUILD";

/**
 * WEB SPECS THAT STAY ON THE DEV SERVER, in one place.
 *
 * Why: `next start` runs with NODE_ENV=production, and
 * `stubSeamAllowed()` (src/lib/pipeline/who-is-who.ts) refuses the
 * who-is-who person-picker stub under production. So on the production
 * server `personPickerFor` would call the real model, with the suite's
 * empty key, for any name a message quotes. Product code is not changed
 * for the harness, so these specs run on `next dev`, in their own batch,
 * with the same memory floor and per-batch cleanup as every other batch.
 *
 * Which: every web spec that reaches `/api/whatsapp/analyze`,
 * `/api/whatsapp/dm-reply` or `/api/whatsapp/admin-group` (directly,
 * through `postAnalyze`, through the sim worlds, or by feeding the monthly
 * reader's legacy stub). Each route can reach `personPickerFor` (analyze
 * through the engines and HQ readers; dm-reply through inbound-dm and
 * month-newcomers; admin-group through admin-group-understand and
 * month-coverage-words). The list is deliberately
 * the conservative one: a spec can leave it once it is shown to pass on
 * the production server. server-mode.test.ts fails if a web spec reaching
 * any of them is missing from it.
 */
export const NEEDS_DEV_SERVER: readonly string[] = [
  "web/admin-players-remove-bench.spec.ts",
  "web/month-coverage-doors.spec.ts",
  "web/month-coverage-seed-return.spec.ts",
  "web/month-payment.spec.ts",
  "web/month-setup.spec.ts",
  "web/monthly-squad.spec.ts",
  "web/play-elsewhere.spec.ts",
  "web/play-friend-link.spec.ts",
  "web/play-manage.spec.ts",
  "web/play-pending-reminder.spec.ts",
  "web/play-short-form.spec.ts",
  "web/play-signup.spec.ts",
  "web/pool-offer.spec.ts",
];

/** A spec path as a Playwright filter relative to e2e/, forward slashes,
 *  lower case: Windows paths ignore case, and so does Playwright's filter. */
export const normSpec = (f: string) =>
  f
    .replace(/\\/g, "/")
    .toLowerCase()
    .replace(/^\.?\/?e2e\//, "")
    .replace(/\/+$/, "");

const NEEDS_DEV = new Set(NEEDS_DEV_SERVER.map(normSpec));

export function needsDevServer(file: string): boolean {
  return NEEDS_DEV.has(normSpec(file));
}

/** What MT_E2E_SERVER names, or null when it is unset. */
export function explicitServerMode(env: Record<string, string | undefined> = process.env): ServerMode | null {
  const v = env[SERVER_MODE_ENV];
  if (v === undefined || v === "") return null;
  if (v === "dev" || v === "prod") return v;
  throw new Error(
    `e2e: ${SERVER_MODE_ENV}="${v}" is not a server mode. Leave it unset for the default ` +
      `(production build for web specs, next dev for the rest), or set it to dev or prod.`,
  );
}

/**
 * The server one run (or one batch) gets:
 *   1. a spec on NEEDS_DEV_SERVER in the selection → dev, always (it cannot
 *      pass on the production server; batching keeps those apart);
 *   2. otherwise MT_E2E_SERVER, when set;
 *   3. otherwise the production build when every selected spec is under
 *      web/ (the web batches, or a web file run on its own);
 *   4. otherwise dev: api/, sim/, a mixed selection and the unscoped run
 *      keep the dev server they always had.
 */
export function serverModeForRun(opts: { env?: Record<string, string | undefined>; files: string[] }): ServerMode {
  const files = opts.files.map(normSpec);
  if (files.some(needsDevServer)) return "dev";
  const explicit = explicitServerMode(opts.env ?? process.env);
  if (explicit) return explicit;
  if (files.length > 0 && files.every((f) => f === "web" || f.startsWith("web/"))) return "prod";
  return "dev";
}

/** The shell command Playwright's webServer runs. Production uses this
 *  Node and the checkout's own Next binary directly (no npx, no extra
 *  shell layer), so the process tree is short and its command line names
 *  this checkout, which is how the after-batch sweep recognises it. */
export function webServerCommand(mode: ServerMode, port: number, bins: { node: string; nextBin: string }): string {
  if (mode === "dev") return `npx next dev --port ${port}`;
  return `"${bins.node}" "${bins.nextBin}" start --port ${port}`;
}

/** What the server (and the build) needs on top of the test env. */
export function serverEnvFor(mode: ServerMode): Record<string, string> {
  return mode === "prod" ? { [E2E_DIST_DIR_ENV]: E2E_DIST_DIR } : {};
}

/** `--list` never boots the web server; do not spend a build on it. */
export function selectionStartsServer(args: string[]): boolean {
  return !args.includes("--list");
}

// ── the build stamp ──────────────────────────────────────────────────

/** What the build reads. A change to any of these makes a new build. */
export const BUILD_INPUTS = [
  "src",
  "public",
  "assets",
  "brand",
  "next.config.ts",
  "tsconfig.json",
  "tsconfig.e2e-build.json",
  "package-lock.json",
  "postcss.config.mjs",
  "prisma/schema.prisma",
] as const;

export function buildFingerprint(input: { files: Array<[string, number, number]>; env: Record<string, string> }): string {
  const h = createHash("sha256");
  for (const [rel, size, mtime] of [...input.files].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    h.update(`f\0${rel}\0${size}\0${mtime}\n`);
  }
  for (const k of Object.keys(input.env).sort()) h.update(`e\0${k}\0${input.env[k]}\n`);
  return h.digest("hex");
}

/** [relative path, size, mtime] for every file under the build inputs. */
export function collectBuildInputs(root: string): Array<[string, number, number]> {
  const out: Array<[string, number, number]> = [];
  const walk = (abs: string) => {
    let st;
    try {
      st = statSync(abs);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const name of readdirSync(abs)) walk(path.join(abs, name));
      return;
    }
    out.push([path.relative(root, abs).split(path.sep).join("/"), st.size, Math.trunc(st.mtimeMs)]);
  };
  for (const rel of BUILD_INPUTS) walk(path.join(root, rel));
  return out;
}

const STAMP = "e2e-build-stamp";

export function distDirAbs(root: string): string {
  return path.join(root, ...E2E_DIST_DIR.split("/"));
}

/** Is there a finished build in `.e2e/next` made from these exact inputs? */
export function buildIsCurrent(root: string, fingerprint: string): boolean {
  const dir = distDirAbs(root);
  if (!existsSync(path.join(dir, "BUILD_ID"))) return false;
  try {
    return readFileSync(path.join(dir, STAMP), "utf8").trim() === fingerprint;
  } catch {
    return false;
  }
}

export function writeBuildStamp(root: string, fingerprint: string): void {
  writeFileSync(path.join(distDirAbs(root), STAMP), `${fingerprint}\n`);
}
