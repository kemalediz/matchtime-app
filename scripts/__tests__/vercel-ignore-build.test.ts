/**
 * The Vercel "Ignored Build Step" (vercel.json `ignoreCommand`).
 *
 * Vercel's contract: exit 0 SKIPS the build, exit 1 BUILDS. Everything here
 * is about getting that one bit right, and about failing safe: any doubt
 * (no diff, an error, an unknown environment) means build.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as ignore from "../vercel-ignore-build.mjs";

const { decideBuild, isSkippableFile, needsDiff, getChangedFiles, run } = ignore as {
  decideBuild: (i: {
    vercelEnv?: string;
    commitRef?: string;
    pullRequestId?: string;
    changedFiles: string[] | null | undefined;
  }) => { build: boolean; reason: string };
  isSkippableFile: (f: string) => boolean;
  needsDiff: (i: { vercelEnv?: string; pullRequestId?: string }) => boolean;
  getChangedFiles: (
    env: Record<string, string | undefined>,
    exec: (args: string[]) => string,
  ) => string[] | null;
  run: (
    env: Record<string, string | undefined>,
    deps: { getChangedFiles: () => string[] | null; log?: (s: string) => void },
  ) => number;
};

const SCRIPT = path.join(process.cwd(), "scripts", "vercel-ignore-build.mjs");

describe("decideBuild: the required decision table", () => {
  it("production, docs-only change: skips", () => {
    const d = decideBuild({
      vercelEnv: "production",
      commitRef: "main",
      pullRequestId: "",
      changedFiles: ["MDs/notes.md", "README.md"],
    });
    expect(d.build).toBe(false);
  });

  it("production, src change: builds", () => {
    const d = decideBuild({
      vercelEnv: "production",
      commitRef: "main",
      pullRequestId: "",
      changedFiles: ["src/lib/db.ts"],
    });
    expect(d.build).toBe(true);
  });

  it("preview without a PR (wip or agent branch): skips, even with src changes", () => {
    for (const pr of ["", undefined, "   "]) {
      const d = decideBuild({
        vercelEnv: "preview",
        commitRef: "wip/2026-12-06-thing",
        pullRequestId: pr,
        changedFiles: ["src/app/page.tsx"],
      });
      expect(d.build).toBe(false);
    }
  });

  it("preview without a PR skips even when no diff is available", () => {
    const d = decideBuild({
      vercelEnv: "preview",
      commitRef: "worktree-agent-abc",
      pullRequestId: "",
      changedFiles: null,
    });
    expect(d.build).toBe(false);
  });

  it("preview with a PR and a src change: builds", () => {
    const d = decideBuild({
      vercelEnv: "preview",
      commitRef: "feat/x",
      pullRequestId: "812",
      changedFiles: ["src/app/page.tsx", "MDs/x.md"],
    });
    expect(d.build).toBe(true);
  });

  it("preview with a PR, docs/tests only: skips", () => {
    const d = decideBuild({
      vercelEnv: "preview",
      commitRef: "feat/x",
      pullRequestId: "812",
      changedFiles: ["MDs/x.md", "e2e/web/a.spec.ts", "src/lib/__tests__/a.test.ts"],
    });
    expect(d.build).toBe(false);
  });

  it("no diff available: builds (production and preview with a PR)", () => {
    for (const changedFiles of [null, undefined]) {
      expect(decideBuild({ vercelEnv: "production", changedFiles }).build).toBe(true);
      expect(decideBuild({ vercelEnv: "preview", pullRequestId: "9", changedFiles }).build).toBe(true);
    }
  });

  it("an empty diff (a redeploy of the same commit) builds", () => {
    expect(decideBuild({ vercelEnv: "production", changedFiles: [] }).build).toBe(true);
  });

  it("mixed docs and src: builds", () => {
    const d = decideBuild({
      vercelEnv: "production",
      changedFiles: ["MDs/a.md", "e2e/x.spec.ts", "src/middleware.ts"],
    });
    expect(d.build).toBe(true);
  });

  it("a vercel.json change builds, alone or with docs", () => {
    expect(decideBuild({ vercelEnv: "production", changedFiles: ["vercel.json"] }).build).toBe(true);
    expect(
      decideBuild({ vercelEnv: "production", changedFiles: ["vercel.json", "MDs/a.md"] }).build,
    ).toBe(true);
  });

  it("a change to the ignore script itself builds", () => {
    expect(
      decideBuild({ vercelEnv: "production", changedFiles: ["scripts/vercel-ignore-build.mjs"] })
        .build,
    ).toBe(true);
  });

  it("an unknown or missing VERCEL_ENV builds (fail safe)", () => {
    expect(decideBuild({ vercelEnv: "development", changedFiles: ["MDs/a.md"] }).build).toBe(true);
    expect(decideBuild({ vercelEnv: undefined, changedFiles: ["MDs/a.md"] }).build).toBe(true);
  });

  it("always gives a reason", () => {
    const d = decideBuild({ vercelEnv: "production", changedFiles: ["src/a.ts"] });
    expect(d.reason.length).toBeGreaterThan(0);
  });
});

describe("isSkippableFile: docs, tests and non-runtime paths", () => {
  const skippable = [
    "MDs/anything/deep.txt",
    "MDs/plan.md",
    "README.md",
    "AGENTS.md",
    "OVERNIGHT-2026-04-19.md",
    "e2e/README.md",
    "src/lib/notes.md",
    "e2e/sim/corpus.spec.ts",
    "e2e/helpers/server-mode.ts",
    "src/lib/__tests__/anything.ts",
    "src/lib/foo.test.ts",
    "src/components/foo.test.tsx",
    "src/components/foo.spec.tsx",
    "src/lib/foo.spec.ts",
    "playwright.config.ts",
    "vitest.config.ts",
    ".github/workflows/ci.yml",
    "scripts/_tmp-merge-users.ts",
    // scripts/ is ops tooling: nothing under src/ imports it (verified).
    "scripts/deploy-pi.sh",
    "scripts/dbquery.ts",
    "scripts/__tests__/set-match-result-rules.test.ts",
    // The WhatsApp bot runs on the Pi; Vercel never builds it.
    "whatsapp-bot/src/index.ts",
    ".claude/launch.json",
  ];
  const buildRelevant = [
    "src/app/page.tsx",
    "src/lib/db.ts",
    "prisma/schema.prisma",
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "tsconfig.json",
    "vercel.json",
    "public/favicon.ico",
    "assets/fonts/Barlow.ttf",
    "brand/matchtime-icon-192.png",
    "src/lib/testing-helpers.ts",
    "src/app/test/page.tsx",
    "scripts/vercel-ignore-build.mjs",
    // Listed in tsconfig.json "files": `next build` type-checks it.
    "scripts/set-match-result.ts",
  ];
  it.each(skippable)("skips %s", (f) => expect(isSkippableFile(f)).toBe(true));
  it.each(buildRelevant)("builds for %s", (f) => expect(isSkippableFile(f)).toBe(false));

  it("handles Windows separators", () => {
    expect(isSkippableFile("MDs\\a.md")).toBe(true);
    expect(isSkippableFile("src\\app\\page.tsx")).toBe(false);
  });

  it("every non-test scripts/ file in tsconfig.json `files` is build-relevant (next build type-checks it)", () => {
    const raw = readFileSync(path.join(process.cwd(), "tsconfig.json"), "utf8");
    const files: string[] = JSON.parse(raw).files ?? [];
    const scriptFiles = files.filter(
      (f) => f.startsWith("scripts/") && !/__tests__|\.test\.|\.spec\./.test(f),
    );
    expect(scriptFiles.length).toBeGreaterThan(0);
    for (const f of scriptFiles) expect(isSkippableFile(f), f).toBe(false);
  });
});

describe("needsDiff", () => {
  it("is false only for a preview without a PR", () => {
    expect(needsDiff({ vercelEnv: "preview", pullRequestId: "" })).toBe(false);
    expect(needsDiff({ vercelEnv: "preview", pullRequestId: "3" })).toBe(true);
    expect(needsDiff({ vercelEnv: "production", pullRequestId: "" })).toBe(true);
  });
});

describe("getChangedFiles: git, fail safe", () => {
  const PREV = "a".repeat(40);
  const CUR = "b".repeat(40);

  it("returns null when VERCEL_GIT_PREVIOUS_SHA is empty (first deploy of a branch)", () => {
    const exec = () => {
      throw new Error("should not be called");
    };
    expect(getChangedFiles({ VERCEL_GIT_COMMIT_SHA: CUR }, exec)).toBeNull();
    expect(getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: "", VERCEL_GIT_COMMIT_SHA: CUR }, exec)).toBeNull();
  });

  it("returns null for a malformed SHA", () => {
    const exec = () => "src/a.ts\n";
    expect(
      getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: "--output=/x", VERCEL_GIT_COMMIT_SHA: CUR }, exec),
    ).toBeNull();
  });

  it("diffs previous..current when both commits are present", () => {
    const calls: string[][] = [];
    const exec = (args: string[]) => {
      calls.push(args);
      if (args[0] === "diff") return "MDs/a.md\r\nsrc/b.ts\n\n";
      return "";
    };
    const files = getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: PREV, VERCEL_GIT_COMMIT_SHA: CUR }, exec);
    expect(files).toEqual(["MDs/a.md", "src/b.ts"]);
    const diff = calls.find((c) => c[0] === "diff")!;
    expect(diff).toEqual(["diff", "--name-only", PREV, CUR]);
  });

  it("deepens a shallow clone when the previous commit is missing, then diffs", () => {
    let fetched = false;
    const calls: string[][] = [];
    const exec = (args: string[]) => {
      calls.push(args);
      if (args[0] === "cat-file" && args.join(" ").includes(PREV) && !fetched) {
        throw new Error("missing");
      }
      if (args[0] === "fetch") {
        fetched = true;
        return "";
      }
      if (args[0] === "diff") return "src/x.ts\n";
      return "";
    };
    expect(getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: PREV, VERCEL_GIT_COMMIT_SHA: CUR }, exec)).toEqual([
      "src/x.ts",
    ]);
    expect(calls.some((c) => c[0] === "fetch")).toBe(true);
  });

  it("returns null when the previous commit cannot be fetched", () => {
    const exec = (args: string[]) => {
      if (args[0] === "cat-file" || args[0] === "fetch") throw new Error("nope");
      return "src/x.ts\n";
    };
    expect(getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: PREV, VERCEL_GIT_COMMIT_SHA: CUR }, exec)).toBeNull();
  });

  it("returns null when git diff itself fails", () => {
    const exec = (args: string[]) => {
      if (args[0] === "diff") throw new Error("boom");
      return "";
    };
    expect(getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: PREV, VERCEL_GIT_COMMIT_SHA: CUR }, exec)).toBeNull();
  });
});

describe("run: exit codes (0 = skip, 1 = build)", () => {
  const quiet = { log: () => {} };

  it("returns 0 for a preview without a PR and never computes the diff", () => {
    const code = run(
      { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "wip/x", VERCEL_GIT_PULL_REQUEST_ID: "" },
      {
        ...quiet,
        getChangedFiles: () => {
          throw new Error("should not be called");
        },
      },
    );
    expect(code).toBe(0);
  });

  it("returns 0 for production docs-only", () => {
    expect(run({ VERCEL_ENV: "production" }, { ...quiet, getChangedFiles: () => ["MDs/a.md"] })).toBe(0);
  });

  it("returns 1 for production with a src change", () => {
    expect(run({ VERCEL_ENV: "production" }, { ...quiet, getChangedFiles: () => ["src/a.ts"] })).toBe(1);
  });

  it("returns 1 when computing the diff throws", () => {
    expect(
      run(
        { VERCEL_ENV: "production" },
        {
          ...quiet,
          getChangedFiles: () => {
            throw new Error("boom");
          },
        },
      ),
    ).toBe(1);
  });

  it("logs the decision", () => {
    const lines: string[] = [];
    run({ VERCEL_ENV: "production" }, { getChangedFiles: () => ["src/a.ts"], log: (s) => lines.push(s) });
    expect(lines.join("\n")).toMatch(/BUILD/);
  });
});

describe("the real CLI", () => {
  const cleanEnv = (extra: Record<string, string>) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !k.startsWith("VERCEL_")) env[k] = v;
    }
    return { ...env, ...extra };
  };

  it("exits 0 for a preview branch push without a PR", () => {
    const r = spawnSync(process.execPath, [SCRIPT], {
      env: cleanEnv({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "wip/x", VERCEL_GIT_PULL_REQUEST_ID: "" }),
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
  });

  it("exits 1 for production with no previous SHA (no diff: build)", () => {
    const r = spawnSync(process.execPath, [SCRIPT], {
      env: cleanEnv({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }),
      encoding: "utf8",
    });
    expect(r.status).toBe(1);
  });

  it("exits 0 for production when the real git diff is docs-only", () => {
    // Find a recent commit in this repo that touched only MDs/ or *.md, then
    // replay it as previous..current through the CLI's real git path.
    const log = execFileSync("git", ["log", "--format=%H", "-n", "200"], { encoding: "utf8" })
      .split(/\r?\n/)
      .filter(Boolean);
    let pair: [string, string] | null = null;
    for (const sha of log) {
      let files: string[];
      try {
        files = execFileSync("git", ["diff", "--name-only", `${sha}^`, sha], { encoding: "utf8" })
          .split(/\r?\n/)
          .filter(Boolean);
      } catch {
        continue;
      }
      if (files.length > 0 && files.every((f) => f.startsWith("MDs/") || f.endsWith(".md"))) {
        const parent = execFileSync("git", ["rev-parse", `${sha}^`], { encoding: "utf8" }).trim();
        pair = [parent, sha];
        break;
      }
    }
    if (!pair) return; // no docs-only commit in reach: nothing to replay
    const r = spawnSync(process.execPath, [SCRIPT], {
      env: cleanEnv({
        VERCEL_ENV: "production",
        VERCEL_GIT_COMMIT_REF: "main",
        VERCEL_GIT_PREVIOUS_SHA: pair[0],
        VERCEL_GIT_COMMIT_SHA: pair[1],
      }),
      encoding: "utf8",
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
});
