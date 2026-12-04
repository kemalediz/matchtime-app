/**
 * e2e orchestrator — the ONLY supported way to run the suite.
 *
 *   npm run test:e2e            → full suite in parts: api/, rehearsal/, sim/ one folder
 *                                 per run, web/ in batches; each part DB up → schema →
 *                                 seed → playwright → server and DB down; one summary
 *   npm run test:e2e -- <args>  → args forwarded to `playwright test`
 *   npm run test:e2e:ui -- web/pay → Playwright UI mode on the specs a filter selects;
 *                                 a filter is required (--ui, --ui-host, --ui-port and
 *                                 --debug are refused without one: one dev server for
 *                                 the whole suite is the 10 to 12 GB shape)
 *
 * What it does, in order:
 *   0. Resolves THIS CHECKOUT's ports (helpers/ports.ts), prints them,
 *      takes the per-checkout run lock, and refuses to start if either
 *      port is held by anything this run did not start (helpers/
 *      preflight.ts). Two checkouts running the suite at once used to
 *      share both the database and the dev server and report plausible,
 *      wrong numbers without either run erroring — see PR #34.
 *   0b. Checks the MODEL seam against the mode (helpers/live-llm.ts).
 *      A live run proves it can reach Anthropic — and spends one token
 *      on EACH model the pipeline calls, before any work
 *      starts; a stubbed run proves it cannot. A keyless
 *      `test:corpus:live` used to score 8/47 in four seconds and PASS,
 *      every case having fallen through to `offlineVerdict`. Since §10
 *      step 8 deleted `offlineVerdict` the same misconfiguration shows
 *      up as SILENCE instead, which is harder to see, so the reach guard
 *      counts unowned messages too. For live runs every model call is
 *      metered on the way out, so the run can state what it really cost
 *      and fail if the answer is nothing.
 *   1. Starts an EMBEDDED Postgres (binaries from the `embedded-postgres`
 *      npm package) on this checkout's db port, data dir under .e2e/ —
 *      fully isolated, no Docker, no system Postgres, no prod anywhere.
 *   2. `prisma db push --accept-data-loss` against that DB (this repo uses
 *      db push, not migrations — see prisma.config.ts) + `prisma generate`
 *      if needed. The data dir persists, so a test DB built before a column
 *      left the schema still has it, and a plain push stops at "Use the
 *      --accept-data-loss flag" (every older checkout did after PR #411).
 *      The fixture world is reseeded every run, so dropping it is free. The
 *      flag comes only from helpers/schema-push.ts, which calls
 *      assertSafeTestDbUrl first: it can never reach a non-loopback URL,
 *      and schema-push.test.ts fails if any other harness file names it.
 *   3. Seeds the fixture world (e2e/helpers/seed.ts).
 *   4. Writes .env.e2e (gitignored) documenting the test DB URL + ports.
 *   5. Picks the server (helpers/server-mode.ts serverModeForRun): web
 *      specs get the PRODUCTION build, made in .e2e/next if the one there
 *      is stale; api/, sim/ and the web specs on NEEDS_DEV_SERVER keep
 *      `next dev`. Then runs `playwright test` with the full test env
 *      (helpers/env.ts); Playwright's webServer boots that server on this
 *      checkout's app port with that env, and never reuses a server it
 *      did not start.
 *   6. Kills whatever of this checkout's server is still alive, by pid,
 *      and stops the embedded Postgres with `pg_ctl stop`, then sweeps its
 *      processes by pid (data dir persists for fast re-runs).
 *
 *   `--batch <folder>...` repeats 1 to 6 for each small batch of spec
 *   files (helpers/batches.ts). Free system memory is checked before and
 *   during every build and batch; under the floor (6 GB) for ~30 s the run stops.
 */
import { config as loadEnv } from "dotenv";
import { DevApiKeyMissingError, forgetProductionApiKey, requireDevApiKey } from "./helpers/dev-api-key";

// Load the repo-root .env so ANTHROPIC_API_KEY_DEV is in scope before
// helpers/env builds the child overlay.
//
// THEN DROP THE PRODUCTION KEY. That `.env` also holds the key Vercel
// and the Pi use, and every child below is spawned with
// `{ ...process.env, ...overlay }`, so leaving it in scope is how the
// suite came to bill development calls to production: `helpers/env.ts`
// used to forward the orchestrator's own production key verbatim on a
// live run. A live run resolves ANTHROPIC_API_KEY_DEV instead (see
// `buildTestEnv`), and a stubbed run pins the key empty, so nothing
// here needs the production key for any purpose. See
// MDs/llm-spend-september-2026.md §6 item 1.
loadEnv();
forgetProductionApiKey();

// A LIVE club rehearsal (e2e/rehearsal/) is an ordinary live run: the
// developer key or nothing, checked before anything starts.
if (process.env.REHEARSAL_LIVE === "1") {
  if (!process.env.MT_REHEARSAL_SCENARIO) {
    console.error("[e2e] REHEARSAL_LIVE=1 needs MT_REHEARSAL_SCENARIO (the scenario to rehearse).");
    process.exit(2);
  }
  requireDevApiKey("a LIVE club rehearsal (REHEARSAL_LIVE=1)");
  process.env.MT_SIM_LIVE_LLM = "1";
}

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import {
  E2E,
  E2E_DB_URL,
  E2E_PORTS,
  REPO_ROOT,
  assertSafeTestDbUrl,
  buildTestEnv,
  rehearsalServerEnv,
} from "./helpers/env";
import { describePorts } from "./helpers/ports";
import { schemaPushArgs } from "./helpers/schema-push";
import { binPath, nodeTool } from "./helpers/node-cli";
import {
  FORCE_BUILD_ENV,
  SERVER_MODE_ENV,
  type ServerMode,
  buildFingerprint,
  buildIsCurrent,
  collectBuildInputs,
  distDirAbs,
  explicitServerMode,
  needsDevServer,
  serverModeForRun,
  selectionStartsServer,
  serverEnvFor,
  writeBuildStamp,
} from "./helpers/server-mode";
import {
  DEFAULT_BATCH_SIZE,
  type PartOutcome,
  UNBATCHED_ENV,
  batchPlaywrightArgs,
  fmtGb,
  formatRunSummary,
  MEMORY_GRACE_MS,
  MemoryFloorWatch,
  batchRunCommand,
  waitForMemoryFloor,
  minFreeBytes,
  parseBatchArgs,
  planBatches,
} from "./helpers/batches";
import {
  type SuitePart,
  allSpecFiles,
  forwardedFlagsProblem,
  fullSuiteCommands,
  interactiveFlagsProblem,
  partPlaywrightArgs,
  planFullSuite,
  resolveBatchPaths,
  resolveFilters,
  splitPlaywrightArgs,
  unbatchedWebRefusal,
  withPartOutputDir,
} from "./helpers/selection";
import {
  type PostmasterRecord,
  type Proc,
  MemoryStopKiller,
  RunPids,
  appServerLeftovers,
  clusterProcesses,
  descendantsOf,
  killVerified,
  listProcesses,
  confirmedPostmaster,
  listListeners,
  listeningPids,
  orphanedPostgresChildren,
  parsePostmasterPid,
  serverRoots,
} from "./helpers/procs";
import { clusterEncodingProblem, initdbFlagsFor } from "./helpers/pg-cluster";
import { stopOwnPostmaster, takePostmasterHandle } from "./helpers/pg-handle";
import {
  E2EPreflightError,
  acquireRunLock,
  assertAppPortAvailable,
  inspectDbPort,
} from "./helpers/preflight";
import {
  LIVE_ENV_FLAG,
  assertLiveLlmReady,
  assertSeamMatchesMode,
  describeProbe,
  isLiveRun,
} from "./helpers/live-llm";
import { AnthropicMeter } from "./replay/meter";

/**
 * The LLM half of the pre-flight, and the mirror image of the port
 * half: refuse to produce a measurement the run cannot actually make.
 *
 * Checked against the env the SERVER UNDER TEST will really see —
 * `{ ...process.env, ...buildTestEnv() }` — because the bug this exists
 * for lived in the gap between the overlay we send and the environment
 * the child inherits.
 */
async function assertLlmSeamReady(): Promise<void> {
  const childEnv = { ...process.env, ...buildTestEnv() };
  if (!isLiveRun()) {
    assertSeamMatchesMode("stub", childEnv);
    console.log(
      `[e2e] LLM: STUBBED — routes come from ${E2E.ROUTER_STUB_FILE}, facts from ` +
        `${E2E.EXTRACTOR_STUB_FILE}; ANTHROPIC_API_KEY is pinned empty, so this run cannot ` +
        `call a model or spend anything. (MT_TEST_DM_QA_STUB is set too, which makes ` +
        `dm-qa.ts answer with the scoped context itself — see e2e/helpers/stub.ts.)`,
    );
    return;
  }
  console.log("[e2e] LLM: LIVE requested — checking the seam before spending anything…");
  console.log(describeProbe(await assertLiveLlmReady({ childEnv })));
}

/** Thrown when a live run finishes without ever having called the model.
 *  Not a test failure — the tests may all have "passed"; that is the
 *  problem. */
class NotActuallyLiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotActuallyLiveError";
  }
}

/**
 * The self-describing half. A live run says, in its own output, exactly
 * how much model it used — and if the answer is "none", the run fails
 * no matter what Playwright reported. Zero calls plus a green Playwright
 * is the exact shape of the false green: a passing tick over a sweep
 * that never left the machine.
 */
function assertMeterSawTraffic(meter: AnthropicMeter, playwrightExitCode: number): void {
  const calls = meter.all;
  if (calls.length === 0) {
    const skipped = playwrightExitCode === 0;
    throw new NotActuallyLiveError(
      `e2e: this run declared ${LIVE_ENV_FLAG}=1 but made ZERO calls to the model.\n` +
        (skipped
          ? `  Playwright exited 0, so this would otherwise have been reported as a passing ` +
            `LIVE sweep. It measured nothing.\n`
          : `  Playwright also failed, so the run was broken before it got that far.\n`) +
        `  Either every spec selected was skipped (a live spec skips unless it is the one you ` +
        `named), or the server under test never reached the router or an extractor — which ` +
        `since §10 step 8 is exactly what "every route flag is off" looks like: no error, no ` +
        `verdict, just a bot that said nothing.\n` +
        `  Check the spec selection, and that no MT_TEST_ROUTER_STUB_FILE / ` +
        `MT_TEST_EXTRACTOR_STUB_FILE / MT_TEST_DM_QA_STUB is set in your shell. Step 7's ` +
        `four route flags default ON, so a *_ENGINE_ENABLED=0 left in the environment is the ` +
        `other thing that produces this.`,
    );
  }
  const sum = (f: (c: (typeof calls)[number]) => number) => calls.reduce((a, c) => a + f(c), 0);
  const n = (x: number) => x.toLocaleString("en-GB");
  console.log(
    `[e2e] LLM: LIVE confirmed — ${n(calls.length)} model call(s) billed: ` +
      `${n(sum((c) => c.inputTokens))} in / ${n(sum((c) => c.outputTokens))} out / ` +
      `${n(sum((c) => c.cacheReadTokens))} cache-read / ` +
      `${n(sum((c) => c.cacheWrite1hTokens + c.cacheWrite5mTokens))} cache-write tokens, ` +
      `$${sum((c) => c.costUsd).toFixed(4)} across ${[...new Set(calls.map((c) => c.model))].join(", ")}.`,
  );
}

/**
 * Run a .sql file against the isolated test database.
 *
 * `prisma db push` builds the e2e schema, and it creates tables and
 * columns but NEVER triggers — so anything the production migration
 * enforces with a trigger has to be applied here too, or the suite
 * tests a database that is missing exactly the guarantee under test.
 * Gated by `assertSafeTestDbUrl` like every other DB entry point.
 */
async function applySql(file: string): Promise<void> {
  const { Client } = await import("pg");
  assertSafeTestDbUrl(E2E_DB_URL);
  const client = new Client({ connectionString: E2E_DB_URL });
  await client.connect();
  try {
    await client.query(readFileSync(file, "utf8"));
  } finally {
    await client.end();
  }
}

/** Runs what `npx <argv>` would, but with this Node and the tool's own
 *  script (helpers/node-cli.ts): npx is a .cmd file on Windows, which spawn
 *  cannot start without a shell. */
function run(argv: string[], env: Record<string, string>): Promise<number> {
  const { cmd, args } = nodeTool(argv[0], argv.slice(1));
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: REPO_ROOT,
      stdio: "inherit",
      env: { ...process.env, ...env },
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

// ── server mode, memory floor, batches (owner's decision, 4 Dec 2026) ──
//
// `next dev` grew past 10 to 12 GB on Windows during the web specs and
// starved every other session; `--max-old-space-size` did not hold it. So:
// the suite runs against a PRODUCTION build (helpers/server-mode.ts),
// web specs run in small batches with a fresh server and Postgres each
// (helpers/batches.ts), everything a batch started is killed by pid when
// it ends (helpers/procs.ts), and the run stops the moment free system
// memory drops under the floor (6 GB unless MT_E2E_MIN_FREE_GB says) and stays there for ~30 s.

/** The floor was crossed. A stop, not a test failure: it says so and exits. */
class MemoryFloorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryFloorError";
  }
}

/** The production build failed, so no batch can run. */
class BuildFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildFailedError";
  }
}

let MIN_FREE = 0;

/**
 * Before a build or a part: free memory must be over the floor, now or
 * within ~30 s. CS2 runs on Hyper-V Dynamic Memory, so Windows' "total" is
 * only what the VM has been given so far, and Hyper-V adds memory as
 * demand rises: a low reading is re-sampled before it stops the run, and
 * what was seen is printed either way.
 */
async function awaitMemoryFloor(when: string): Promise<void> {
  const r = await waitForMemoryFloor({
    floor: MIN_FREE,
    readFree: () => os.freemem(),
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    now: () => Date.now(),
    stepMs: 3_000,
  });
  if (!r.ok) throw new MemoryFloorError(`${r.message}\n  (checked ${when})`);
  if (r.waitedMs > 0) {
    console.log(
      `[e2e] memory: free memory was under the ${fmtGb(MIN_FREE)} floor ${when}; after ${Math.round(r.waitedMs / 1000)} s ` +
        `it is back over (readings: ${r.readings.map(fmtGb).join(", ")}). Carrying on.`,
    );
  }
}

interface GuardedResult {
  code: number;
  /** Peak resident memory of the sampled process tree, in bytes. */
  peakRss: number;
  /** Set when the memory floor was crossed and the child was killed. */
  stopped: string | null;
  /** The pids seen under the child while it ran. */
  run: RunPids;
}

/** Sum the memory of the given roots' trees, counting each process once. */
function rssOfTrees(procs: Proc[], roots: number[]): number {
  const seen = new Set<number>();
  let total = 0;
  for (const r of roots)
    for (const p of descendantsOf(procs, r))
      if (!seen.has(p.pid)) {
        seen.add(p.pid);
        total += p.rss;
      }
  return total;
}

/** Kill a guarded child and everything of its run still alive, by pid and
 *  creation time (helpers/procs.ts RunPids.liveTree, killVerified), never
 *  by a tree kill. A root pid whose process was created after spawn()
 *  returned is a reused pid, and nothing under it is touched. */
async function killRunTree(run: RunPids): Promise<number[]> {
  return killVerified(run.liveTree(await listProcesses()));
}

const SAMPLE_INTERVAL_MS = 3_000;

/**
 * `run()`, guarded: the free-memory floor is checked every 2 s while the
 * child runs. Under the floor, Hyper-V gets ~30 s to add memory (the
 * readings are printed); still under it after that, the child and what it
 * started are killed by pid. `sample` picks whose memory is sampled every
 * 3 s for the peak the run reports: the child's own tree (the build), or
 * the Next server under this Playwright child (a batch). Every sample also
 * records the processes under the child, which is what the after-batch
 * sweep owns. Nothing is sampled or killed once the child has exited.
 */
function runGuarded(
  cmd: string,
  args: string[],
  env: Record<string, string>,
  opts: { label: string; sample: "child" | "server" },
): Promise<GuardedResult> {
  return new Promise((resolve, reject) => {
    // Nothing created before this moment can be this run's (helpers/procs.ts).
    const startedAt = Date.now();
    const child: ChildProcess = spawn(cmd, args, {
      cwd: REPO_ROOT,
      stdio: "inherit",
      env: { ...process.env, ...env },
    });
    // The child exists by now: a process under its pid created later is a reused pid.
    const spawnedAt = Date.now();
    let stopped: string | null = null;
    let finished = false;
    let peakRss = 0;
    let sampling = false;
    // Every process seen under this child: how the after-batch sweep knows
    // the server is this run's (helpers/procs.ts RunPids), never by binary path.
    const run = new RunPids(child.pid ?? -1, {
      runStartedMs: startedAt,
      spawnedAtMs: spawnedAt,
      sampleIntervalMs: SAMPLE_INTERVAL_MS,
    });
    const watch = new MemoryFloorWatch(MIN_FREE);
    let warned = false;
    // After a memory stop: the verified tree kill, then the direct child by
    // its handle, retried every tick while the child is alive (helpers/procs.ts).
    const killer = new MemoryStopKiller(
      () => killRunTree(run),
      () => child.kill(),
      () => !finished && child.exitCode === null && child.signalCode === null,
    );
    const memTimer = setInterval(() => {
      if (finished) return;
      if (stopped) {
        void killer.tick();
        return;
      }
      const free = os.freemem();
      const v = watch.observe(free, Date.now());
      if (v.state === "ok") {
        if (warned) console.log(`[e2e] memory: free memory is back over the ${fmtGb(MIN_FREE)} floor (${fmtGb(free)}).`);
        warned = false;
        return;
      }
      if (v.state === "waiting") {
        if (!warned) {
          console.warn(
            `\n[e2e] memory: free memory ${fmtGb(free)} is under the ${fmtGb(MIN_FREE)} floor during ${opts.label}; ` +
              `waiting up to ${MEMORY_GRACE_MS / 1000} s for Hyper-V Dynamic Memory to add more.`,
          );
          warned = true;
        }
        return;
      }
      stopped = `${v.message}\n  (crossed during ${opts.label})`;
      console.error(
        `\n[e2e] free memory stayed under the ${fmtGb(MIN_FREE)} floor during ${opts.label}: ` +
          `killing pid ${child.pid} and what it started, one verified pid at a time.`,
      );
      void killer.tick();
    }, 2_000);
    const sampleTimer = setInterval(async () => {
      if (sampling || finished) return;
      sampling = true;
      try {
        const procs = await listProcesses();
        if (finished) return; // the child exited while this sample ran
        run.observe(procs);
        const root = procs.find((p) => p.pid === child.pid);
        const roots =
          !root || !run.owns(root)
            ? []
            : opts.sample === "child"
              ? [root.pid]
              : serverRoots(procs, root.pid, E2E.APP_PORT).map((p) => p.pid);
        peakRss = Math.max(peakRss, rssOfTrees(procs, roots));
      } catch {
        // A missed sample is not worth failing a run over.
      } finally {
        sampling = false;
      }
    }, SAMPLE_INTERVAL_MS);
    const done = () => {
      finished = true;
      clearInterval(memTimer);
      clearInterval(sampleTimer);
    };
    child.on("error", (err) => {
      done();
      reject(err);
    });
    child.on("exit", (code) => {
      done();
      resolve({ code: code ?? 1, peakRss, stopped, run });
    });
  });
}

/**
 * Make the production build in `.e2e/next`, unless the one there was made
 * from the same sources and the same env (helpers/server-mode.ts). Runs
 * with the database up and seeded, so a page Next renders at build time
 * sees the same world the server will.
 *
 * The env is the server's own overlay (buildTestEnv + rehearsalServerEnv +
 * the dist dir), with the model key and the meter pinned EMPTY: a build
 * never spends, whatever the run is. The server reads both at request
 * time, so a live run's server still gets them (playwright.config.ts).
 */
async function ensureProductionBuild(): Promise<void> {
  const overlay: Record<string, string> = {
    ...buildTestEnv(),
    ...rehearsalServerEnv(),
    ...serverEnvFor("prod"),
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_BASE_URL: "",
    MT_E2E_LIVE_METER_PORT: "",
    MT_REPLAY_METER_PORT: "",
  };
  const fpEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith("NEXT_PUBLIC_") && v !== undefined) fpEnv[k] = v;
  Object.assign(fpEnv, overlay);
  const fingerprint = buildFingerprint({ files: collectBuildInputs(REPO_ROOT), env: fpEnv });
  const dist = distDirAbs(REPO_ROOT);

  if (process.env[FORCE_BUILD_ENV] !== "1" && buildIsCurrent(REPO_ROOT, fingerprint)) {
    console.log(`[e2e] server: production build in ${dist} is current (same sources, same env); reusing it.`);
    return;
  }
  await awaitMemoryFloor("before the production build");
  console.log(`[e2e] server: building the production bundle into ${dist} (next build, test env)…`);
  const t0 = Date.now();
  const r = await runGuarded(process.execPath, [binPath("next"), "build"], overlay, {
    label: "the production build",
    sample: "child",
  });
  if (r.stopped) throw new MemoryFloorError(r.stopped);
  if (r.code !== 0) {
    throw new BuildFailedError(
      `e2e: the production build failed (exit ${r.code}), so no spec was run.\n` +
        `  The output above says why. To run against the dev server instead: ${SERVER_MODE_ENV}=dev.`,
    );
  }
  writeBuildStamp(REPO_ROOT, fingerprint);
  console.log(
    `[e2e] server: build done in ${Math.round((Date.now() - t0) / 1000)} s, peak build memory ${fmtGb(r.peakRss)}.`,
  );
}

/**
 * After a batch: kill, by pid, whatever this run started that is still
 * alive (Playwright normally stops its server; on Windows the server has
 * outlived it). Ours means one of the pids seen under this run's
 * Playwright child, or a listener descending from one (helpers/procs.ts
 * RunPids), never "runs a next binary", which in a worktree sharing the
 * main checkout's node_modules names the wrong checkout. A listener on the
 * port that this run did not start is never touched, only reported.
 */
async function sweepAppServer(run: RunPids | null): Promise<void> {
  const procs = await listProcesses();
  const listeners = await listeningPids(E2E.APP_PORT);
  const { ours, foreign } = run ? appServerLeftovers(procs, listeners, run) : { ours: [], foreign: procs.filter((p) => listeners.includes(p.pid)) };
  const targets = new Map<number, Proc>();
  for (const p of [...ours, ...(run?.stillAlive(procs) ?? [])])
    for (const d of descendantsOf(procs, p.pid)) targets.set(d.pid, d);
  if (targets.size) {
    console.log(`[e2e] killing leftover process(es) of this run, one verified pid at a time: ${[...targets.keys()].join(", ")}.`);
    await killVerified([...targets.values()]);
  }
  if (foreign.length) {
    console.warn(
      `[e2e] WARNING: app port ${E2E.APP_PORT} is held by pid(s) ${foreign.map((p) => p.pid).join(", ")}, ` +
        `which this run did not start. Left alone.`,
    );
  }
}

/** The postmaster this checkout's postmaster.pid names: pid and start time. */
function readPostmasterRecord(): PostmasterRecord | undefined {
  try {
    return parsePostmasterPid(readFileSync(path.join(E2E.DATA_DIR, "postmaster.pid"), "utf8"));
  } catch {
    return undefined;
  }
}

async function pgCtlBinary(): Promise<string | null> {
  const plat = process.platform === "win32" ? "windows" : process.platform;
  try {
    const mod = (await import(`@embedded-postgres/${plat}-${process.arch}`)) as { pg_ctl?: string };
    return mod.pg_ctl && existsSync(mod.pg_ctl) ? mod.pg_ctl : null;
  } catch {
    return null;
  }
}

/** Postmaster handles this process holds. At exit each one still alive is
 *  stopped by its handle (TerminateProcess on Windows: that one process,
 *  never a reusable pid, never a tree), so a Ctrl-C mid-part leaves no
 *  postmaster behind; its workers notice and exit, or the next run reaps them. */
const heldPostmasters = new Set<ChildProcess>();
process.on("exit", () => {
  for (const c of heldPostmasters) if (c.exitCode === null && c.signalCode === null) c.kill();
});

function holdPostmaster(child: ChildProcess | undefined): ChildProcess | undefined {
  if (child) {
    heldPostmasters.add(child);
    child.once("exit", () => heldPostmasters.delete(child));
  }
  return child;
}

/**
 * Stop this checkout's cluster and leave nothing behind. Never pg.stop():
 * on Windows that is `taskkill /f /t` on a pid, and embedded-postgres's
 * exit hook runs it for every instance still holding one (the harness took
 * the handle away at start, helpers/pg-handle.ts).
 *
 * `pg_ctl stop -m fast` first: a clean shutdown, after which the
 * postmaster's children exit on their own. pg_ctl signals whatever pid
 * postmaster.pid names, so it is sent only when that pid is still OUR
 * postmaster (helpers/procs.ts confirmedPostmaster: a postgres process
 * created no later than the file's start time, not serving another data
 * dir); a reused pid could be another cluster's postmaster. Then, if the
 * postmaster this run started is still alive, it is stopped by the handle
 * Node holds. Then every process of this cluster still alive is killed by
 * pid: the postmaster serving THIS checkout's .e2e/pgdata, its children,
 * and the orphaned children of the dead postmaster postmaster.pid still
 * names that are tied to this checkout's db port (helpers/procs.ts
 * clusterProcesses; never by binary path).
 */
async function stopPostgres(pgChild: ChildProcess | undefined): Promise<void> {
  const recorded = readPostmasterRecord();
  const pgCtl = await pgCtlBinary();
  await stopOwnPostmaster({
    child: pgChild,
    confirmed: async () => !!pgCtl && !!confirmedPostmaster(await listProcesses(), E2E.DATA_DIR, recorded),
    pgCtlStop: () =>
      new Promise<void>((resolve) =>
        execFile(pgCtl!, ["stop", "-D", E2E.DATA_DIR, "-m", "fast", "-w", "-t", "30"], { windowsHide: true }, () =>
          resolve(),
        ),
      ),
  });
  const procs = await listProcesses();
  const tie = { dbPort: E2E.DB_PORT, listeners: await listListeners() };
  const leftovers = clusterProcesses(procs, E2E.DATA_DIR, recorded, tie);
  if (leftovers.length) {
    console.log(`[e2e] killing leftover Postgres process(es), one verified pid at a time: ${leftovers.map((p) => p.pid).join(", ")}.`);
    await killVerified(leftovers);
  }
}

/** Before a batch: an orphaned child of this checkout's Postgres (its
 *  postmaster gone) still holds the db port and answers nothing, so the
 *  preflight could only refuse. It is ours when its parent is the dead
 *  postmaster this checkout's postmaster.pid names AND it is tied to this
 *  checkout's db port (helpers/procs.ts orphanedPostgresChildren); kill it. */
async function reapOrphanedPostgres(): Promise<void> {
  const procs = await listProcesses();
  const tie = { dbPort: E2E.DB_PORT, listeners: await listListeners() };
  const orphans = orphanedPostgresChildren(procs, E2E.DATA_DIR, readPostmasterRecord(), tie);
  if (orphans.length) {
    console.log(`[e2e] killing orphaned Postgres child pid(s) ${orphans.map((p) => p.pid).join(", ")} (their postmaster is gone).`);
    await killVerified(orphans);
  }
}

async function main(): Promise<number> {
  // Say where this run lives BEFORE anything else, so every log, report
  // and pasted scoreboard can be traced back to the world it came from.
  console.log(`[e2e] ${describePorts(E2E_PORTS)}`);

  // Batch mode: `--batch <folder or spec>...`; everything else is one run.
  const argv = process.argv.slice(2);
  const batchMode = argv[0] === "--batch";
  const e2eRoot = path.join(REPO_ROOT, "e2e");
  let singleMode: ServerMode = "dev";
  // An unbatched run's selection, RESOLVED to the spec files Playwright
  // will run (helpers/selection.ts): `web/play` also selects play-signup,
  // which needs the dev server, so the argument's spelling decides nothing.
  // A filter that selects no spec file is refused: it is a typo, or a flag's
  // value read as a filter (`-u changed` once ran all 405 specs on one server).
  const { filters, flags } = splitPlaywrightArgs(argv);
  let resolved: string[] = [];
  try {
    explicitServerMode(); // a garbage MT_E2E_SERVER stops here, before anything
    MIN_FREE = minFreeBytes();
    if (!batchMode) {
      resolved = filters.length ? resolveFilters(e2eRoot, allSpecFiles(e2eRoot), filters) : [];
      singleMode = serverModeForRun({ files: resolved });
    }
  } catch (err) {
    throw new E2EPreflightError((err as Error).message);
  }
  console.log(
    `[e2e] server: web specs on the PRODUCTION build (next build into .e2e/next, then next start); ` +
      `api/, sim/ and the web specs that need the who-is-who stub on next dev ` +
      `(helpers/server-mode.ts). ${SERVER_MODE_ENV}=dev|prod overrides.`,
  );
  console.log(`[e2e] memory floor: stops if free system memory drops under ${fmtGb(MIN_FREE)} (now ${fmtGb(os.freemem())} free).`);

  let batches: string[][] = [];
  let batchArgs: ReturnType<typeof parseBatchArgs> | null = null;
  if (batchMode) {
    try {
      batchArgs = parseBatchArgs(argv.slice(1));
    } catch (err) {
      throw new E2EPreflightError((err as Error).message);
    }
    const flagProblem = forwardedFlagsProblem(batchArgs.passthrough, "batch");
    if (flagProblem) throw new E2EPreflightError(flagProblem);
    try {
      batches = planBatches(resolveBatchPaths(e2eRoot, batchArgs.dirs), batchArgs.size, needsDevServer);
    } catch (err) {
      throw new E2EPreflightError((err as Error).message);
    }
    if (batchArgs.start > batches.length) {
      throw new E2EPreflightError(`e2e: --start ${batchArgs.start} is past the last batch (${batches.length}).`);
    }
  } else if (filters.length > 0) {
    // Counted on the resolved files, so no spelling of the filter (web,
    // e2e/web, eb/, web/p, .) puts more than a batch of web specs on one server.
    const refusal = unbatchedWebRefusal(resolved, DEFAULT_BATCH_SIZE, filters, flags);
    if (refusal && process.env[UNBATCHED_ENV] !== "1") {
      throw new E2EPreflightError(`${refusal}\n  (${UNBATCHED_ENV}=1 overrides, if you really mean it.)`);
    }
    console.log(`[e2e] selection: ${resolved.length} spec file(s) match ${filters.join(" ")}.`);
  }
  // The unscoped run (no filter, no --batch) is the whole suite, in parts:
  // one folder per run for api/, rehearsal/ and sim/, web/ in batches.
  // One server for everything put the web specs on next dev, which is what
  // used 10 to 12 GB. `--list` starts no server, so it stays one run. An
  // interactive flag (--ui, --ui-host, --ui-port, --debug) with no filter is
  // refused: it would serve the whole suite from one next dev server.
  if (!batchMode) {
    const interactive = interactiveFlagsProblem(flags, filters);
    if (interactive) throw new E2EPreflightError(interactive);
  }
  const fullSuite: SuitePart[] | null =
    !batchMode && filters.length === 0 && !argv.includes("--list")
      ? planFullSuite(allSpecFiles(e2eRoot), DEFAULT_BATCH_SIZE, needsDevServer)
      : null;
  if (fullSuite) {
    const flagProblem = forwardedFlagsProblem(flags, "full");
    if (flagProblem) throw new E2EPreflightError(flagProblem);
  }

  // Is the model seam wired the way the flag claims? This runs BEFORE
  // the run lock, before Postgres, before anything is written — a run
  // that cannot reach the model it says it is measuring must cost
  // nothing and change nothing. See helpers/live-llm.ts for the four
  // holes this closes and the false green that motivated them.
  await assertLlmSeamReady();

  assertSafeTestDbUrl(E2E_DB_URL);
  mkdirSync(path.dirname(E2E.DATA_DIR), { recursive: true });

  // Preflight comes before any side effect: nothing is written and no
  // process is started until we know the resources are ours.
  const releaseLock = acquireRunLock(E2E.RUN_LOCK, {
    checkout: REPO_ROOT,
    appPort: E2E.APP_PORT,
    dbPort: E2E.DB_PORT,
  });
  try {
    if (fullSuite) return await runFullSuite(fullSuite, flags);
    if (!batchMode) return await runSuite(argv, "the run", singleMode);
    return await runBatches(batches, batchArgs!);
  } finally {
    releaseLock();
  }
}

/** One part of a batched or full-suite run, ready to go. */
interface PlannedPart {
  label: string;
  mode: ServerMode;
  /** The part's `playwright test` arguments, its own --output included. */
  args: string[];
  /** The line printed as the part starts. */
  heading: string;
  /** How to run this part again on its own. */
  rerun: string;
  /** How to carry on from this part after a stop. */
  resume: string;
}

const firstLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 200);

/**
 * Run the parts in order, each on its own server and Postgres (runSuite).
 * A failed part does not stop the rest. A memory stop or an error does: the
 * summary is printed first, listing what passed, what failed and what never
 * ran, with where to resume, and then the stop is rethrown (a memory stop
 * still exits 3).
 */
async function runParts(title: string, parts: PlannedPart[]): Promise<number> {
  const outcomes: PartOutcome[] = parts.map((p) => ({ label: p.label, status: "not run" }));
  const hint = () => {
    const out: string[] = [];
    const halted = outcomes.findIndex((o) => o.status === "stopped" || o.status === "errored");
    const failed = parts.filter((_, i) => outcomes[i].status === "failed");
    if (failed.length) out.push(`\n  Re-run a failed part: ${failed.map((p) => p.rerun).join(" ; ")}`);
    if (halted >= 0) out.push(`\n  Resume from ${parts[halted].label}: ${parts[halted].resume}`);
    return out.join(" ") || undefined;
  };
  for (const [i, part] of parts.entries()) {
    console.log(`\n[e2e] ── ${part.heading}`);
    try {
      await awaitMemoryFloor(`before ${part.label}`);
      const code = await runSuite(part.args, part.label, part.mode);
      outcomes[i] = { label: part.label, status: code === 0 ? "passed" : "failed", code };
      console.log(`[e2e] ── ${part.label} ${code === 0 ? "passed" : `FAILED (exit ${code})`}.`);
    } catch (err) {
      const memory = err instanceof MemoryFloorError;
      outcomes[i] = {
        label: part.label,
        status: memory ? "stopped" : "errored",
        detail: memory ? "free memory under the floor" : firstLine(err),
      };
      console.log(`\n${formatRunSummary(title, outcomes, hint())}`);
      throw err;
    }
  }
  console.log(`\n${formatRunSummary(title, outcomes, hint())}`);
  return outcomes.every((o) => o.status === "passed") ? 0 : 1;
}

/**
 * The whole suite, part by part: api/, rehearsal/ and sim/ one folder per
 * run, then web/ in the same batches as `npm run test:e2e:web`. Each part
 * gets its own server, Postgres and output folder.
 */
async function runFullSuite(parts: SuitePart[], flags: string[]): Promise<number> {
  const folders = parts.filter((p) => p.kind === "folder").map((p) => p.label);
  const webBatches = parts.length - folders.length;
  console.log(
    `[e2e] full suite: ${parts.length} part(s): ${folders.join(", ")} one folder per run (next dev), ` +
      `then web/ in ${webBatches} batch(es) of up to ${DEFAULT_BATCH_SIZE}. ` +
      `Each part gets a fresh server and Postgres, stopped by pid afterwards.`,
  );
  // Rerun and resume commands keep the forwarded flags (helpers/selection.ts).
  const commands = fullSuiteCommands(parts, flags);
  const planned = parts.map((part, i): PlannedPart => {
    const mode = serverModeForRun({ files: part.files });
    return {
      label: part.label,
      mode,
      args: partPlaywrightArgs(part, withPartOutputDir(flags, part.label)),
      heading:
        `part ${i + 1}/${parts.length}: ${part.label} ` +
        `(${mode === "prod" ? "production server" : "next dev"}, ${part.files.length} spec file(s))`,
      rerun: commands[i].rerun,
      resume: commands[i].resume,
    };
  });
  return runParts("full suite", planned);
}

async function runBatches(batches: string[][], args: ReturnType<typeof parseBatchArgs>): Promise<number> {
  const total = batches.length;
  const last = Math.min(args.end ?? total, total);
  console.log(
    `[e2e] batches: ${total} of up to ${args.size} spec file(s) from ${args.dirs.join(", ")}` +
      (args.start > 1 || last < total ? `; running ${args.start} to ${last}` : "") +
      `. Each gets a fresh server and Postgres, stopped by pid afterwards.`,
  );
  const planned: PlannedPart[] = [];
  for (let i = args.start; i <= last; i++) {
    const files = batches[i - 1];
    const mode = serverModeForRun({ files });
    const label = `batch ${i}/${total}`;
    planned.push({
      label,
      mode,
      args: batchPlaywrightArgs(files, withPartOutputDir(args.passthrough, label)),
      heading: `${label} (${mode === "prod" ? "production server" : "next dev"}): ${files.join(" ")}`,
      // Whole commands: the folders, --size and the forwarded flags.
      rerun: batchRunCommand(args, i, i),
      resume: batchRunCommand(args, i, args.end ?? undefined),
    });
  }
  return runParts("batches", planned);
}

async function runSuite(pwSelection: string[], label: string, mode: ServerMode): Promise<number> {
  /** The pids seen under this run's Playwright child: what the sweep may kill. */
  let runPids: RunPids | null = null;
  if (selectionStartsServer(pwSelection)) {
    console.log(`[e2e] server for ${label}: ${mode === "prod" ? "production build (next start)" : "next dev"}.`);
  }
  await reapOrphanedPostgres();
  await assertAppPortAvailable(E2E.APP_PORT);
  const dbPort = await inspectDbPort({
    port: E2E.DB_PORT,
    dataDir: E2E.DATA_DIR,
    user: E2E.DB_USER,
    password: E2E.DB_PASSWORD,
  });

  // Document the URL for humans / ad-hoc psql (gitignored).
  writeFileSync(
    path.join(REPO_ROOT, ".env.e2e"),
    `# Generated by e2e/run.ts — ISOLATED local test database (embedded Postgres).\n` +
      `# Never points at prod. Safe to delete; recreated on every run.\n` +
      `# Ports are derived from this checkout's path (e2e/helpers/ports.ts).\n` +
      `DATABASE_URL=${E2E_DB_URL}\nDIRECT_URL=${E2E_DB_URL}\n` +
      `MT_E2E_APP_PORT=${E2E.APP_PORT}\nMT_E2E_DB_PORT=${E2E.DB_PORT}\n`,
  );

  const pgLogFile = process.env.MT_PG_LOG || null;
  const pgLog = (m: unknown) => {
    if (pgLogFile) appendFileSync(pgLogFile, `${String(m)}\n`);
  };
  const pg = new EmbeddedPostgres({
    databaseDir: E2E.DATA_DIR,
    user: E2E.DB_USER,
    password: E2E.DB_PASSWORD,
    port: E2E.DB_PORT,
    persistent: true,
    // UTF-8 on Windows too, whose locale would otherwise give WIN1252
    // (helpers/pg-cluster.ts). An empty list elsewhere: nothing changes.
    initdbFlags: initdbFlagsFor(process.platform),
    // MT_PG_LOG=<file>, for investigating a lock problem only: the server's
    // own log is appended to that file, with every lock wait of a second or
    // more reported (`log_lock_waits`: who holds, who waits, on which row,
    // in which statement) beside any deadlock. Unset, as in every ordinary
    // run, the server is started exactly as before and its log is dropped.
    ...(pgLogFile ? { postgresFlags: ["-c", "log_lock_waits=on"] } : {}),
    onLog: pgLog,
    onError: pgLog,
  });

  // The ONLY cluster this run will use is one it started, or one the
  // preflight proved is this checkout's own (left up by a crashed run).
  // The previous code caught a failed start() and reused whatever was on
  // the port without checking whose it was — and embedded-postgres
  // rejects with `undefined`, so the warning it printed said nothing.
  // The postmaster's child handle, taken out of embedded-postgres the moment
  // start() returns (helpers/pg-handle.ts): the library's exit hook would
  // otherwise `taskkill /f /t` whatever pid the instance still holds.
  let pgChild: ChildProcess | undefined;
  if (dbPort.kind === "ours") {
    console.log(`[e2e] reusing this checkout's cluster, already running at ${dbPort.dataDir}.`);
  } else {
    if (!existsSync(path.join(E2E.DATA_DIR, "PG_VERSION"))) {
      console.log("[e2e] initialising embedded Postgres cluster…");
      await pg.initialise();
    }
    console.log(`[e2e] starting embedded Postgres on 127.0.0.1:${E2E.DB_PORT}…`);
    try {
      await pg.start();
      pgChild = holdPostmaster(takePostmasterHandle(pg));
    } catch (err) {
      // A failed start leaves the instance holding a dead child's pid: take it too.
      const failed = takePostmasterHandle(pg);
      if (failed && failed.exitCode === null && failed.signalCode === null) failed.kill();
      // embedded-postgres rejects with `undefined` on a bind failure.
      throw new E2EPreflightError(
        `e2e: could not start the embedded Postgres on 127.0.0.1:${E2E.DB_PORT} ` +
          `(data dir ${E2E.DATA_DIR}).\n` +
          `  Something took the port between the preflight and the start, or the cluster ` +
          `is damaged.\n` +
          `  Who has it:  lsof -nP -iTCP:${E2E.DB_PORT} -sTCP:LISTEN\n` +
          `  underlying error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  try {
    // Ensure the test database exists.
    const client = pg.getPgClient("postgres");
    await client.connect();
    const existsRes = await client.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [E2E.DB_NAME]);
    if (existsRes.rowCount === 0) {
      await client.query(`CREATE DATABASE ${E2E.DB_NAME}`);
      console.log(`[e2e] created database ${E2E.DB_NAME}`);
    }
    const encRes = await client.query(
      `SELECT pg_encoding_to_char(encoding) AS enc FROM pg_database WHERE datname = $1`,
      [E2E.DB_NAME],
    );
    const encProblem = clusterEncodingProblem(String(encRes.rows[0]?.enc ?? ""), E2E.DATA_DIR);
    if (encProblem) {
      await client.end();
      throw new E2EPreflightError(encProblem);
    }
    await client.end();

    const dbEnv = { DATABASE_URL: E2E_DB_URL, DIRECT_URL: E2E_DB_URL };

    // Prisma client (src/generated/prisma) — generate if missing.
    if (!existsSync(path.join(REPO_ROOT, "src", "generated", "prisma"))) {
      console.log("[e2e] generating Prisma client…");
      const gen = await run(["prisma", "generate"], dbEnv);
      if (gen !== 0) return gen;
    }

    // --accept-data-loss, via schemaPushArgs, which refuses any URL that
    // is not this checkout's loopback test DB. See the header, step 2.
    console.log("[e2e] applying schema (prisma db push --accept-data-loss, local test DB only)…");
    const push = await run(schemaPushArgs(E2E_DB_URL), dbEnv);
    if (push !== 0) return push;

    // `db push` creates tables and columns; it never creates TRIGGERS.
    // The append-only guarantee on "AttendanceEvent" IS a trigger, so
    // without this the test database would silently allow the one thing
    // production forbids — and the spec asserting it cannot be updated
    // or deleted would pass against a table with no guard at all.
    // Idempotent; the file is the same DDL as the production migration.
    console.log("[e2e] arming the AttendanceEvent append-only trigger…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "attendance-event-append-only.sql"));

    // Same reason: the club-approval invariant ("the bot can only be ON
    // for an approved club") is a CHECK constraint, which db push never
    // creates. Idempotent; the same DDL as the production migration.
    console.log("[e2e] arming the club-approval CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "org-approval-check.sql"));

    // And the admin-channel invariants (slice 2a): a mode is one of three,
    // and a club's admin group is never its own community group.
    console.log("[e2e] arming the admin-channel CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "admin-channel-check.sql"));
    // And the organiser-pick settings (slice 2b): each one of its choices.
    console.log("[e2e] arming the organiser-pick CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "organiser-pick-check.sql"));
    // And the club fee billing invariants (slice B1): a state is one of
    // six, a plan one of three, a custom price only on a custom plan, and
    // a Free plan is always exempt.
    console.log("[e2e] arming the club-billing CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "org-billing-check.sql"));
    // And the billing month's (slice P1): a month state is one of ten, an
    // amount is never under Stripe's 30p, and a charged month names its invoice.
    console.log("[e2e] arming the club-billing-month CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "club-billing-month-check.sql"));
    // And the monthly squad's (slice 2): a squad mode is one of two, a
    // credit rule one of three, a month starts on the 1st and is in one of
    // four states, and no count is ever negative.
    console.log("[e2e] arming the monthly-squad CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "monthly-squad-check.sql"));
    // And "approved but setting up" (go-live slice S1): a stage is one of
    // two, and the bot is never on for a club that is still setting up.
    console.log("[e2e] arming the setup-stage CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "org-setup-check.sql"));
    // And the partner clubs' (cross-club ask, slice S1): each setting and
    // status one of its values, a club never its own partner, a guest
    // membership with both marks or neither, and one open ask per match
    // and partner club.
    console.log("[e2e] arming the partner-ask CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "partner-ask-check.sql"));
    // And the local player pool's (slice L1, 2026-10-24): every enum column
    // one of its values, each record's fields agreeing with its state, and
    // one open pool ask per match and club, one open invitation per club
    // and person. After the partner file, which owns the guest CHECK.
    console.log("[e2e] arming the player-pool CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "pool-check.sql"));
    // And the WhatsApp Cloud API tables' (PR C2, 2026-11-04): a job's and
    // an inbound message's channel is one of the two numbers, a template
    // has its name and language together, Meta's spellings and categories.
    console.log("[e2e] arming the Cloud API CHECK constraints…");
    await applySql(path.join(REPO_ROOT, "prisma", "sql", "cloud-api-check.sql"));

    console.log("[e2e] seeding fixture world…");
    const seedCode = await run(["tsx", "e2e/helpers/seed-cli.ts"], {
      MT_E2E_DATABASE_URL: E2E_DB_URL,
    });
    if (seedCode !== 0) return seedCode;

    // ── the wire, for live runs ──────────────────────────────────────
    // A live sweep has to be able to SHOW it was live. The metering
    // proxy already exists (e2e/replay/meter.ts) and forwards every
    // Anthropic call verbatim while banking the `usage` block, so every
    // live run now goes through it: the orchestrator can then state how
    // many calls were really made and what they cost — and refuse the
    // run outright if the answer is none.
    //   MT_REPLAY_METER_PORT → the replay spec owns its own proxy; leave it be.
    //   MT_E2E_NO_METER=1    → opt out (the reach assertion in the live
    //                          specs is then the only backstop).
    let meter: AnthropicMeter | null = null;
    if (isLiveRun() && !process.env.MT_REPLAY_METER_PORT && process.env.MT_E2E_NO_METER !== "1") {
      meter = new AnthropicMeter();
      const url = await meter.listen(0);
      process.env.MT_E2E_LIVE_METER_PORT = new URL(url).port;
      console.log(`[e2e] LLM: metering every model call through ${url} (measured, not estimated).`);
    }

    // The production build, made once and reused while its inputs hold.
    // After the seed, so the database it may read at build time is up.
    if (mode === "prod" && selectionStartsServer(pwSelection)) await ensureProductionBuild();

    console.log("[e2e] running Playwright…");
    const { cmd, args } = nodeTool("playwright", ["test", ...pwSelection]);
    try {
      // MT_E2E_SERVER carries this run's resolved mode to playwright.config.ts.
      const r = await runGuarded(
        cmd,
        args,
        { ...buildTestEnv(), MT_E2E: "1", [SERVER_MODE_ENV]: mode },
        { label, sample: "server" },
      );
      runPids = r.run;
      if (r.stopped) throw new MemoryFloorError(r.stopped);
      if (selectionStartsServer(pwSelection)) {
        console.log(
          `[e2e] server: peak memory of the Next server (${mode === "prod" ? "next start" : "next dev"}) during ${label}: ` +
            `${fmtGb(r.peakRss)} (sampled every 3 s).`,
        );
      }
      if (meter) assertMeterSawTraffic(meter, r.code);
      return r.code;
    } finally {
      await meter?.close();
    }
  } finally {
    await sweepAppServer(runPids).catch((err) => console.warn(`[e2e] could not sweep the app port: ${String(err)}`));
    console.log("[e2e] stopping embedded Postgres…");
    await stopPostgres(pgChild).catch((err) => console.warn(`[e2e] could not stop Postgres cleanly: ${String(err)}`));
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    // A preflight refusal is a decision, not a crash: print the message
    // it was written to be read, not a stack trace nobody needs.
    if (
      err instanceof E2EPreflightError ||
      err instanceof NotActuallyLiveError ||
      err instanceof DevApiKeyMissingError ||
      err instanceof MemoryFloorError ||
      err instanceof BuildFailedError
    )
      console.error(`\n${err.message}\n`);
    else console.error("[e2e] fatal:", err);
    // A memory stop exits 3, so a caller can tell "stopped to protect the
    // machine" from "a test failed".
    process.exit(err instanceof MemoryFloorError ? 3 : 1);
  },
);
