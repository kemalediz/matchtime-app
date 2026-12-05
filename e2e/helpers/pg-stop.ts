/**
 * Start and stop an embedded Postgres cluster the one safe way, for every
 * harness that runs one: e2e/run.ts, the isolation probe and the isolation
 * tests.
 *
 * Never pg.stop(). On Windows that is `taskkill /pid <pid> /f /t`: a tree
 * kill by a pid Windows may already have reused, and embedded-postgres's
 * exit hook runs it again for every instance still holding a pid
 * (helpers/pg-handle.ts). It also hard-kills the postmaster, and on CS2
 * that left the PG 18 `io_worker` children alive, orphaned, still holding
 * the cluster's shared memory segment (`Global\PostgreSQL:<data dir>`).
 * The next initdb or start on the same data dir then waits 10 s per try for
 * that segment to go away (win32_shmem.c) and gives up, which is why the
 * isolation tests were flaky. Seen 5 Dec 2026: two io_workers orphaned by
 * one run of isolation.test.ts, and the next run's initdb of own-pgdata
 * timed out at 120 s.
 *
 * So: take the child handle the moment start() returns, then stop with
 * `pg_ctl stop -m fast` (a clean shutdown: every child exits on its own and
 * the segment goes with it) when postmaster.pid still names our postmaster,
 * the handle Node holds if that did not stop it, and finally a pid plus
 * creation time sweep of whatever of THIS data dir's cluster is still alive
 * (helpers/procs.ts clusterProcesses, killVerified: never a tree kill).
 */
import { type ChildProcess, execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type EmbeddedPostgres from "embedded-postgres";
import { stopOwnPostmaster, takePostmasterHandle } from "./pg-handle";
import {
  type PostmasterRecord,
  type Proc,
  clusterProcesses,
  confirmedPostmaster,
  descendantsOf,
  killVerified,
  listListeners,
  listProcesses,
  parsePostmasterPid,
} from "./procs";

/** The postmaster a data dir's postmaster.pid names: pid and start time. */
export function readPostmasterRecord(dataDir: string): PostmasterRecord | undefined {
  try {
    return parsePostmasterPid(readFileSync(path.join(dataDir, "postmaster.pid"), "utf8"));
  } catch {
    return undefined;
  }
}

/** pg_ctl from the same embedded-postgres binaries package. */
export async function pgCtlBinary(): Promise<string | null> {
  const plat = process.platform === "win32" ? "windows" : process.platform;
  try {
    const mod = (await import(`@embedded-postgres/${plat}-${process.arch}`)) as { pg_ctl?: string };
    return mod.pg_ctl && existsSync(mod.pg_ctl) ? mod.pg_ctl : null;
  } catch {
    return null;
  }
}

/**
 * Start the instance and take its postmaster handle out of the library at
 * once, so neither pg.stop() nor the library's exit hook has a pid to act
 * on. A failed start leaves the instance holding a dead or dying child's
 * pid: that is taken too, and stopped by its handle.
 */
export async function startOwnPostmaster(pg: EmbeddedPostgres): Promise<ChildProcess | undefined> {
  try {
    await pg.start();
  } catch (err) {
    const failed = takePostmasterHandle(pg);
    if (failed && failed.exitCode === null && failed.signalCode === null) failed.kill();
    throw err;
  }
  return takePostmasterHandle(pg);
}

/** The processes of a running cluster: the postmaster `child` and the
 *  postgres processes under it, each with its creation time. For checking
 *  afterwards that a stop left none of them alive (procs.ts
 *  stillSameProcesses). */
export async function clusterSnapshot(child: ChildProcess | undefined): Promise<Proc[]> {
  if (!child?.pid) return [];
  return descendantsOf(await listProcesses(), child.pid);
}

/**
 * Stop the cluster on `dataDir` that this process started (`child`, from
 * startOwnPostmaster) and leave none of its processes behind. Never
 * pg.stop(); see the header.
 */
export async function stopCluster(opts: {
  dataDir: string;
  port: number;
  child: ChildProcess | undefined;
  log?: (line: string) => void;
}): Promise<void> {
  const { dataDir, port, child } = opts;
  const recorded = readPostmasterRecord(dataDir);
  const pgCtl = await pgCtlBinary();
  await stopOwnPostmaster({
    child,
    confirmed: async () => !!pgCtl && !!confirmedPostmaster(await listProcesses(), dataDir, recorded),
    pgCtlStop: () =>
      new Promise<void>((resolve) =>
        execFile(pgCtl!, ["stop", "-D", dataDir, "-m", "fast", "-w", "-t", "30"], { windowsHide: true }, () => resolve()),
      ),
  });
  const procs = await listProcesses();
  const tie = { dbPort: port, listeners: await listListeners() };
  const leftovers = clusterProcesses(procs, dataDir, recorded, tie);
  if (leftovers.length) {
    opts.log?.(`[e2e] killing leftover Postgres process(es), one verified pid at a time: ${leftovers.map((p) => p.pid).join(", ")}.`);
    await killVerified(leftovers);
  }
}
