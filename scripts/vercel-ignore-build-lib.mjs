/**
 * The logic behind the Vercel "Ignored Build Step". The entry point Vercel
 * runs is scripts/vercel-ignore-build.mjs (vercel.json "ignoreCommand"),
 * which imports this module and always runs it; this module has no side
 * effects, so tests can import it freely.
 *
 * Vercel's contract: exit 0 SKIPS the build, exit 1 BUILDS.
 * (https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)
 *
 * The rules (Kemal, 2026-12-06, to cut build minutes):
 *   - Production: skip only when every changed file is one `next build`
 *     cannot be affected by (see isSkippableFile). Anything else builds.
 *   - Preview: build only for an open pull request (VERCEL_GIT_PULL_REQUEST_ID
 *     non-empty) whose change is not docs/tests-only. A branch push without a
 *     PR (wip/*, worktree agent branches) skips.
 *   - Fail safe: no diff, an empty diff, an unknown environment or any error
 *     means BUILD.
 *
 * Changed files are `git diff --name-only --no-renames $VERCEL_GIT_PREVIOUS_SHA
 * $VERCEL_GIT_COMMIT_SHA` (--no-renames so a move out of src/ still lists the
 * src/ path). VERCEL_GIT_PREVIOUS_SHA is "the git SHA of the last
 * successful deployment for the project and branch", empty on a branch's
 * first deployment, and only exposed when an Ignored Build Step is set.
 * Vercel clones shallow (depth 10), so a missing commit is fetched first.
 *
 * No dependencies. Unit tests: scripts/__tests__/vercel-ignore-build.test.ts.
 */
import { execFileSync } from "node:child_process";

/**
 * Paths that always build, even where a rule below would skip them.
 *
 * The last three are files in skippable folders that `next build`
 * type-checks anyway: tsconfig.json "files" pulls in scripts/set-match-result.ts
 * (which imports scripts/set-match-result-rules.ts), and
 * src/lib/__tests__/instance-lock.test.ts imports
 * whatsapp-bot/src/instance-lock.ts. Next ignores type errors only in test
 * files, so an error in these breaks the deploy. The unit test rebuilds tsc's
 * program from imports and fails if any non-test member is skippable.
 */
const ALWAYS_BUILD = new Set([
  "vercel.json",
  "scripts/vercel-ignore-build.mjs",
  "scripts/vercel-ignore-build-lib.mjs",
  "scripts/set-match-result.ts",
  "scripts/set-match-result-rules.ts",
  "whatsapp-bot/src/instance-lock.ts",
]);

/** Source files tsc can pull into `next build`'s type check. */
const CODE_FILE = /\.(c|m)?[jt]sx?$/;

/**
 * Files whose type errors `next build` ignores: the same two patterns as
 * node_modules/next/dist/lib/typescript/runTypeCheck.js (ignoreRegex), except
 * that a bare `test.ts` or `spec.ts` file name is NOT treated as a test here
 * (stricter, so such a file builds).
 */
function isTestFile(f) {
  return /(^|\/)__(tests|mocks)__\//.test(f) || /\.(test|spec)\.[^/]+$/.test(f);
}

/**
 * Folders `next build` never type-checks or reads: tsconfig.json excludes
 * scripts/ and whatsapp-bot/, and tsc's **\/*.ts wildcard skips dot-directories
 * (checked 2026-12-06 with `tsc --listFilesOnly`). Exceptions in ALWAYS_BUILD.
 */
const UNCHECKED_CODE_DIRS = ["scripts/", "whatsapp-bot/", ".claude/", ".github/"];

/**
 * Non-code paths `next build` never reads. Verified 2026-12-06: no
 * type-checked file imports a .md, MDs/ or e2e/ data file (e2e's json, jsonl
 * and cjs are read by path at test time only), and nothing under src/ or
 * next.config.ts reads them at runtime.
 */
const NON_CODE_SKIP_DIRS = ["MDs/", "e2e/", "scripts/", "whatsapp-bot/", ".claude/", ".github/"];

function normalise(f) {
  return String(f).trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/** True when a change to this path cannot affect the Vercel deployment. */
export function isSkippableFile(file) {
  const f = normalise(file);
  if (!f) return false;
  if (ALWAYS_BUILD.has(f)) return false;
  if (CODE_FILE.test(f)) {
    // Non-test code anywhere in tsc's program (src/, e2e/, the runner
    // configs, prisma/) can fail the build's type check.
    return isTestFile(f) || UNCHECKED_CODE_DIRS.some((d) => f.startsWith(d));
  }
  if (/\.md$/i.test(f) || isTestFile(f)) return true;
  return NON_CODE_SKIP_DIRS.some((d) => f.startsWith(d));
}

function hasPullRequest(pullRequestId) {
  return typeof pullRequestId === "string" && pullRequestId.trim() !== "";
}

/** A preview without a PR skips on the environment alone; no diff needed. */
export function needsDiff({ vercelEnv, pullRequestId }) {
  return !(vercelEnv === "preview" && !hasPullRequest(pullRequestId));
}

/**
 * The pure decision.
 * @param {{ vercelEnv?: string, commitRef?: string, pullRequestId?: string,
 *           changedFiles: string[] | null | undefined }} input
 *   changedFiles null/undefined means the diff could not be computed.
 * @returns {{ build: boolean, reason: string }}
 */
export function decideBuild({ vercelEnv, commitRef, pullRequestId, changedFiles }) {
  const ref = commitRef ? ` (${commitRef})` : "";

  if (vercelEnv === "preview" && !hasPullRequest(pullRequestId)) {
    return { build: false, reason: `preview branch push without an open pull request${ref}` };
  }
  if (vercelEnv !== "production" && vercelEnv !== "preview") {
    return { build: true, reason: `unrecognised VERCEL_ENV "${vercelEnv ?? ""}": building to be safe` };
  }
  if (!Array.isArray(changedFiles)) {
    return { build: true, reason: `changed files unavailable${ref}: building to be safe` };
  }
  const files = changedFiles.map(normalise).filter(Boolean);
  if (files.length === 0) {
    return { build: true, reason: `empty diff${ref} (a redeploy?): building to be safe` };
  }
  const relevant = files.filter((f) => !isSkippableFile(f));
  if (relevant.length === 0) {
    return {
      build: false,
      reason: `${vercelEnv}${ref}: all ${files.length} changed file(s) are docs/tests/non-runtime`,
    };
  }
  const shown = relevant.slice(0, 5).join(", ") + (relevant.length > 5 ? ", ..." : "");
  return {
    build: true,
    reason: `${vercelEnv}${ref}: ${relevant.length} build-relevant change(s): ${shown}`,
  };
}

const SHA = /^[0-9a-f]{7,40}$/i;

function hasCommit(exec, sha) {
  try {
    exec(["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** Make sure a commit exists locally, deepening the shallow clone if needed. */
function ensureCommit(exec, sha) {
  if (hasCommit(exec, sha)) return true;
  const attempts = [
    ["fetch", "--quiet", "--no-tags", "--depth=50", "origin", sha],
    ["fetch", "--quiet", "--no-tags", "--deepen=200"],
  ];
  for (const args of attempts) {
    try {
      exec(args);
    } catch {
      continue;
    }
    if (hasCommit(exec, sha)) return true;
  }
  return false;
}

/**
 * Files changed since the last successful deployment, or null when that
 * cannot be determined (which the decision treats as BUILD).
 * @param {Record<string, string | undefined>} env
 * @param {(args: string[]) => string} exec runs git with these arguments
 */
export function getChangedFiles(env, exec) {
  const prev = (env.VERCEL_GIT_PREVIOUS_SHA ?? "").trim();
  const cur = (env.VERCEL_GIT_COMMIT_SHA ?? "").trim() || "HEAD";
  if (!prev || !SHA.test(prev)) return null;
  if (cur !== "HEAD" && !SHA.test(cur)) return null;
  try {
    if (!ensureCommit(exec, prev)) return null;
    if (cur !== "HEAD" && !ensureCommit(exec, cur)) return null;
    const out = exec(["diff", "--name-only", "--no-renames", prev, cur]);
    return String(out)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

/** Runs git in the current directory: the CLI's real exec. */
export function gitExec(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });
}

/**
 * The CLI around the pure decision. Returns the exit code: 0 skip, 1 build.
 * Any error builds.
 */
export function run(env, deps) {
  const log = deps.log ?? ((s) => console.log(s));
  try {
    const input = {
      vercelEnv: env.VERCEL_ENV,
      commitRef: env.VERCEL_GIT_COMMIT_REF,
      pullRequestId: env.VERCEL_GIT_PULL_REQUEST_ID,
    };
    const changedFiles = needsDiff(input) ? deps.getChangedFiles() : null;
    const { build, reason } = decideBuild({ ...input, changedFiles });
    log(`[vercel-ignore-build] ${build ? "BUILD" : "SKIP"}: ${reason}`);
    return build ? 1 : 0;
  } catch (err) {
    log(`[vercel-ignore-build] BUILD: error while deciding (${err?.message ?? err}), building to be safe`);
    return 1;
  }
}
