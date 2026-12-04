/**
 * Our postmaster's child handle, kept out of embedded-postgres's reach.
 *
 * embedded-postgres keeps every instance it ever created in a module-private
 * set and registers an exit hook (async-exit-hook) that calls stop() on each
 * one. On Windows stop() runs `taskkill /pid <pid> /f /t` on the pid the
 * instance's `process` field still holds, and nothing clears that field
 * when the postmaster exits some other way. A full suite in parts creates
 * one instance per part, so the hook used to tree-kill dozens of stale pids
 * at exit; once Windows reuses a pid that can be a foreign process tree.
 *
 * So the harness takes the handle the moment start() returns (stop() then
 * finds no process and returns at once, for the hook too) and stops the
 * postmaster itself: `pg_ctl stop` when the record still names our
 * postmaster, then the handle Node holds (`child.kill()`, which on Windows
 * terminates that one process by handle, never by a reusable pid and never
 * as a tree). The set itself is not exported, so the field is the handle.
 */
import type { ChildProcess } from "node:child_process";

type WithProcess = { process?: ChildProcess };

/** Take the child handle out of the instance; the library's stop() and its
 *  exit hook then have no pid to act on. */
export function takePostmasterHandle(pg: object): ChildProcess | undefined {
  const holder = pg as WithProcess;
  const child = holder.process;
  holder.process = undefined;
  return child;
}

const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;

const exited = (c: ChildProcess, ms: number) =>
  new Promise<void>((resolve) => {
    if (!alive(c)) return resolve();
    const t = setTimeout(resolve, ms);
    c.once("exit", () => {
      clearTimeout(t);
      resolve();
    });
  });

/**
 * Stop the postmaster this run started: `pg_ctl stop` first when `confirmed`
 * (postmaster.pid still names our live postmaster), then, if the child is
 * still alive, `child.kill()` on the handle. Never pg.stop().
 */
export async function stopOwnPostmaster(opts: {
  child: ChildProcess | undefined;
  confirmed: () => Promise<boolean>;
  pgCtlStop: () => Promise<void>;
  waitMs?: number;
}): Promise<"pg_ctl" | "killed" | "gone"> {
  const wait = opts.waitMs ?? 10_000;
  const { child } = opts;
  let usedPgCtl = false;
  if (await opts.confirmed()) {
    await opts.pgCtlStop();
    usedPgCtl = true;
  }
  if (!child || !alive(child)) return usedPgCtl ? "pg_ctl" : "gone";
  child.kill();
  await exited(child, wait);
  return "killed";
}
