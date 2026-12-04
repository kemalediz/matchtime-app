/**
 * Finding the processes a batch left behind, and only those. The kill
 * list must never reach a process another checkout or session owns.
 *
 * Ownership is never decided by where a binary lives: a worktree with an
 * empty node_modules runs next and embedded-postgres from the MAIN
 * checkout's node_modules, so the binary path names the wrong checkout in
 * both directions. A process is this run's when it is one of this run's
 * own pids or descends from one (the Next server), or when it serves THIS
 * checkout's data dir or descends from that postmaster (Postgres).
 */
import { describe, expect, it } from "vitest";
import {
  type Proc,
  RunPids,
  appServerLeftovers,
  clusterProcesses,
  descendantsOf,
  orphanedPostgresChildren,
  parsePsOutput,
  parseWindowsProcessJson,
  serverRoots,
  treeRss,
} from "./procs";

const MAIN = "C:\\Users\\dev\\matchtime";
const WT = `${MAIN}\\.claude\\worktrees\\agent-1`;
/** The ONE set of binaries both checkouts use: the worktree's node_modules is empty. */
const PG_BIN = `${MAIN}\\node_modules\\@embedded-postgres\\windows-x64\\native\\bin\\postgres.exe`;
const NEXT_BIN = `${MAIN}\\node_modules\\next\\dist\\bin\\next`;
const MAIN_DATA = `${MAIN}\\.e2e\\pgdata`;
const WT_DATA = `${WT}\\.e2e\\pgdata`;

const p = (pid: number, ppid: number, cmd: string, exe = "", rss = 0): Proc => ({ pid, ppid, cmd, exe, rss });
const fwd = (s: string) => s.replaceAll("\\", "/");
const postmaster = (pid: number, data: string, port: number) =>
  p(pid, 1, `"${fwd(PG_BIN)}" -D "${fwd(data)}" -p ${port}`, PG_BIN);
const child = (pid: number, ppid: number, kind = "io_worker") => p(pid, ppid, `"${fwd(PG_BIN)}" --forkchild="${kind}" 1234`, PG_BIN);

describe("parsers", () => {
  it("reads PowerShell's Win32_Process JSON, one object or many", () => {
    const one = JSON.stringify({ ProcessId: 4, ParentProcessId: 1, WorkingSetSize: 2048, CommandLine: null, ExecutablePath: null });
    expect(parseWindowsProcessJson(one)).toEqual([{ pid: 4, ppid: 1, rss: 2048, cmd: "", exe: "" }]);
    const many = JSON.stringify([
      { ProcessId: 4, ParentProcessId: 1, WorkingSetSize: 2048, CommandLine: "a", ExecutablePath: "b" },
      { ProcessId: 5, ParentProcessId: 4, WorkingSetSize: 10, CommandLine: "c", ExecutablePath: "d" },
    ]);
    expect(parseWindowsProcessJson(many).map((x) => x.pid)).toEqual([4, 5]);
    expect(parseWindowsProcessJson("")).toEqual([]);
  });

  it("reads ps output (rss in KB)", () => {
    const out = "  10     1  2048 /usr/bin/node next start --port 3361\n  11    10    4 postgres: io worker 0\n";
    expect(parsePsOutput(out)).toEqual([
      { pid: 10, ppid: 1, rss: 2048 * 1024, cmd: "/usr/bin/node next start --port 3361", exe: "/usr/bin/node" },
      { pid: 11, ppid: 10, rss: 4 * 1024, cmd: "postgres: io worker 0", exe: "postgres:" },
    ]);
  });
});

describe("descendantsOf / treeRss", () => {
  const procs = [p(1, 0, "root", "", 100), p(2, 1, "child", "", 10), p(3, 2, "grandchild", "", 1), p(4, 0, "other", "", 999)];
  it("walks the whole tree under a pid, root included", () => {
    expect(descendantsOf(procs, 1).map((x) => x.pid).sort()).toEqual([1, 2, 3]);
  });
  it("adds up a tree's memory", () => {
    expect(treeRss(procs, 1)).toBe(111);
  });
  it("survives a pid cycle (Windows reuses pids)", () => {
    expect(descendantsOf([p(1, 2, "a"), p(2, 1, "b")], 1).map((x) => x.pid).sort()).toEqual([1, 2]);
  });
});

describe("clusterProcesses: a cluster is its data dir, never its binaries", () => {
  // Both clusters run from the main checkout's binaries.
  const procs = [
    postmaster(100, MAIN_DATA, 54311),
    child(101, 100),
    postmaster(200, WT_DATA, 54661),
    child(201, 200),
    child(202, 200, "checkpointer"),
  ];

  it("the worktree's run finds its own cluster although the binaries are the main checkout's", () => {
    expect(clusterProcesses(procs, WT_DATA).map((x) => x.pid).sort()).toEqual([200, 201, 202]);
  });

  it("the main checkout's run never claims the worktree's cluster (its path is a prefix of the worktree's)", () => {
    expect(clusterProcesses(procs, MAIN_DATA).map((x) => x.pid).sort()).toEqual([100, 101]);
  });

  it("matches the data dir however the path was spelled (case, slashes, a trailing slash)", () => {
    expect(clusterProcesses(procs, `${WT_DATA.toLowerCase()}\\`).map((x) => x.pid).sort()).toEqual([200, 201, 202]);
  });

  it("leaves alone a throwaway cluster a unit test started from the same binaries", () => {
    const withSandbox = [...procs, postmaster(300, `${WT}\\.e2e\\isolation\\a-pgdata`, 6000), child(301, 300)];
    expect(clusterProcesses(withSandbox, WT_DATA).map((x) => x.pid).sort()).toEqual([200, 201, 202]);
  });

  it("takes a POSIX child by its parent (its title carries no data dir), and a dead postmaster's by postmaster.pid", () => {
    const posix = [p(400, 1, "/x/bin/postgres -D /r/.e2e/pgdata -p 5", "/x/bin/postgres"), p(401, 400, "postgres: io worker 0", "postgres:")];
    expect(clusterProcesses(posix, "/r/.e2e/pgdata").map((x) => x.pid).sort()).toEqual([400, 401]);
    const orphan = [p(402, 399, "postgres: io worker 1", "postgres:")];
    expect(clusterProcesses(orphan, "/r/.e2e/pgdata", 399).map((x) => x.pid)).toEqual([402]);
  });
});

describe("orphanedPostgresChildren", () => {
  it("is this cluster's forked children whose postmaster (the pid postmaster.pid still names) is gone", () => {
    // Postmaster 200 was hard-killed; postmaster.pid still says 200.
    const procs = [child(201, 200), child(202, 200), postmaster(100, MAIN_DATA, 54311), child(101, 100)];
    expect(orphanedPostgresChildren(procs, WT_DATA, 200).map((x) => x.pid).sort()).toEqual([201, 202]);
    // The main checkout's run reads ITS postmaster.pid (100, alive): no orphans, and never 201/202.
    expect(orphanedPostgresChildren(procs, MAIN_DATA, 100)).toEqual([]);
  });

  it("does nothing without a recorded postmaster pid", () => {
    expect(orphanedPostgresChildren([child(201, 200)], WT_DATA, undefined)).toEqual([]);
  });

  it("refuses a recorded pid that now belongs to ANOTHER cluster's live postmaster (Windows reuses pids)", () => {
    const procs = [postmaster(200, MAIN_DATA, 54311), child(201, 200)];
    expect(orphanedPostgresChildren(procs, WT_DATA, 200)).toEqual([]);
    expect(clusterProcesses(procs, WT_DATA, 200)).toEqual([]);
  });

  it("never takes a non-postgres child of a reused pid", () => {
    expect(orphanedPostgresChildren([p(900, 200, "notepad.exe", "C:\\Windows\\notepad.exe")], WT_DATA, 200)).toEqual([]);
  });
});

describe("RunPids: the Next server is this run's by pid", () => {
  const PW = 5000; // the Playwright child run.ts spawned
  const wtTree = [
    p(PW, 10, "node playwright test", "node.exe"),
    p(5001, PW, `cmd.exe /d /s /c ""node.exe" "${NEXT_BIN}" start --port 3361"`, "C:\\Windows\\System32\\cmd.exe"),
    p(5002, 5001, `"node.exe" "${NEXT_BIN}" start --port 3361`, "node.exe", 300),
    p(5003, 5002, "node next-render-worker", "node.exe", 50),
    p(5004, PW, "chrome.exe --headless", "chrome.exe", 900),
  ];
  // The main checkout's own run, same binaries, its own port.
  const mainTree = [p(6000, 11, "node playwright test", "node.exe"), p(6002, 6000, `"node.exe" "${NEXT_BIN}" start --port 3105`, "node.exe", 400)];

  it("samples the server's tree (not the browser) under this run's Playwright", () => {
    const procs = [...wtTree, ...mainTree];
    const roots = serverRoots(procs, PW, 3361).map((x) => x.pid);
    expect(roots).toEqual([5002]);
    expect(treeRss(procs, 5002)).toBe(350);
  });

  it("finds the dev server npx started, through node_modules/.bin\\\\..\\next", () => {
    const viaBin = `${MAIN}\\node_modules\\.bin\\\\..\\next\\dist\\bin\\next`;
    const procs = [p(PW, 10, "node playwright test"), p(7001, PW, `"node.exe"  "${viaBin}" dev --port 3361`, "node.exe")];
    expect(serverRoots(procs, PW, 3361).map((x) => x.pid)).toEqual([7001]);
  });

  it("calls a leftover listener ours when it descends from this run's pids, even after Playwright exited", () => {
    const run = new RunPids(PW);
    run.observe(wtTree); // sampled while the run was going
    // Playwright and cmd.exe are gone; the server outlived them.
    const after = [p(5002, 5001, wtTree[2].cmd, "node.exe"), ...mainTree];
    const r = appServerLeftovers(after, [5002], run);
    expect(r.ours.map((x) => x.pid)).toEqual([5002]);
    expect(r.foreign).toEqual([]);
  });

  it("never claims the other checkout's server, though it runs the very same next binary", () => {
    const run = new RunPids(PW);
    run.observe([...wtTree, ...mainTree]);
    const r = appServerLeftovers([...wtTree, ...mainTree], [6002], run);
    expect(r.ours).toEqual([]);
    expect(r.foreign.map((x) => x.pid)).toEqual([6002]);
    // And the main checkout's run, symmetrically, never claims the worktree's.
    const mainRun = new RunPids(6000);
    mainRun.observe([...wtTree, ...mainTree]);
    expect(appServerLeftovers([...wtTree, ...mainTree], [5002], mainRun).ours).toEqual([]);
  });

  it("lists the run's processes still alive, skipping a pid that was reused by something else", () => {
    const run = new RunPids(PW);
    run.observe(wtTree);
    const after = [p(5002, 5001, wtTree[2].cmd, "node.exe"), p(5003, 1, "an unrelated program", "x.exe")];
    expect(run.stillAlive(after).map((x) => x.pid)).toEqual([5002]);
  });
});
