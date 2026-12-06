#!/usr/bin/env node
/**
 * Vercel "Ignored Build Step", wired in vercel.json as
 *   "ignoreCommand": "node scripts/vercel-ignore-build.mjs"
 *
 * Vercel's contract: exit 0 SKIPS the build, exit 1 BUILDS.
 * (https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)
 *
 * The rules (Kemal, 2026-12-06, to cut build minutes):
 *   - Production: skip only when every changed file is docs, tests or other
 *     non-runtime paths (see SKIP_RULES). Anything else builds.
 *   - Preview: build only for an open pull request (VERCEL_GIT_PULL_REQUEST_ID
 *     non-empty) whose change is not docs/tests-only. A branch push without a
 *     PR (wip/*, worktree agent branches) skips.
 *   - Fail safe: no diff, an empty diff, an unknown environment or any error
 *     means BUILD.
 *
 * Changed files are `git diff --name-only $VERCEL_GIT_PREVIOUS_SHA
 * $VERCEL_GIT_COMMIT_SHA`. VERCEL_GIT_PREVIOUS_SHA is "the git SHA of the last
 * successful deployment for the project and branch", empty on a branch's
 * first deployment, and only exposed when an Ignored Build Step is set.
 * Vercel clones shallow (depth 10), so a missing commit is fetched first.
 *
 * No dependencies. Unit tests: scripts/__tests__/vercel-ignore-build.test.ts.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Paths that always build, even where a skip rule would match them. */
const ALWAYS_BUILD = new Set([
  "vercel.json",
  "scripts/vercel-ignore-build.mjs",
  // tsconfig.json lists this under "files", so `next build` type-checks it
  // (and what it imports from src/). Guarded by a unit test that reads
  // tsconfig.json.
  "scripts/set-match-result.ts",
]);

/**
 * Docs, tests and paths the Vercel build never uses. Verified 2026-12-06:
 * nothing under src/ (or next.config.ts) imports or reads scripts/, e2e/,
 * whatsapp-bot/ or any .md file; the bot under whatsapp-bot/ is its own
 * package, deployed to the Pi by scripts/deploy-pi.sh, and excluded from
 * tsconfig.json.
 */
const SKIP_RULES = [
  (f) => f.startsWith("MDs/"),
  (f) => /\.md$/i.test(f),
  (f) => f.startsWith("e2e/"),
  (f) => f.includes("/__tests__/") || f.startsWith("__tests__/"),
  (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f),
  (f) => /^(playwright|vitest)[^/]*\.config\.[^/]+$/.test(basename(f)),
  (f) => f.startsWith(".github/"),
  (f) => f.startsWith("scripts/"), // includes scripts/_tmp-*; see ALWAYS_BUILD
  (f) => f.startsWith("whatsapp-bot/"),
  (f) => f.startsWith(".claude/"),
];

function basename(f) {
  const i = f.lastIndexOf("/");
  return i === -1 ? f : f.slice(i + 1);
}

function normalise(f) {
  return String(f).trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/** True when a change to this path cannot affect the Vercel deployment. */
export function isSkippableFile(file) {
  const f = normalise(file);
  if (!f) return false;
  if (ALWAYS_BUILD.has(f)) return false;
  return SKIP_RULES.some((rule) => rule(f));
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
    const out = exec(["diff", "--name-only", prev, cur]);
    return String(out)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

function gitExec(args) {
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

const isMain = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  let code = 1;
  try {
    code = run(process.env, { getChangedFiles: () => getChangedFiles(process.env, gitExec) });
  } catch {
    code = 1;
  }
  process.exit(code);
}
