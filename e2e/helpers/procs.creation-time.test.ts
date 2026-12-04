/**
 * WIP (red, 4 Dec 2026): review blocker 1 on adfe1efe. Windows keeps a dead
 * parent's pid on its children and reuses pids, so a parent pid proves
 * nothing. A child counts only when created at or after its parent; run
 * identity is pid plus creation time, not the command line; Postgres is
 * the executable name; kills go one verified pid at a time, never
 * taskkill /T. These tests fail until procs.ts gains Proc.start,
 * isPostgres and stillSameProcesses (and orphanedPostgresChildren takes
 * the recorded {pid, startMs} from postmaster.pid).
 */
import { describe, expect, it } from "vitest";
import * as procs from "./procs";

type P = { pid: number; ppid: number; cmd: string; exe: string; rss: number; start: number };
const p = (pid: number, ppid: number, cmd: string, exe = "", start = pid * 1000): P => ({ pid, ppid, cmd, exe, rss: 0, start });
const api = procs as unknown as {
  descendantsOf: (ps: P[], root: number) => P[];
  isPostgres?: (x: P) => boolean;
  stillSameProcesses?: (fresh: P[], targets: P[]) => P[];
  RunPids: new (root: number) => { observe(ps: P[]): void; stillAlive(ps: P[]): P[] };
};

describe("creation time decides parenthood (WIP, red)", () => {
  it("never takes in an orphan whose dead parent's pid was reused by one of ours", () => {
    const ours = p(500, 10, "node playwright test", "node.exe", 9000);
    const stray = p(600, 500, "chrome.exe --type=renderer", "chrome.exe", 2000);
    const server = p(700, 500, "node next start", "node.exe", 9500);
    expect(api.descendantsOf([ours, stray, server], 500).map((x) => x.pid).sort()).toEqual([500, 700]);
  });

  it("run identity is pid plus creation time: another session's conhost with the same line is not ours", () => {
    const conhost = "\\??\\C:\\Windows\\system32\\conhost.exe 0xffffffff -ForceV1";
    const run = new api.RunPids(5000);
    run.observe([p(5000, 10, "node playwright test", "node.exe"), p(5005, 5000, conhost, "conhost.exe")]);
    expect(run.stillAlive([p(5005, 77, conhost, "conhost.exe", 50_000_000)])).toEqual([]);
  });

  it("isPostgres is the executable name, not a command line mentioning postgres", () => {
    expect(api.isPostgres?.(p(1, 0, "node scripts/postgres-reset.js -D x", "C:\\node\\node.exe"))).toBe(false);
  });

  it("re-checks pid plus creation time just before a kill, parent first", () => {
    const fresh = [p(1, 0, "root"), p(2, 1, "child"), p(3, 9, "reused", "", 77_000_000)];
    expect(api.stillSameProcesses?.(fresh, [p(3, 2, "gc"), p(1, 0, "root"), p(2, 1, "child")]).map((x) => x.pid)).toEqual([1, 2]);
  });
});
