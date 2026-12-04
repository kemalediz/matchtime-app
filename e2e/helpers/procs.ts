/**
 * The processes a batch starts, found again afterwards and killed BY PID.
 *
 * Two leaks this exists for, both seen on Windows:
 *   - the Next server outliving Playwright, holding the app port;
 *   - an embedded-Postgres child (the PG 18 `io_worker`) left orphaned
 *     after `embedded-postgres` hard-killed its postmaster, still holding
 *     the inherited listening socket, so the next run found the db port
 *     taken by something that does not answer as a Postgres.
 *
 * Ownership is NEVER decided by where a binary lives. A worktree with an
 * empty node_modules runs next and embedded-postgres from the main
 * checkout's node_modules, so the binary path names the wrong checkout in
 * both directions (review of e6b68ef1). Instead:
 *   - the Next server is this run's when it is one of this run's own pids
 *     (the Playwright child run.ts spawned, and every pid seen under it
 *     while the run went) or descends from one: `RunPids`;
 *   - a Postgres process is this cluster's when it serves THIS checkout's
 *     data dir (`-D <checkout>/.e2e/pgdata` on its command line), descends
 *     from that postmaster, or is a forked child of the postmaster pid
 *     `postmaster.pid` still names after a hard kill: `clusterProcesses`.
 *
 * The parsers and the ownership rules are pure (procs.test.ts); the rest
 * shells out to PowerShell on Windows and `ps`/`lsof` elsewhere.
 */
import { execFile } from "node:child_process";

export interface Proc {
  pid: number;
  ppid: number;
  /** Resident memory in bytes (Windows: working set). */
  rss: number;
  cmd: string;
  exe: string;
}

// ── pure ─────────────────────────────────────────────────────────────

export function parseWindowsProcessJson(json: string): Proc[] {
  if (!json.trim()) return [];
  const raw = JSON.parse(json) as unknown;
  const list = (Array.isArray(raw) ? raw : [raw]) as Array<Record<string, unknown>>;
  return list.map((r) => ({
    pid: Number(r.ProcessId),
    ppid: Number(r.ParentProcessId),
    rss: Number(r.WorkingSetSize ?? 0),
    cmd: String(r.CommandLine ?? ""),
    exe: String(r.ExecutablePath ?? ""),
  }));
}

/** `ps -axo pid=,ppid=,rss=,args=` (rss in KB). */
export function parsePsOutput(text: string): Proc[] {
  const out: Proc[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const cmd = m[4].trim();
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) * 1024, cmd, exe: cmd.split(/\s+/)[0] ?? "" });
  }
  return out;
}

/** The process and everything under it. */
export function descendantsOf(procs: Proc[], rootPid: number): Proc[] {
  const byParent = new Map<number, Proc[]>();
  for (const p of procs) byParent.set(p.ppid, [...(byParent.get(p.ppid) ?? []), p]);
  const seen = new Set<number>();
  const out: Proc[] = [];
  const root = procs.find((p) => p.pid === rootPid);
  const stack = root ? [root] : [];
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p.pid)) continue;
    seen.add(p.pid);
    out.push(p);
    for (const c of byParent.get(p.pid) ?? []) stack.push(c);
  }
  return out;
}

export function treeRss(procs: Proc[], rootPid: number): number {
  return descendantsOf(procs, rootPid).reduce((a, p) => a + p.rss, 0);
}

/** Lower-cased, forward slashes, so Windows paths compare however they were spelled. */
const norm = (s: string) =>
  s
    .replace(/\\/g, "/")
    .toLowerCase()
    .replace(/\/{2,}/g, "/")
    // npx on Windows runs `node_modules/.bin/next.cmd`, which starts
    // `node_modules/.bin\\..\next/dist/bin/next`: the same file.
    .replace(/\/\.bin\/\.\.\//g, "/");
// ── Postgres: this checkout's cluster is its DATA DIR ────────────────

const isPostgres = (p: Proc) => /postgres/i.test(p.exe) || /^"?[^"]*postgres/i.test(p.cmd);

/** Does this command line serve `dir` (normalised), as a whole path? A
 *  checkout's path is a prefix of its worktrees', so the match must end
 *  where the path ends. */
function servesDataDir(cmd: string, dir: string): boolean {
  const c = norm(cmd);
  let at = c.indexOf(dir);
  while (at !== -1) {
    const next = c[at + dir.length];
    if (next === undefined || next === '"' || next === "'" || next === " " || next === "/") {
      // "/" only as a trailing slash: the path ends there.
      if (next !== "/" || [undefined, '"', "'", " "].includes(c[at + dir.length + 1])) return true;
    }
    at = c.indexOf(dir, at + 1);
  }
  return false;
}

const normDir = (d: string) => norm(d).replace(/\/+$/, "");

/** The postmaster pids of THIS cluster: live postmasters whose command line
 *  serves `dataDir`, plus the pid `postmaster.pid` names when that process
 *  is gone (a hard-killed postmaster leaves the file behind). A recorded
 *  pid that now belongs to a live process NOT serving this data dir is a
 *  reused pid, and is ignored. */
function postmasterPids(procs: Proc[], dataDir: string, recorded?: number): Set<number> {
  const dir = normDir(dataDir);
  const pids = new Set(procs.filter((p) => isPostgres(p) && !/--fork/.test(p.cmd) && servesDataDir(p.cmd, dir)).map((p) => p.pid));
  if (recorded && !procs.some((p) => p.pid === recorded)) pids.add(recorded);
  return pids;
}

/** Forked postgres children of this cluster whose postmaster is gone. */
export function orphanedPostgresChildren(procs: Proc[], dataDir: string, recordedPostmasterPid: number | undefined): Proc[] {
  if (!recordedPostmasterPid || procs.some((p) => p.pid === recordedPostmasterPid)) return [];
  return procs.filter((p) => p.ppid === recordedPostmasterPid && isPostgres(p));
}

/** One cluster's processes: its postmaster(s), everything under them, and
 *  the orphaned children of a dead postmaster `postmaster.pid` still names.
 *  A cluster on another data dir (another checkout's, or a throwaway one a
 *  unit test started from the very same binaries) is left alone. */
export function clusterProcesses(procs: Proc[], dataDir: string, recordedPostmasterPid?: number): Proc[] {
  const tree = new Map<number, Proc>();
  for (const pm of postmasterPids(procs, dataDir, recordedPostmasterPid)) {
    for (const p of descendantsOf(procs, pm)) tree.set(p.pid, p);
    for (const c of procs.filter((p) => p.ppid === pm && isPostgres(p)))
      for (const p of descendantsOf(procs, c.pid)) tree.set(p.pid, p);
  }
  return [...tree.values()];
}

// ── the Next server: this run's by PID ───────────────────────────────

/**
 * The pids this run owns: the Playwright child run.ts spawned, and every
 * process seen under it while the run went (the web server Playwright
 * starts, its workers, the browser). Remembered with the command line it
 * had, so a pid Windows has since handed to another program is not
 * mistaken for ours.
 */
export class RunPids {
  private readonly seen = new Map<number, string>();
  constructor(readonly rootPid: number) {
    this.seen.set(rootPid, "");
  }

  /** Record everything currently under the root. Call it while the run goes. */
  observe(procs: Proc[]): void {
    for (const p of descendantsOf(procs, this.rootPid)) this.seen.set(p.pid, p.cmd);
  }

  has(pid: number): boolean {
    return this.seen.has(pid);
  }

  /** The run's processes still alive with the command line they had. */
  stillAlive(procs: Proc[]): Proc[] {
    return procs.filter((p) => p.pid !== this.rootPid && this.seen.has(p.pid) && this.seen.get(p.pid) === p.cmd);
  }
}

/** Is this process one of the run's, or under one? Walks up the parent
 *  pids, through parents that have exited (Windows keeps a dead parent's
 *  pid on its children). */
function underRun(procs: Map<number, Proc>, p: Proc, run: RunPids): boolean {
  let pid: number | undefined = p.pid;
  const seen = new Set<number>();
  // A parent that has exited is still checked by its pid before the walk stops.
  while (pid !== undefined && pid > 0 && !seen.has(pid)) {
    if (run.has(pid)) return true;
    seen.add(pid);
    pid = procs.get(pid)?.ppid;
  }
  return false;
}

/** Listeners on the app port, split into this run's (by pid) and anything
 *  else, which is never touched. */
export function appServerLeftovers(procs: Proc[], listenerPids: number[], run: RunPids): { ours: Proc[]; foreign: Proc[] } {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const ours: Proc[] = [];
  const foreign: Proc[] = [];
  for (const pid of listenerPids) {
    const p = byPid.get(pid);
    if (!p) continue;
    (underRun(byPid, p, run) ? ours : foreign).push(p);
  }
  return { ours, foreign };
}

/** The Next server processes (`next start|dev --port <port>`) under this
 *  run's Playwright child, for the memory sampler: the server's trees, not
 *  the browser's. The shell layers (cmd.exe, npx) are skipped. */
export function serverRoots(procs: Proc[], runRootPid: number, port: number): Proc[] {
  const re = new RegExp(`/next/dist/bin/next"?\\s+(start|dev)\\b.*--port\\s+${port}\\b`);
  return descendantsOf(procs, runRootPid).filter((p) => re.test(norm(p.cmd)) && !/\bnpx\b|cmd\.exe/i.test(p.exe));
}

// ── processes ────────────────────────────────────────────────────────

function sh(cmd: string, args: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (_err, stdout) =>
      resolve(String(stdout ?? "")),
    );
  });
}

const PS = ["-NoProfile", "-NonInteractive", "-Command"];

export async function listProcesses(): Promise<Proc[]> {
  if (process.platform === "win32") {
    const out = await sh("powershell.exe", [
      ...PS,
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine,ExecutablePath | ConvertTo-Json -Compress",
    ]);
    try {
      return parseWindowsProcessJson(out);
    } catch {
      return [];
    }
  }
  return parsePsOutput(await sh("ps", ["-axo", "pid=,ppid=,rss=,args="]));
}

export async function listeningPids(port: number): Promise<number[]> {
  const out =
    process.platform === "win32"
      ? await sh("powershell.exe", [
          ...PS,
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
        ])
      : await sh("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]);
  return [...new Set(out.split(/\s+/).filter(Boolean).map(Number).filter((n) => n > 0))];
}

/** Kill a process and its whole tree, by pid. */
export async function killTree(pid: number, procs?: Proc[]): Promise<void> {
  if (process.platform === "win32") {
    await sh("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return;
  }
  const tree = descendantsOf(procs ?? (await listProcesses()), pid).reverse();
  for (const p of tree.length ? tree : [{ pid } as Proc]) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}
