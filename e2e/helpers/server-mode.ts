/**
 * Which Next server the e2e suite runs against.
 *
 * DEFAULT: a PRODUCTION BUILD (`next build`, then `next start`). Owner's
 * decision, 4 Dec 2026: `next dev` grew past 10 to 12 GB on Windows
 * during the web specs and starved every other session on the machine,
 * and `NODE_OPTIONS=--max-old-space-size` did not hold it (the dev
 * server's memory is mostly the bundler's, outside the V8 heap).
 *
 * The dev server is still there for the cases that need it, but only on
 * an explicit `MT_E2E_SERVER=dev`.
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

export function resolveServerMode(env: Record<string, string | undefined> = process.env): ServerMode {
  const v = env[SERVER_MODE_ENV];
  if (v === undefined || v === "" || v === "prod") return "prod";
  if (v === "dev") return "dev";
  throw new Error(
    `e2e: ${SERVER_MODE_ENV}="${v}" is not a server mode. Leave it unset for the production ` +
      `build (the default), or set ${SERVER_MODE_ENV}=dev to run against \`next dev\`.`,
  );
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
