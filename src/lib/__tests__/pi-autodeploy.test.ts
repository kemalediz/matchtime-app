/**
 * scripts/pi-autodeploy.sh: the Pi's pull-based auto-deploy.
 *
 * Every test builds a throwaway "origin" repo and a "Pi" clone of it, then
 * runs the REAL script (under dash, the Pi's /bin/sh, where it exists)
 * against the clone with its test-only seams:
 *   MT_AUTODEPLOY_ROOT         the clone
 *   MT_NPM                     a fake npm that logs (or fails)
 *   MT_AUTODEPLOY_DEPLOY_CMD   a fake deploy-pi.sh that logs (or fails)
 *   MT_AUTODEPLOY_FAKE_WINDOW  the app's restart-window answer
 *   MT_AUTODEPLOY_FAKE_HEALTH  the app's restart-health answer
 * plus a local HTTP server for the real curl path. No Pi, no network, no
 * sudo, no model.
 *
 * The state the script keeps, all inside the clone's .git:
 *   matchtime-autodeploy-deployed         the commit the running bot is on
 *   matchtime-autodeploy-installed        the commit node_modules matches
 *   matchtime-autodeploy-failed           "<sha> <attempts> <reason>"
 *   matchtime-autodeploy-restart-pending  a restart began and has not finished
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { IS_WINDOWS, PATH_KEY, POSIX_SH, shPath } from "./support/posix-shell";

// Git for Windows emulates fork(), so each script run (dozens of git, sed
// and mktemp children) costs several times what it does on Linux, and the
// longest tests here pass 5s. Same checks, more time; Linux keeps the default.
if (IS_WINDOWS) vi.setConfig({ testTimeout: 60_000 });

// Paths handed to the shell (argv, env, `sh -c` strings, generated scripts)
// go through shPath(): identity on Linux and macOS, /c/... on Windows.
const SCRIPT = path.resolve(__dirname, "../../../scripts/pi-autodeploy.sh");
const DEPLOY_PI = path.resolve(__dirname, "../../../scripts/deploy-pi.sh");
/** The Pi's /bin/sh is dash; run the script under dash where it exists. */
const SCRIPT_SH = existsSync("/bin/dash") ? "/bin/dash" : POSIX_SH;
const HAS_FLOCK = spawnSync(POSIX_SH, ["-c", "command -v flock"]).status === 0;

const GIT_ENV = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

let base: string;
beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), "pi-autodeploy-"));
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function sh(cwd: string, cmd: string) {
  const r = spawnSync(POSIX_SH, ["-c", cmd], { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr}`);
  return r.stdout.trim();
}

interface World {
  dir: string;
  origin: string;
  dev: string;
  pi: string;
  log: string;
  npmOk: string;
  npmFail: string;
  /** Fails AND leaves .git/index.lock behind, so the reset after it fails too. */
  npmFailLocking: string;
}

/** origin (bare) + dev (where "pushes to main" happen) + pi (the checkout). */
function world(): World {
  const dir = mkdtempSync(path.join(base, "w-"));
  const origin = path.join(dir, "origin.git");
  const dev = path.join(dir, "dev");
  const pi = path.join(dir, "matchtime-bot");
  sh(dir, `git init --quiet --bare ${shPath(origin)} && git --git-dir=${shPath(origin)} symbolic-ref HEAD refs/heads/main`);
  sh(dir, `git clone --quiet ${shPath(origin)} ${shPath(dev)}`);
  mkdirSync(path.join(dev, "whatsapp-bot/src"), { recursive: true });
  mkdirSync(path.join(dev, "scripts"), { recursive: true });
  mkdirSync(path.join(dev, "src"), { recursive: true });
  writeFileSync(path.join(dev, "whatsapp-bot/src/index.ts"), "v1\n");
  writeFileSync(path.join(dev, "whatsapp-bot/package.json"), '{"v":1}\n');
  writeFileSync(path.join(dev, "scripts/deploy-pi.sh"), "# v1\n");
  writeFileSync(path.join(dev, "src/page.ts"), "v1\n");
  writeFileSync(path.join(dev, ".env.example"), "KEY=\n");
  sh(dev, "git checkout --quiet -b main && git add -A && git commit --quiet -m init && git push --quiet origin main");
  sh(dir, `git clone --quiet -b main ${shPath(origin)} ${shPath(pi)}`);
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  const npmOk = path.join(dir, "npm-ok");
  writeFileSync(npmOk, `#!/bin/sh\necho "npm $(git rev-parse --short HEAD)" >> ${shPath(log)}\n`);
  const npmFail = path.join(dir, "npm-fail");
  writeFileSync(npmFail, `#!/bin/sh\necho "npm-fail $(git rev-parse --short HEAD)" >> ${shPath(log)}\nexit 1\n`);
  const npmFailLocking = path.join(dir, "npm-fail-locking");
  writeFileSync(
    npmFailLocking,
    `#!/bin/sh\necho "npm-fail $(git rev-parse --short HEAD)" >> ${shPath(log)}\n: > ${shPath(pi)}/.git/index.lock\nexit 1\n`,
  );
  for (const f of [npmOk, npmFail, npmFailLocking]) chmodSync(f, 0o755);
  return { dir, origin, dev, pi, log, npmOk, npmFail, npmFailLocking };
}

/** A commit on main touching `file`. Returns its sha. */
function push(w: World, file: string, content = `${Date.now()}-${Math.random()}\n`): string {
  mkdirSync(path.dirname(path.join(w.dev, file)), { recursive: true });
  writeFileSync(path.join(w.dev, file), content);
  sh(w.dev, `git add -f -A && git commit --quiet -m "change ${file}" && git push --quiet origin main`);
  return sh(w.dev, "git rev-parse HEAD");
}

/** deploy-pi.sh stand-in: logs the commit it ran on; fails on the runs listed (1-based, across ticks). */
function deployCmd(w: World, failOn: number[] = []): string {
  const counter = shPath(path.join(w.dir, "deploy-count"));
  const fails = failOn.map((n) => `[ "$n" = "${n}" ] && exit 1;`).join(" ");
  return `n=$(cat ${counter} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${counter}; echo "deploy $n $(git rev-parse --short HEAD)" >> ${shPath(w.log)}; ${fails} exit 0`;
}

function baseEnv(w: World): Record<string, string> {
  return {
    ...GIT_ENV,
    MT_AUTODEPLOY_TEST: "1",
    MT_AUTODEPLOY_ROOT: shPath(w.pi),
    MT_AUTODEPLOY_LOCK: shPath(path.join(w.dir, "lock")),
    MT_NPM: shPath(w.npmOk),
    MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w),
    MT_AUTODEPLOY_HEALTH_TIMEOUT: "0",
    MT_AUTODEPLOY_HEALTH_INTERVAL: "0",
  };
}

function run(w: World, env: Record<string, string> = {}, args: string[] = []) {
  const r = spawnSync(SCRIPT_SH, [shPath(SCRIPT), ...args], {
    cwd: w.dir,
    encoding: "utf8",
    env: {
      ...process.env,
      ...baseEnv(w),
      MT_AUTODEPLOY_FAKE_WINDOW: "allowed",
      MT_AUTODEPLOY_FAKE_HEALTH: "healthy",
      ...env,
    },
  });
  return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

const head = (w: World) => sh(w.pi, "git rev-parse HEAD");
const short = (sha: string) => sha.slice(0, 7);
const calls = (w: World) => readFileSync(w.log, "utf8").trim().split("\n").filter(Boolean);
const deploys = (w: World) => calls(w).filter((c) => c.startsWith("deploy"));
const state = (w: World, name: string) => path.join(w.pi, `.git/matchtime-autodeploy-${name}`);
const readState = (w: World, name: string) => (existsSync(state(w, name)) ? readFileSync(state(w, name), "utf8").trim() : null);

describe("the deployed commit is what counts, not HEAD", () => {
  it("first run seeds the deployed commit with HEAD and exits quietly", () => {
    const w = world();
    const r = run(w);
    expect(r.status).toBe(0);
    expect(readState(w, "deployed")).toBe(head(w));
    expect(calls(w)).toEqual([]);
  });

  it("exits quietly when origin/main is the deployed commit", () => {
    const w = world();
    run(w);
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out.replace(/.*no flock.*\n/g, "")).toBe("");
  });

  it("an interrupted run (fast-forwarded, never restarted) is redone on the next tick", () => {
    const w = world();
    run(w); // seed
    const old = head(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    // What a run killed right after its fast-forward leaves behind.
    sh(w.pi, "git fetch --quiet origin main && git merge --ff-only --quiet origin/main");
    expect(readState(w, "deployed")).toBe(old);
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: deploy");
    expect(deploys(w)).toEqual([`deploy 1 ${short(sha)}`]);
    expect(readState(w, "deployed")).toBe(sha);
  });

  it("records the deployed commit only after a healthy restart", () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    expect(run(w).out).toContain("deployed OK");
    expect(readState(w, "deployed")).toBe(sha);
  });
});

describe("change detection", () => {
  it("a change outside the bot fast-forwards with no install and no restart", () => {
    const w = world();
    run(w);
    const sha = push(w, "src/page.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "unreachable" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: fast-forward-no-restart");
    expect(r.out).toContain("fast-forward, no restart");
    expect(head(w)).toBe(sha);
    expect(readState(w, "deployed")).toBe(sha);
    expect(calls(w)).toEqual([]);
  });

  it("a bot code change restarts without npm install when package.json did not change", () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out).toContain("package.json unchanged, no npm install");
    expect(calls(w)).toEqual([`deploy 1 ${short(sha)}`]);
  });

  it("a package.json change installs, then restarts", () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/package.json", '{"v":2}\n');
    run(w);
    expect(calls(w)).toEqual([`npm ${short(sha)}`, `deploy 1 ${short(sha)}`]);
    expect(readState(w, "installed")).toBe(sha);
  });

  it("a change to deploy-pi.sh alone counts as a bot change", () => {
    const w = world();
    run(w);
    push(w, "scripts/deploy-pi.sh");
    expect(run(w).out).toContain("DECISION: deploy");
  });

  it("compares against the deployed commit across several pushes", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/src/index.ts");
    push(w, "src/page.ts");
    expect(run(w).out).toContain("DECISION: deploy");
  });
});

describe("refusals: nothing changes, non-zero exit", () => {
  it("tracked changes in the checkout", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    writeFileSync(path.join(w.pi, "whatsapp-bot/src/index.ts"), "hand edit\n");
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-dirty");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it("untracked files (bot.log, a .bak, the session) are fine", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/src/index.ts");
    writeFileSync(path.join(w.pi, "bot.log"), "log\n");
    writeFileSync(path.join(w.pi, "whatsapp-bot/package.json.bak-pre-alpha"), "{}\n");
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out).toContain("deployed OK");
    expect(readFileSync(path.join(w.pi, "bot.log"), "utf8")).toBe("log\n");
  });

  it("HEAD is not an ancestor of origin/main", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/src/index.ts");
    writeFileSync(path.join(w.pi, "local.txt"), "x\n");
    sh(w.pi, "git add -A && git commit --quiet -m local");
    const before = head(w);
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-diverged");
    expect(head(w)).toBe(before);
  });

  it("the checkout is not on main", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/src/index.ts");
    sh(w.pi, "git checkout --quiet -b other");
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-branch");
  });

  it.each([
    ["whatsapp-bot/.env"],
    [".env.local"],
    ["whatsapp-bot/.baileys_auth/creds.json"],
    ["whatsapp-bot/.wwebjs_auth/session"],
    ["whatsapp-bot/.dm-pacing.json"],
    ["whatsapp-bot/.message-changes.json"],
  ])("an incoming change to the secret or session path %s", (file) => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, file);
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-secrets");
    expect(r.out).toContain(file);
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it(".env.example (the tracked template) is not a secret", () => {
    const w = world();
    run(w);
    push(w, ".env.example");
    expect(run(w).out).toContain("DECISION: fast-forward-no-restart");
  });
});

describe("the match-window hold (fail closed)", () => {
  it("a hold changes nothing and exits 0, so the next tick retries", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "hold" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: hold");
    expect(r.out).toContain("Test FC");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it("no answer from the app changes nothing", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "unreachable" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: window-unreachable");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it("the real endpoint path fails closed with no API key in .env", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "" });
    expect(r.out).toContain("no WHATSAPP_API_KEY");
    expect(r.out).toContain("DECISION: window-unreachable");
  });
});

describe("--dry-run", () => {
  it("prints the decision and changes nothing", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, {}, ["--dry-run"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: deploy");
    expect(r.out).toContain("would restart for: whatsapp-bot/src/index.ts");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it("prints up-to-date", () => {
    const w = world();
    run(w);
    expect(run(w, {}, ["--dry-run"]).out).toContain("DECISION: up-to-date");
  });

  it("does not fast-forward a non-bot change", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "src/page.ts");
    expect(run(w, {}, ["--dry-run"]).out).toContain("DECISION: fast-forward-no-restart");
    expect(head(w)).toBe(before);
  });
});

describe("npm install fails: reset to the deployed commit, never restart", () => {
  it("resets, reinstalls the old dependencies, does not restart, and gives up after 3 attempts", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/package.json", '{"v":2}\n');
    for (let i = 1; i <= 3; i++) {
      const r = run(w, { MT_NPM: shPath(w.npmFail) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`Attempt ${i} of 3`);
      expect(r.out).toContain("the bot was NOT restarted");
      expect(r.out).not.toContain("untouched");
      expect(head(w)).toBe(before);
    }
    expect(deploys(w)).toEqual([]);
    const r = run(w, { MT_NPM: shPath(w.npmFail) });
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: skip-failed");
  });

  it("a failing git reset --hard is loud and stops", () => {
    const w = world();
    run(w);
    push(w, "whatsapp-bot/package.json", '{"v":2}\n');
    const r = run(w, { MT_NPM: shPath(w.npmFailLocking) });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/git reset --hard \S+ FAILED/);
    expect(deploys(w)).toEqual([]);
  });
});

describe("a known-bad commit stays out", () => {
  function badWorld() {
    const w = world();
    run(w);
    const good = head(w);
    const bad = push(w, "whatsapp-bot/src/index.ts");
    run(w, { MT_AUTODEPLOY_FAKE_HEALTH: "unhealthy" });
    expect(readState(w, "failed")).toContain(bad);
    return { w, good, bad };
  }

  it("is not retried on the next tick", () => {
    const { w } = badWorld();
    const before = deploys(w).length;
    expect(run(w).out).toContain("DECISION: skip-failed");
    expect(deploys(w)).toHaveLength(before);
  });

  it("does not come back with a later docs-only push", () => {
    const { w, good } = badWorld();
    const before = deploys(w).length;
    push(w, "MDs/notes.md");
    const r = run(w);
    expect(r.out).toContain("DECISION: skip-failed");
    expect(deploys(w)).toHaveLength(before);
    expect(readState(w, "deployed")).toBe(good);
  });

  it("a fix to the bot pushed on top deploys", () => {
    const { w } = badWorld();
    push(w, "MDs/notes.md");
    const fix = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w);
    expect(r.out).toContain("deployed OK");
    expect(head(w)).toBe(fix);
    expect(readState(w, "failed")).toBeNull();
  });
});

describe("after the restart: health check and rollback", () => {
  it("a clear 'not healthy' rolls back to the deployed commit and restarts on it", () => {
    const w = world();
    run(w);
    const before = head(w);
    const bad = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_HEALTH: "unhealthy" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("AUTODEPLOY ROLLBACK");
    expect(head(w)).toBe(before);
    expect(deploys(w)).toEqual([`deploy 1 ${short(bad)}`, `deploy 2 ${short(before)}`]);
    expect(readState(w, "deployed")).toBe(before);
  });

  it("a health endpoint that never answers does NOT roll back: loud, recorded as deployed", () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_HEALTH: "unreachable" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("HEALTH UNVERIFIED");
    expect(r.out).not.toContain("ROLLBACK");
    expect(head(w)).toBe(sha);
    expect(readState(w, "deployed")).toBe(sha);
    expect(deploys(w)).toHaveLength(1);
  });

  it("deploy-pi.sh failing rolls back the same way", () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w, [1]) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("deploy-pi-failed");
    expect(r.out).toContain("AUTODEPLOY ROLLED BACK");
    expect(head(w)).toBe(before);
    expect(deploys(w)).toHaveLength(2);
    expect(readState(w, "restart-pending")).toBeNull();
  });
});

describe("never leave the bot down", () => {
  it("when the rollback restart fails too, the next ticks retry deploy-pi.sh on the deployed commit until it works", () => {
    const w = world();
    run(w);
    const good = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    // Restart 1 (new build) fails, 2 (rollback) fails, 3 (next tick) fails, 4 works.
    const cmd = deployCmd(w, [1, 2, 3]);
    const first = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: cmd });
    expect(first.out).toContain("AUTODEPLOY ROLLBACK FAILED");
    expect(readState(w, "restart-pending")).not.toBeNull();
    expect(readState(w, "failed")).not.toBeNull();

    // Even in a match window, and with the failed marker present.
    const second = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: cmd, MT_AUTODEPLOY_FAKE_WINDOW: "hold" });
    expect(second.status).not.toBe(0);
    expect(second.out).toContain("DECISION: recover");
    expect(second.out).toContain("still not up");

    const third = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: cmd, MT_AUTODEPLOY_FAKE_WINDOW: "hold" });
    expect(third.status).toBe(0);
    expect(third.out).toContain("DECISION: recover");
    expect(third.out).toContain("bot is up again");
    expect(readState(w, "restart-pending")).toBeNull();
    expect(head(w)).toBe(good);
    expect(deploys(w).slice(2)).toEqual([`deploy 3 ${short(good)}`, `deploy 4 ${short(good)}`]);

    // And then it is quiet: the bad commit is still skipped.
    expect(run(w, { MT_AUTODEPLOY_DEPLOY_CMD: cmd }).out).toContain("DECISION: skip-failed");
  });

  it("a restart interrupted half way (pending left behind) is finished on the deployed commit", () => {
    const w = world();
    run(w);
    const good = head(w);
    writeFileSync(state(w, "restart-pending"), `${good}\n`);
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "hold" });
    expect(r.out).toContain("DECISION: recover");
    expect(deploys(w)).toEqual([`deploy 1 ${short(good)}`]);
    expect(readState(w, "restart-pending")).toBeNull();
  });
});

describe("the real HTTP path (curl against a local server)", () => {
  /** Runs the script asynchronously so the in-process server can answer. */
  function runAsync(w: World, env: Record<string, string> = {}): Promise<{ status: number | null; out: string }> {
    return new Promise((resolve) => {
      const child = spawn(SCRIPT_SH, [shPath(SCRIPT)], { cwd: w.dir, env: { ...process.env, ...baseEnv(w), ...env } });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", (status) => resolve({ status, out }));
    });
  }

  async function withServer(
    answer: (url: string) => string,
    fn: (url: string, seen: { url: string; key: string | undefined }[]) => Promise<void>,
  ) {
    const seen: { url: string; key: string | undefined }[] = [];
    const server = createServer((req, res) => {
      const key = req.headers["x-api-key"] as string | undefined;
      seen.push({ url: req.url ?? "", key });
      if (key !== "s3cret") {
        res.writeHead(401);
        res.end('{"error":"Unauthorized"}');
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(answer(req.url ?? ""));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const { port } = server.address() as AddressInfo;
    try {
      await fn(`http://127.0.0.1:${port}`, seen);
    } finally {
      await new Promise((r) => server.close(r));
    }
  }

  function writeEnv(w: World, url: string, key: string) {
    // Quoted and with `export`, to prove the reader handles both; the file
    // is read, never executed.
    writeFileSync(path.join(w.pi, "whatsapp-bot/.env"), `OTHER=1\nexport MATCHTIME_API_URL="${url}/"\nWHATSAPP_API_KEY='${key}'\n`);
  }

  it("sends the key from whatsapp-bot/.env and honours a hold", async () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      () => '{"allowed":false,"holds":[{"org":"Sutton FC","kickoffLondon":"Sun 29 Nov 19:30"}]}',
      async (url, seen) => {
        writeEnv(w, url, "s3cret");
        const r = await runAsync(w);
        expect(r.status).toBe(0);
        expect(r.out).toContain("DECISION: hold");
        expect(r.out).toContain("Sutton FC");
        expect(seen).toEqual([{ url: "/api/whatsapp/restart-window", key: "s3cret" }]);
      },
    );
    expect(head(w)).toBe(before);
  });

  it("deploys on allowed, then asks restart-health with the restart time", async () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      (u) => (u.startsWith("/api/whatsapp/restart-window") ? '{"allowed":true,"holds":[]}' : '{"healthy":true,"verified":true,"expected":1,"reported":1}'),
      async (url, seen) => {
        writeEnv(w, url, "s3cret");
        const r = await runAsync(w);
        expect(r.out).toContain("deployed OK");
        expect(seen.map((s) => s.url.replace(/since=[^&]+/, "since=X"))).toEqual([
          "/api/whatsapp/restart-window",
          "/api/whatsapp/restart-health?since=X",
        ]);
        expect(seen[1].url).toMatch(/since=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      },
    );
    expect(head(w)).toBe(sha);
  });

  it("a 200 that is not a health answer counts as no answer: no rollback", async () => {
    const w = world();
    run(w);
    const sha = push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      (u) => (u.startsWith("/api/whatsapp/restart-window") ? '{"allowed":true,"holds":[]}' : "<html>oops</html>"),
      async (url) => {
        writeEnv(w, url, "s3cret");
        const r = await runAsync(w);
        expect(r.out).toContain("HEALTH UNVERIFIED");
      },
    );
    expect(readState(w, "deployed")).toBe(sha);
  });

  it("a 401 (wrong key) fails closed", async () => {
    const w = world();
    run(w);
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      () => '{"allowed":true}',
      async (url) => {
        writeEnv(w, url, "wrong");
        const r = await runAsync(w);
        expect(r.out).toContain("DECISION: window-unreachable");
      },
    );
    expect(head(w)).toBe(before);
  });
});

describe("guards", () => {
  it("refuses the test-only settings outside test mode", () => {
    const r = spawnSync(SCRIPT_SH, [shPath(SCRIPT)], {
      encoding: "utf8",
      env: { ...process.env, MT_AUTODEPLOY_TEST: "", MT_AUTODEPLOY_DEPLOY_CMD: "true" },
    });
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("test-only");
  });

  it("refuses to run with HomeTenant's lock", () => {
    const w = world();
    expect(run(w, { MT_AUTODEPLOY_LOCK: "/tmp/hometenant-autodeploy.lock" }).status).toBe(3);
  });

  it.skipIf(!HAS_FLOCK)("skips the tick while another run holds the lock", () => {
    const w = world();
    const lock = path.join(w.dir, "lock");
    const holder = spawnSync(POSIX_SH, ["-c", `flock -n ${shPath(lock)} "${shPath(SCRIPT_SH)}" ${shPath(SCRIPT)}`], {
      encoding: "utf8",
      env: { ...process.env, ...baseEnv(w) },
    });
    expect(holder.stdout + holder.stderr).toContain("another run holds");
  });

  it("the units run at *:02/5 as davidediz in our checkout, never HomeTenant's slot", () => {
    const dir = path.resolve(__dirname, "../../../scripts/systemd");
    const timer = readFileSync(path.join(dir, "matchtime-autodeploy.timer"), "utf8");
    const service = readFileSync(path.join(dir, "matchtime-autodeploy.service"), "utf8");
    expect(timer).toMatch(/^OnCalendar=\*:02\/5$/m);
    expect(timer).toMatch(/^Persistent=false$/m);
    expect(timer).toMatch(/^RandomizedDelaySec=0$/m);
    expect(timer).toMatch(/^Unit=matchtime-autodeploy\.service$/m);
    expect(service).toMatch(/^Type=oneshot$/m);
    expect(service).toMatch(/^User=davidediz$/m);
    expect(service).toMatch(/^WorkingDirectory=\/home\/davidediz\/matchtime-bot$/m);
    expect(service).toMatch(/^ExecStart=\/bin\/sh \/home\/davidediz\/matchtime-bot\/scripts\/pi-autodeploy\.sh$/m);
    for (const f of [timer, service]) {
      const directives = f.split("\n").filter((l) => !l.startsWith("#"));
      expect(directives.filter((l) => /hometenant/i.test(l))).toEqual([]);
    }
  });

  it("the installer only writes MatchTime units; HomeTenant's are only read", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../scripts/install-pi-autodeploy.sh"), "utf8");
    const code = src.split("\n").filter((l) => !l.trimStart().startsWith("#"));
    const hometenant = code.filter((l) => /hometenant/i.test(l));
    // Two read-only mentions: the list-timers line and the state loop.
    expect(hometenant).toHaveLength(2);
    for (const l of hometenant) expect(l).toMatch(/list-timers|for t in/);
    expect(src).toMatch(/^UNITS="matchtime-autodeploy\.service matchtime-autodeploy\.timer"$/m);
  });

  it("the defaults are ours: our lock, deploy-pi.sh told the lock is held, never HomeTenant's", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain('LOCK="${MT_AUTODEPLOY_LOCK:-/tmp/matchtime-autodeploy.lock}"');
    expect(src).toContain('sudo -n /bin/sh "$ROOT/scripts/deploy-pi.sh" --lock-held');
    const code = src.split("\n").filter((l) => !l.trimStart().startsWith("#"));
    const named = code.filter((l) => /hometenant/i.test(l) && !l.includes("*hometenant*") && !l.includes("HomeTenant's"));
    expect(named).toEqual([]);
  });
});

describe("deploy-pi.sh shares the auto-deploy lock", () => {
  function deployPi(args: string[], env: Record<string, string> = {}) {
    return spawnSync(SCRIPT_SH, [shPath(DEPLOY_PI), ...args], {
      encoding: "utf8",
      env: { ...process.env, MT_DEPLOY_DRY_RUN: "1", MT_DEPLOY_FAKE_COUNT: "1", ...env },
    });
  }

  it("accepts --lock-held (the auto-deploy already holds it)", () => {
    expect(deployPi(["--lock-held"]).status).toBe(0);
  });

  it("refuses an unknown argument", () => {
    const r = deployPi(["--bogus"]);
    expect(r.status).toBe(64);
  });

  it("defaults to the auto-deploy's lock file", () => {
    expect(readFileSync(DEPLOY_PI, "utf8")).toContain('LOCK_FILE="${MT_DEPLOY_LOCK_FILE:-/tmp/matchtime-autodeploy.lock}"');
  });

  /** A stand-in `flock` first on PATH: exits 1 ("held") or 0 ("free"). */
  function fakeFlockPath(held: boolean): string {
    const dir = mkdtempSync(path.join(base, "flock-"));
    writeFileSync(path.join(dir, "flock"), `#!/bin/sh\nexit ${held ? 1 : 0}\n`);
    chmodSync(path.join(dir, "flock"), 0o755);
    // path.delimiter is ":" on Linux and macOS. On Windows the list is
    // ";"-separated drive paths, which Git's sh converts on start-up.
    return `${dir}${path.delimiter}${process.env.PATH}`;
  }

  it("refuses with exit 4 while the lock is held (stand-in flock), and creates no second restart", () => {
    const dir = mkdtempSync(path.join(base, "lock-"));
    const r = deployPi([], { [PATH_KEY]: fakeFlockPath(true), MT_DEPLOY_LOCK_FILE: shPath(path.join(dir, "lock")) });
    expect(r.status).toBe(4);
    expect(r.stderr).toContain("auto-deploy");
    expect(r.stdout).not.toContain("stopping");
  });

  it("does not take the lock with --lock-held even when it looks held", () => {
    const dir = mkdtempSync(path.join(base, "lock-"));
    const r = deployPi(["--lock-held"], { [PATH_KEY]: fakeFlockPath(true), MT_DEPLOY_LOCK_FILE: shPath(path.join(dir, "lock")) });
    expect(r.status).toBe(0);
  });

  it("the auto-deploy skips its tick while the lock is held (stand-in flock)", () => {
    const w = world();
    const r = run(w, { [PATH_KEY]: fakeFlockPath(true) });
    expect(r.status).toBe(0);
    expect(r.out).toContain("another run holds");
    expect(existsSync(state(w, "deployed"))).toBe(false);
  });

  it.skipIf(!HAS_FLOCK)("refuses to run while the auto-deploy holds the lock", () => {
    const dir = mkdtempSync(path.join(base, "lock-"));
    const lock = path.join(dir, "lock");
    const r = spawnSync(POSIX_SH, ["-c", `flock -n ${shPath(lock)} "${shPath(SCRIPT_SH)}" ${shPath(DEPLOY_PI)}`], {
      encoding: "utf8",
      env: { ...process.env, MT_DEPLOY_DRY_RUN: "1", MT_DEPLOY_FAKE_COUNT: "1", MT_DEPLOY_LOCK_FILE: shPath(lock) },
    });
    expect(r.status).toBe(4);
    expect(r.stdout + r.stderr).toContain("auto-deploy");
  });
});
