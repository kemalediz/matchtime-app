/**
 * scripts/pi-autodeploy.sh: the Pi's pull-based auto-deploy.
 *
 * Every test builds a throwaway "origin" repo and a "Pi" clone of it, then
 * runs the REAL script against the clone with its test-only seams:
 *   MT_AUTODEPLOY_ROOT         the clone
 *   MT_NPM                     a fake npm that logs (or fails)
 *   MT_AUTODEPLOY_DEPLOY_CMD   a fake deploy-pi.sh that logs (or fails)
 *   MT_AUTODEPLOY_FAKE_WINDOW  the app's restart-window answer
 *   MT_AUTODEPLOY_FAKE_HEALTH  the app's restart-health answer
 * No Pi, no network, no sudo, no model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.resolve(__dirname, "../../../scripts/pi-autodeploy.sh");
/** The Pi's /bin/sh is dash; run the script under dash where it exists. */
const SCRIPT_SH = existsSync("/bin/dash") ? "/bin/dash" : "sh";
const HAS_FLOCK = spawnSync("sh", ["-c", "command -v flock"]).status === 0;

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
  const r = spawnSync("sh", ["-c", cmd], { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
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
}

/** origin (bare) + dev (where "pushes to main" happen) + pi (the checkout). */
function world(): World {
  const dir = mkdtempSync(path.join(base, "w-"));
  const origin = path.join(dir, "origin.git");
  const dev = path.join(dir, "dev");
  const pi = path.join(dir, "matchtime-bot");
  sh(dir, `git init --quiet --bare ${origin} && git --git-dir=${origin} symbolic-ref HEAD refs/heads/main`);
  sh(dir, `git clone --quiet ${origin} ${dev}`);
  mkdirSync(path.join(dev, "whatsapp-bot/src"), { recursive: true });
  mkdirSync(path.join(dev, "scripts"), { recursive: true });
  mkdirSync(path.join(dev, "src"), { recursive: true });
  writeFileSync(path.join(dev, "whatsapp-bot/src/index.ts"), "v1\n");
  writeFileSync(path.join(dev, "scripts/deploy-pi.sh"), "# v1\n");
  writeFileSync(path.join(dev, "src/page.ts"), "v1\n");
  sh(dev, "git checkout --quiet -b main && git add -A && git commit --quiet -m init && git push --quiet origin main");
  sh(dir, `git clone --quiet -b main ${origin} ${pi}`);
  const log = path.join(dir, "calls.log");
  writeFileSync(log, "");
  const npmOk = path.join(dir, "npm-ok");
  writeFileSync(npmOk, `#!/bin/sh\necho "npm $* $(git rev-parse --short HEAD)" >> ${log}\n`);
  const npmFail = path.join(dir, "npm-fail");
  writeFileSync(npmFail, `#!/bin/sh\necho "npm-fail $(git rev-parse --short HEAD)" >> ${log}\nexit 1\n`);
  chmodSync(npmOk, 0o755);
  chmodSync(npmFail, 0o755);
  return { dir, origin, dev, pi, log, npmOk, npmFail };
}

/** A commit on main touching `file`. Returns its sha. */
function push(w: World, file: string, content = `${Date.now()}-${Math.random()}\n`): string {
  writeFileSync(path.join(w.dev, file), content);
  sh(w.dev, `git add -A && git commit --quiet -m "change ${file}" && git push --quiet origin main`);
  return sh(w.dev, "git rev-parse HEAD");
}

/** deploy-pi.sh stand-in: logs the commit it ran on; fails on the runs listed. */
function deployCmd(w: World, failOn: number[] = []): string {
  const counter = path.join(w.dir, "deploy-count");
  const fails = failOn.map((n) => `[ "$n" = "${n}" ] && exit 1;`).join(" ");
  return `n=$(cat ${counter} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${counter}; echo "deploy $n $(git rev-parse --short HEAD)" >> ${w.log}; ${fails} exit 0`;
}

function run(w: World, env: Record<string, string> = {}, args: string[] = []) {
  const r = spawnSync(SCRIPT_SH, [SCRIPT, ...args], {
    cwd: w.dir,
    encoding: "utf8",
    env: {
      ...process.env,
      ...GIT_ENV,
      MT_AUTODEPLOY_TEST: "1",
      MT_AUTODEPLOY_ROOT: w.pi,
      MT_AUTODEPLOY_LOCK: path.join(w.dir, "lock"),
      MT_NPM: w.npmOk,
      MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w),
      MT_AUTODEPLOY_FAKE_WINDOW: "allowed",
      MT_AUTODEPLOY_FAKE_HEALTH: "healthy",
      MT_AUTODEPLOY_HEALTH_TIMEOUT: "0",
      MT_AUTODEPLOY_HEALTH_INTERVAL: "0",
      ...env,
    },
  });
  return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

const head = (w: World) => sh(w.pi, "git rev-parse HEAD");
const calls = (w: World) => readFileSync(w.log, "utf8").trim().split("\n").filter(Boolean);
const failedFile = (w: World) => path.join(w.pi, ".git/matchtime-autodeploy-failed");

describe("nothing to do", () => {
  it("exits 0 quietly when the checkout is already on origin/main", () => {
    const w = world();
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out.replace(/.*no flock.*\n/, "")).toBe("");
    expect(calls(w)).toEqual([]);
  });
});

describe("change detection", () => {
  it("a change outside the bot fast-forwards with no install and no restart", () => {
    const w = world();
    const sha = push(w, "src/page.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "unreachable" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: fast-forward-no-restart");
    expect(r.out).toContain("fast-forward, no restart");
    expect(head(w)).toBe(sha);
    expect(calls(w)).toEqual([]);
  });

  it("a change under whatsapp-bot/ installs and restarts", () => {
    const w = world();
    const sha = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: deploy");
    expect(r.out).toContain("deployed OK");
    expect(head(w)).toBe(sha);
    const short = sha.slice(0, 7);
    expect(calls(w)).toEqual([`npm install --no-audit --no-fund ${short}`, `deploy 1 ${short}`]);
    expect(existsSync(failedFile(w))).toBe(false);
  });

  it("a change to deploy-pi.sh alone counts as a bot change", () => {
    const w = world();
    push(w, "scripts/deploy-pi.sh");
    expect(run(w).out).toContain("DECISION: deploy");
  });

  it("a bot change together with app changes restarts", () => {
    const w = world();
    push(w, "src/page.ts");
    push(w, "whatsapp-bot/src/index.ts");
    expect(run(w).out).toContain("DECISION: deploy");
  });
});

describe("refusals: nothing changes, non-zero exit", () => {
  it("tracked changes in the checkout", () => {
    const w = world();
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    writeFileSync(path.join(w.pi, "whatsapp-bot/src/index.ts"), "hand edit\n");
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-dirty");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([]);
  });

  it("untracked files (bot.log, the session) are fine", () => {
    const w = world();
    push(w, "whatsapp-bot/src/index.ts");
    writeFileSync(path.join(w.pi, "whatsapp-bot/bot.log"), "log\n");
    const r = run(w);
    expect(r.status).toBe(0);
    expect(r.out).toContain("deployed OK");
    expect(readFileSync(path.join(w.pi, "whatsapp-bot/bot.log"), "utf8")).toBe("log\n");
  });

  it("HEAD is not an ancestor of origin/main", () => {
    const w = world();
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
    push(w, "whatsapp-bot/src/index.ts");
    sh(w.pi, "git checkout --quiet -b other");
    const r = run(w);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("DECISION: refuse-branch");
  });
});

describe("the match-window hold (fail closed)", () => {
  it("a hold changes nothing and exits 0, so the next tick retries", () => {
    const w = world();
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
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_WINDOW: "" });
    expect(r.out).toContain("no WHATSAPP_API_KEY");
    expect(r.out).toContain("DECISION: window-unreachable");
    expect(head(w)).toBe(before);
  });
});

describe("the real HTTP path (curl against a local server)", () => {
  /** Runs the script asynchronously so the in-process server can answer. */
  function runAsync(w: World, env: Record<string, string>): Promise<{ status: number | null; out: string }> {
    return new Promise((resolve) => {
      const child = spawn(SCRIPT_SH, [SCRIPT], {
        cwd: w.dir,
        env: {
          ...process.env,
          ...GIT_ENV,
          MT_AUTODEPLOY_TEST: "1",
          MT_AUTODEPLOY_ROOT: w.pi,
          MT_AUTODEPLOY_LOCK: path.join(w.dir, "lock"),
          MT_NPM: w.npmOk,
          MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w),
          MT_AUTODEPLOY_HEALTH_TIMEOUT: "0",
          MT_AUTODEPLOY_HEALTH_INTERVAL: "0",
          ...env,
        },
      });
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
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      () => '{"allowed":false,"holds":[{"org":"Sutton FC","kickoffLondon":"Sun 29 Nov 19:30"}]}',
      async (url, seen) => {
        writeEnv(w, url, "s3cret");
        const r = await runAsync(w, {});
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
    const sha = push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      (u) => (u.startsWith("/api/whatsapp/restart-window") ? '{"allowed":true,"holds":[]}' : '{"healthy":true,"verified":true,"expected":1,"reported":1}'),
      async (url, seen) => {
        writeEnv(w, url, "s3cret");
        const r = await runAsync(w, {});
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

  it("a 401 (wrong key) fails closed", async () => {
    const w = world();
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    await withServer(
      () => '{"allowed":true}',
      async (url) => {
        writeEnv(w, url, "wrong");
        const r = await runAsync(w, {});
        expect(r.out).toContain("DECISION: window-unreachable");
      },
    );
    expect(head(w)).toBe(before);
  });
});

describe("--dry-run", () => {
  it("prints the decision and changes nothing", () => {
    const w = world();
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
    expect(run(w, {}, ["--dry-run"]).out).toContain("DECISION: up-to-date");
  });

  it("does not fast-forward a non-bot change", () => {
    const w = world();
    const before = head(w);
    push(w, "src/page.ts");
    expect(run(w, {}, ["--dry-run"]).out).toContain("DECISION: fast-forward-no-restart");
    expect(head(w)).toBe(before);
  });
});

describe("npm install fails: reset to the old commit, never restart", () => {
  it("resets, does not restart, and gives up on that commit after 3 attempts", () => {
    const w = world();
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    for (let i = 1; i <= 3; i++) {
      const r = run(w, { MT_NPM: w.npmFail });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`Attempt ${i} of 3`);
      expect(head(w)).toBe(before);
    }
    expect(calls(w).some((c) => c.startsWith("deploy"))).toBe(false);
    const r = run(w, { MT_NPM: w.npmFail });
    expect(r.status).toBe(0);
    expect(r.out).toContain("DECISION: skip-failed");
  });

  it("a newer commit on main is tried again", () => {
    const w = world();
    push(w, "whatsapp-bot/src/index.ts");
    for (let i = 0; i < 3; i++) run(w, { MT_NPM: w.npmFail });
    const fix = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w);
    expect(r.out).toContain("deployed OK");
    expect(head(w)).toBe(fix);
    expect(existsSync(failedFile(w))).toBe(false);
  });
});

describe("after the restart: health check and rollback", () => {
  it("no heartbeat from the new process rolls back, restarts on the old commit, and marks the commit", () => {
    const w = world();
    const before = head(w);
    const bad = push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_HEALTH: "unhealthy" });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("AUTODEPLOY ROLLBACK");
    expect(head(w)).toBe(before);
    expect(calls(w)).toEqual([
      `npm install --no-audit --no-fund ${bad.slice(0, 7)}`,
      `deploy 1 ${bad.slice(0, 7)}`,
      `npm install --no-audit --no-fund ${before.slice(0, 7)}`,
      `deploy 2 ${before.slice(0, 7)}`,
    ]);
    expect(readFileSync(failedFile(w), "utf8")).toContain(bad);
    // And it does not retry the bad commit every tick.
    const again = run(w);
    expect(again.out).toContain("DECISION: skip-failed");
    expect(calls(w)).toHaveLength(4);
  });

  it("deploy-pi.sh failing rolls back the same way", () => {
    const w = world();
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w, [1]) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("deploy-pi-failed");
    expect(r.out).toContain("AUTODEPLOY ROLLED BACK");
    expect(head(w)).toBe(before);
    expect(calls(w).filter((c) => c.startsWith("deploy"))).toHaveLength(2);
  });

  it("says a human is needed when the rollback restart fails too", () => {
    const w = world();
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_DEPLOY_CMD: deployCmd(w, [1, 2]) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("AUTODEPLOY ROLLBACK FAILED");
    expect(r.out).toContain("Human needed");
  });

  it("an unreachable health endpoint is not proof of health", () => {
    const w = world();
    const before = head(w);
    push(w, "whatsapp-bot/src/index.ts");
    const r = run(w, { MT_AUTODEPLOY_FAKE_HEALTH: "unreachable" });
    expect(r.out).toContain("AUTODEPLOY ROLLBACK");
    expect(head(w)).toBe(before);
  });
});

describe("guards", () => {
  it("refuses the test-only settings outside test mode", () => {
    const w = world();
    const r = spawnSync(SCRIPT_SH, [SCRIPT], {
      encoding: "utf8",
      env: { ...process.env, MT_AUTODEPLOY_TEST: "", MT_AUTODEPLOY_DEPLOY_CMD: "true" },
    });
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("test-only");
    expect(calls(w)).toEqual([]);
  });

  it("refuses to run from a HomeTenant checkout or with its lock", () => {
    const w = world();
    expect(run(w, { MT_AUTODEPLOY_LOCK: "/tmp/hometenant-autodeploy.lock" }).status).toBe(3);
  });

  it.skipIf(!HAS_FLOCK)("skips the tick while another run holds the lock", () => {
    const w = world();
    push(w, "whatsapp-bot/src/index.ts");
    const lock = path.join(w.dir, "lock");
    const holder = spawnSync("sh", ["-c", `flock -n ${lock} ${SCRIPT_SH} ${SCRIPT}`], {
      encoding: "utf8",
      env: { ...process.env, ...GIT_ENV, MT_AUTODEPLOY_TEST: "1", MT_AUTODEPLOY_ROOT: w.pi, MT_AUTODEPLOY_LOCK: lock },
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

  it("the defaults are ours: our lock and our unit, never HomeTenant's", () => {
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toContain('LOCK="${MT_AUTODEPLOY_LOCK:-/tmp/matchtime-autodeploy.lock}"');
    expect(src).toContain('sudo -n /bin/sh "$ROOT/scripts/deploy-pi.sh"');
    // Code lines (not comments) never name a HomeTenant unit, path or lock.
    const code = src.split("\n").filter((l) => !l.trimStart().startsWith("#"));
    const named = code.filter((l) => /hometenant/i.test(l) && !l.includes("*hometenant*") && !l.includes("HomeTenant's"));
    expect(named).toEqual([]);
  });
});
