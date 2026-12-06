/**
 * The Vercel "Ignored Build Step" (vercel.json `ignoreCommand`).
 *
 * Vercel's contract: exit 0 SKIPS the build, exit 1 BUILDS. Everything here
 * is about getting that one bit right, and about failing safe: any doubt
 * (no diff, an error, an unknown environment) means build.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import * as ignore from "../vercel-ignore-build-lib.mjs";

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

describe("isSkippableFile: docs, tests and paths next build never reads", () => {
  const skippable = [
    "MDs/anything/deep.txt",
    "MDs/plan.md",
    "README.md",
    "AGENTS.md",
    "OVERNIGHT-2026-04-19.md",
    "e2e/README.md",
    "src/lib/notes.md",
    // Test files: next build type-checks them but ignores their errors
    // (node_modules/next/dist/lib/typescript/runTypeCheck.js ignoreRegex).
    "e2e/sim/corpus.spec.ts",
    "e2e/helpers/ports.test.ts",
    "src/lib/__tests__/anything.ts",
    "src/lib/__mocks__/db.ts",
    "src/lib/foo.test.ts",
    "src/components/foo.test.tsx",
    "src/components/foo.spec.tsx",
    "src/lib/foo.spec.ts",
    // e2e data files: read by path at test time, not imported by any
    // type-checked file (guarded by the program-closure test below).
    "e2e/corpus/incidents.jsonl",
    "e2e/corpus/baseline.stub.json",
    "e2e/rehearsal/examples/riverside.scenario.json",
    ".github/workflows/ci.yml",
    "scripts/_tmp-merge-users.ts",
    // scripts/ is excluded from tsconfig and imported by nothing type-checked
    // except the set-match-result chain (see ALWAYS_BUILD).
    "scripts/deploy-pi.sh",
    "scripts/dbquery.ts",
    "scripts/__tests__/set-match-result-rules.test.ts",
    // The WhatsApp bot runs on the Pi and is excluded from tsconfig.
    "whatsapp-bot/src/index.ts",
    // Dot-directories are outside tsc's **/*.ts wildcard.
    ".claude/launch.json",
    ".claude/some-hook.ts",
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
    "scripts/vercel-ignore-build-lib.mjs",
    // next build type-checks every non-test .ts in tsconfig's include, so
    // non-test e2e code and the two runner configs can break a deploy.
    "e2e/helpers/server-mode.ts",
    "e2e/helpers/env.ts",
    "e2e/corpus/load.ts",
    "e2e/rehearsal/clock-shim.cjs",
    "playwright.config.ts",
    "vitest.config.ts",
    // The set-match-result chain: tsconfig "files" pulls it in.
    "scripts/set-match-result.ts",
    "scripts/set-match-result-rules.ts",
    // Imported by src/lib/__tests__/instance-lock.test.ts, so it is in the
    // program and its errors are not ignored.
    "whatsapp-bot/src/instance-lock.ts",
  ];
  it.each(skippable)("skips %s", (f) => expect(isSkippableFile(f)).toBe(true));
  it.each(buildRelevant)("builds for %s", (f) => expect(isSkippableFile(f)).toBe(false));

  it("handles Windows separators", () => {
    expect(isSkippableFile("MDs\\a.md")).toBe(true);
    expect(isSkippableFile("src\\app\\page.tsx")).toBe(false);
  });
});

/**
 * The guard for rule 3. `next build` type-checks tsc's whole program: every
 * .ts/.tsx/.mts that tsconfig's include matches (minus exclude and
 * dot-directories), the `files` list, and everything those import,
 * transitively, wherever it lives. It ignores errors only in test files.
 * So no non-test file in that closure may be skippable. Rebuilt here from
 * imports; on 2026-12-06 this closure matched `tsc --listFilesOnly` exactly
 * (2,880 files, none missing, none extra).
 */
describe("program closure: nothing next build type-checks is skippable", () => {
  const root = process.cwd();
  const tsconfig = JSON.parse(readFileSync(path.join(root, "tsconfig.json"), "utf8"));
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const trackedSet = new Set(tracked);
  const outOfInclude = (f: string) =>
    /^(node_modules|whatsapp-bot|scripts)\//.test(f) || f.split("/").some((s) => s.startsWith("."));
  const roots = tracked
    .filter((f) => /\.(tsx?|mts)$/.test(f) && !outOfInclude(f))
    .concat((tsconfig.files ?? []) as string[]);
  const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  const EXTS = ["", ".ts", ".tsx", ".mts", ".d.ts", ".js", ".mjs", ".cjs", ".json", "/index.ts", "/index.tsx"];
  const resolveSpec = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = path.posix.join("src", spec.slice(2));
    else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    else return null;
    const cands = EXTS.map((e) => base + e);
    if (/\.m?js$/.test(base)) cands.push(base.replace(/\.js$/, ".ts").replace(/\.mjs$/, ".mts"));
    return cands.find((c) => trackedSet.has(c)) ?? null;
  };
  const closure = new Set<string>();
  const importers = new Map<string, Set<string>>();
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (closure.has(f)) continue;
    closure.add(f);
    if (!/\.(c|m)?tsx?$/.test(f)) continue;
    let src = "";
    try {
      src = readFileSync(path.join(root, f), "utf8");
    } catch {
      continue;
    }
    for (const m of src.matchAll(SPEC)) {
      const r = resolveSpec(f, m[1]);
      if (!r) continue;
      if (!importers.has(r)) importers.set(r, new Set());
      importers.get(r)!.add(f);
      if (!closure.has(r)) queue.push(r);
    }
  }
  // Next's own ignoreRegex (runTypeCheck.js).
  const isTestFile = (f: string) =>
    /(^|\/)__(tests|mocks)__\//.test(f) || /(?<=[/.])(spec|test)\.[^/]+$/.test(f);
  const isCode = (f: string) => /\.(c|m)?[jt]sx?$/.test(f);

  it("finds the out-of-src members it must (sanity)", () => {
    for (const f of [
      "scripts/set-match-result.ts",
      "scripts/set-match-result-rules.ts",
      "e2e/helpers/env.ts",
      "e2e/helpers/ports.ts",
      "e2e/helpers/dev-api-key.ts",
      "whatsapp-bot/src/instance-lock.ts",
    ]) {
      expect(closure.has(f), f).toBe(true);
    }
  });

  it("no non-test code file in the closure is skippable", () => {
    const leaks = [...closure].filter((f) => isCode(f) && !isTestFile(f) && isSkippableFile(f));
    expect(leaks).toEqual([]);
  });

  it("no data file (json and the like) imported by non-test code is skippable", () => {
    const leaks = [...closure].filter(
      (f) =>
        !isCode(f) &&
        [...(importers.get(f) ?? [])].some((imp) => !isTestFile(imp)) &&
        isSkippableFile(f),
    );
    expect(leaks).toEqual([]);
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
    // --no-renames: a rename lists BOTH paths, so moving a file out of src/
    // still shows the src/ path (and builds).
    expect(diff).toEqual(["diff", "--name-only", "--no-renames", PREV, CUR]);
  });

  it("a real rename out of src/ reports the old src/ path and builds", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "vib-rename-"));
    try {
      const git = (args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
          cwd: dir,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      git(["init", "-q"]);
      mkdirSync(path.join(dir, "src"));
      writeFileSync(path.join(dir, "src", "route.ts"), "export const GET = () => new Response('a long enough body');\n");
      git(["add", "."]);
      git(["commit", "-q", "-m", "one"]);
      const prev = git(["rev-parse", "HEAD"]).trim();
      mkdirSync(path.join(dir, "scripts"));
      git(["mv", "src/route.ts", "scripts/route.ts"]);
      git(["commit", "-q", "-m", "two"]);
      const cur = git(["rev-parse", "HEAD"]).trim();
      const files = getChangedFiles({ VERCEL_GIT_PREVIOUS_SHA: prev, VERCEL_GIT_COMMIT_SHA: cur }, git);
      expect(files).toContain("src/route.ts");
      expect(decideBuild({ vercelEnv: "production", changedFiles: files }).build).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  // Falling through must mean BUILD. A Node entry check (argv[1] vs
  // import.meta.url) is false for a symlinked path or an import; the old
  // CLI then ran nothing and exited 0, which Vercel reads as SKIP.
  it("loaded through import() (no entry match), it still decides: production with no diff exits 1", () => {
    const r = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)})`],
      { env: cleanEnv({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }), encoding: "utf8" },
    );
    expect(r.status, r.stdout + r.stderr).toBe(1);
  });

  it("loaded through import(), a preview without a PR still exits 0 (it really runs)", () => {
    const r = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)})`],
      {
        env: cleanEnv({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "wip/x", VERCEL_GIT_PULL_REQUEST_ID: "" }),
        encoding: "utf8",
      },
    );
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it("run through a symlinked path, production with no diff exits 1", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "vib-link-"));
    try {
      const link = path.join(dir, "ignore.mjs");
      try {
        symlinkSync(SCRIPT, link, "file");
      } catch {
        return; // symlinks need extra rights on some Windows setups; the import() case covers it
      }
      const r = spawnSync(process.execPath, [link], {
        env: cleanEnv({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }),
        encoding: "utf8",
      });
      expect(r.status, r.stdout + r.stderr).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
