/**
 * Finding the processes a batch left behind, and only those. The kill
 * list must never reach a process another checkout or session owns.
 */
import { describe, expect, it } from "vitest";
import {
  type Proc,
  appServerLeftovers,
  appServerRoots,
  clusterProcesses,
  descendantsOf,
  orphanedPostgresChildren,
  ownedPostgres,
  parsePsOutput,
  parseWindowsProcessJson,
  treeRss,
} from "./procs";

const REPO = "C:\\Users\\dev\\matchtime\\.claude\\worktrees\\agent-1";
const PG_BIN = `${REPO}\\node_modules\\@embedded-postgres\\windows-x64\\native\\bin\\postgres.exe`;
const OTHER_PG_BIN = "C:\\Users\\dev\\matchtime\\node_modules\\@embedded-postgres\\windows-x64\\native\\bin\\postgres.exe";

const p = (pid: number, ppid: number, cmd: string, exe = "", rss = 0): Proc => ({ pid, ppid, cmd, exe, rss });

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

describe("ownedPostgres / orphanedPostgresChildren", () => {
  const procs = [
    p(100, 50, `"${PG_BIN}" -D "${REPO}\\.e2e\\pgdata" -p 54661`, PG_BIN),
    p(101, 100, `"${PG_BIN}" --forkchild="io_worker" 1234`, PG_BIN),
    // An orphan: its postmaster (pid 90) is gone.
    p(102, 90, `"${PG_BIN}" --forkchild="io_worker" 999`, PG_BIN),
    // Another checkout's cluster: never ours.
    p(200, 60, `"${OTHER_PG_BIN}" -D other`, OTHER_PG_BIN),
    p(201, 200, `"${OTHER_PG_BIN}" --forkchild="io_worker" 5`, OTHER_PG_BIN),
  ];

  it("is every postgres started from this checkout's own binaries, and no other checkout's", () => {
    expect(ownedPostgres(procs, REPO).map((x) => x.pid).sort()).toEqual([100, 101, 102]);
  });

  it("matches case-insensitively and either slash on Windows paths", () => {
    const lower = [p(7, 1, "", PG_BIN.toLowerCase().replaceAll("\\", "/"))];
    expect(ownedPostgres(lower, REPO).map((x) => x.pid)).toEqual([7]);
  });

  it("calls a forked child an orphan only when its postmaster is gone; a live postmaster is never one", () => {
    expect(orphanedPostgresChildren(procs, REPO).map((x) => x.pid)).toEqual([102]);
  });

  it("also takes the tree under a known postmaster pid (POSIX titles carry no binary path)", () => {
    const posix = [p(300, 1, "postgres -D /r/.e2e/pgdata", "postgres"), p(301, 300, "postgres: io worker 0", "postgres:")];
    expect(ownedPostgres(posix, "/r", 300).map((x) => x.pid).sort()).toEqual([300, 301]);
  });
});

describe("clusterProcesses", () => {
  const DATA = `${REPO}\\.e2e\\pgdata`;
  const procs = [
    p(100, 50, `"${PG_BIN}" -D "${DATA}" -p 54661`, PG_BIN),
    p(101, 100, `"${PG_BIN}" --forkchild="io_worker" 1234`, PG_BIN),
    p(102, 90, `"${PG_BIN}" --forkchild="io_worker" 999`, PG_BIN),
    // A throwaway cluster a unit test started from the same binaries: not this run's.
    p(300, 51, `"${PG_BIN}" -D "C:\\Temp\\sandbox\\pgdata" -p 6000`, PG_BIN),
    p(301, 300, `"${PG_BIN}" --forkchild="io_worker" 1`, PG_BIN),
  ];

  it("is this data dir's postmaster, its children and any orphaned child, and nothing of another cluster", () => {
    expect(clusterProcesses(procs, REPO, DATA).map((x) => x.pid).sort()).toEqual([100, 101, 102]);
  });
});

describe("appServerLeftovers", () => {
  const nextBin = `${REPO}\\node_modules\\next\\dist\\bin\\next`;
  it("is the listener on the app port when it was started from this checkout", () => {
    const procs = [p(500, 400, `"node.exe" "${nextBin}" start --port 3361`, "node.exe"), p(501, 500, "node worker", "node.exe")];
    const r = appServerLeftovers(procs, [500], REPO);
    expect(r.ours.map((x) => x.pid)).toEqual([500]);
    expect(r.foreign).toEqual([]);
  });

  it("counts a listener as ours when an ancestor was started from this checkout (dev server child)", () => {
    const procs = [
      p(600, 1, `node "${REPO}\\node_modules\\next\\dist\\bin\\next" dev --port 3361`, "node.exe"),
      p(601, 600, "node start-server.js", "node.exe"),
    ];
    expect(appServerLeftovers(procs, [601], REPO).ours.map((x) => x.pid)).toEqual([601]);
  });

  it("finds the dev server npx started through node_modules/.bin (its path has a /.bin/../ in it)", () => {
    const viaBin = `${REPO}\\node_modules\\.bin\\..\\next\\dist\\bin\\next`;
    const procs = [
      p(800, 1, `"node.exe" "${viaBin}" dev --port 3361`, "C:\\node\\node.exe"),
      p(801, 800, `"node.exe" "${REPO}\\node_modules\\next\\dist\\server\\lib\\start-server.js"`, "C:\\node\\node.exe"),
    ];
    expect(appServerRoots(procs, REPO, 3361).map((x) => x.pid)).toEqual([800]);
    expect(appServerLeftovers(procs, [801], REPO).ours.map((x) => x.pid)).toEqual([801]);
  });

  it("copes with the doubled backslash next.cmd really writes (`.bin\\\\..\\next`), as seen on this machine", () => {
    const real = `"C:\\Program Files\\nodejs\\node.exe"  "${REPO}\\node_modules\\.bin\\\\..\\next\\dist\\bin\\next" dev --port 3361`;
    expect(appServerRoots([p(900, 1, real, "C:\\Program Files\\nodejs\\node.exe")], REPO, 3361).map((x) => x.pid)).toEqual([900]);
  });

  it("refuses to call a listener ours when nothing ties it to this checkout", () => {
    const procs = [p(700, 1, "node C:\\elsewhere\\server.js", "node.exe")];
    const r = appServerLeftovers(procs, [700], REPO);
    expect(r.ours).toEqual([]);
    expect(r.foreign.map((x) => x.pid)).toEqual([700]);
  });
});

describe("a worktree inside the main checkout", () => {
  const MAIN = "C:\\Users\\dev\\matchtime";
  it("does not let the main checkout claim a worktree's postgres or server (its path is a prefix)", () => {
    const procs = [
      p(1, 0, "", `${REPO}\\node_modules\\@embedded-postgres\\windows-x64\\native\\bin\\postgres.exe`),
      p(2, 0, `node "${REPO}\\node_modules\\next\\dist\\bin\\next" start --port 3361`, "node.exe"),
    ];
    expect(ownedPostgres(procs, MAIN)).toEqual([]);
    expect(appServerLeftovers(procs, [2], MAIN).ours).toEqual([]);
  });
});
