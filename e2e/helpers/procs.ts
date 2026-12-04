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
 * A process is identified by its pid AND its creation time, never by a pid
 * alone. Windows reuses pids quickly and keeps a dead parent's pid on its
 * children, so "my parent pid is one of ours" proves nothing on its own
 * (review of adfe1efe). The rules:
 *   - a child counts as a child only when it was created at or after its
 *     parent (an older process naming that pid as its parent is the orphan
 *     of an earlier holder of the pid): `descendantsOf`;
 *   - the Next server is this run's when it is one of the processes seen
 *     under this run's Playwright child (pid plus creation time), or
 *     descends from one, and was created after the run started: `RunPids`;
 *   - a Postgres process is a `postgres` executable (never a command line
 *     that merely mentions postgres), and is this cluster's when it serves
 *     THIS checkout's data dir (`-D <checkout>/.e2e/pgdata`), descends from
 *     that postmaster, or descends from the postmaster `postmaster.pid`
 *     names (its pid and its start time, line 3): `clusterProcesses`;
 *   - a kill re-reads each target's creation time immediately before
 *     stopping that one pid, parent first; never a tree kill
 *     (`taskkill /T` walks parent pids, which is the very thing that lies):
 *     `killVerified`.
 *
 * Ownership is never decided by where a binary lives. A worktree with an
 * empty node_modules runs next and embedded-postgres from the main
 * checkout's node_modules, so the binary path names the wrong checkout in
 * both directions (review of e6b68ef1).
 *
 * The parsers and the ownership rules are pure (procs.test.ts,
 * procs.creation-time.test.ts); the rest shells out to PowerShell on
 * Windows and `ps`/`lsof` elsewhere.
 */
import { execFile } from "node:child_process";

export interface Proc {
  pid: number;
  ppid: number;
  /** Resident memory in bytes (Windows: working set). */
  rss: number;
  cmd: string;
  exe: string;
  /** Creation time, ms since the epoch; 0 when the OS would not say. */
  start: number;
}

/** The postmaster `postmaster.pid` names: its pid and when it started. */
export interface PostmasterRecord {
  pid: number;
  startMs: number;
}

/**
 * Slack for comparing a creation time with a wall-clock moment taken
 * elsewhere (the run's start, postmaster.pid's start time, which is whole
 * seconds; `ps` reports whole seconds too). Creation times compared with
 * each other come from the same listing and need none.
 */
export const CLOCK_SLACK_MS = 1000;

// ── pure ─────────────────────────────────────────────────────────────

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function parseWindowsProcessJson(json: string): Proc[] {
  if (!json.trim()) return [];
  const raw = JSON.parse(json) as unknown;
  const list = (Array.isArray(raw) ? raw : [raw]) as Array<Record<string, unknown>>;
  return list.map((r) => ({
    pid: Number(r.ProcessId),
    ppid: Number(r.ParentProcessId),
    rss: num(r.WorkingSetSize),
    cmd: String(r.CommandLine ?? ""),
    // Windows withholds ExecutablePath for some processes (the embedded
    // postgres.exe runs under a restricted token); the image Name is always there.
    exe: String(r.ExecutablePath || r.Name || ""),
    start: num(r.StartMs),
  }));
}

const LSTART = String.raw`\w{3}\s+\w{3}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4}`;

/** `ps`'s lstart in the C locale (`Fri Dec  4 22:14:20 2026`, local time), in ms; 0 if unreadable. */
export function parseLstart(text: string): number {
  const m = /^\s*\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s*$/.exec(text);
  const month = m ? "JanFebMarAprMayJunJulAugSepOctNovDec".indexOf(m[1]) : -1;
  if (!m || month < 0 || month % 3 !== 0) return 0;
  return new Date(+m[6], month / 3, +m[2], +m[3], +m[4], +m[5]).getTime();
}

/** `ps -axo pid=,ppid=,rss=,lstart=,args=` in the C locale (rss in KB). */
export function parsePsOutput(text: string): Proc[] {
  const out: Proc[] = [];
  const re = new RegExp(String.raw`^\s*(\d+)\s+(\d+)\s+(\d+)\s+(${LSTART})\s+(.*)$`);
  for (const line of text.split("\n")) {
    const m = re.exec(line);
    if (!m) continue;
    const cmd = m[5].trim();
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) * 1024, cmd, exe: cmd.split(/\s+/)[0] ?? "", start: parseLstart(m[4]) });
  }
  return out;
}

/** `postmaster.pid`: line 1 the pid, line 3 the start time in epoch seconds. */
export function parsePostmasterPid(text: string): PostmasterRecord | undefined {
  const lines = text.split(/\r?\n/);
  const pid = Number(lines[0]);
  const startS = Number(lines[2]);
  if (!lines[0] || !lines[2] || !Number.isInteger(pid) || pid <= 0 || !Number.isInteger(startS) || startS <= 0) return undefined;
  return { pid, startMs: startS * 1000 };
}

/** Was `child` created at or after `parent`? Unknown (0) never is. */
const createdAfter = (child: Proc, parent: Proc) => child.start > 0 && child.start >= parent.start;

/**
 * The process and everything under it. A process is under its parent only
 * when it was created at or after that parent: Windows keeps a dead
 * parent's pid on its children and hands the pid to a new process, so an
 * older process naming the pid is the orphan of an earlier holder.
 */
export function descendantsOf(procs: Proc[], rootPid: number, prune?: (p: Proc) => boolean): Proc[] {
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
    // `prune` drops a child and everything under it.
    for (const c of byParent.get(p.pid) ?? []) if (createdAfter(c, p) && !prune?.(c)) stack.push(c);
  }
  return out;
}

export function treeRss(procs: Proc[], rootPid: number): number {
  return descendantsOf(procs, rootPid).reduce((a, p) => a + p.rss, 0);
}

/**
 * The targets still alive as the SAME processes (pid and creation time
 * both match), oldest first, so a parent is stopped before its children
 * (a live postmaster restarts a worker killed under it; a dead one cannot).
 * Returns the fresh entries.
 */
export function stillSameProcesses(fresh: Proc[], targets: Proc[]): Proc[] {
  const byPid = new Map(fresh.map((p) => [p.pid, p] as const));
  const out = new Map<number, Proc>();
  for (const t of targets) {
    const now = byPid.get(t.pid);
    if (now && t.start > 0 && now.start === t.start) out.set(now.pid, now);
  }
  return [...out.values()].sort((a, b) => a.start - b.start);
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

/** A desktop browser (Chrome, Edge, Firefox) that is not one of Playwright's
 *  bundled browsers (those live under `ms-playwright`). The UI mode and the
 *  html report can open the user's own browser under our tree; it is never ours. */
export function isForeignBrowser(p: Proc): boolean {
  const base = norm(p.exe).replace(/^"|"$/g, "").split("/").pop() ?? "";
  if (!/^(chrome|msedge|firefox)(\.exe)?$/.test(base)) return false;
  // Where the binary lives: its path, or (when Windows gave only the image
  // name) the program at the start of its command line.
  const where = norm(p.exe).includes("/") ? norm(p.exe) : norm(/^"([^"]+)"|^(\S+)/.exec(p.cmd)?.slice(1).find(Boolean) ?? "");
  return !where.includes("/ms-playwright/");
}

/** A Postgres process is the `postgres` executable (Windows: postgres.exe;
 *  POSIX children show the title `postgres: ...`). A command line that
 *  merely mentions postgres (`node scripts/postgres-reset.js`) is not one. */
export function isPostgres(p: Proc): boolean {
  const base = norm(p.exe).replace(/^"|"$/g, "").split("/").pop() ?? "";
  return /^postgres(\.exe)?:?$/.test(base);
}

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

/** Does a command line name SOME data dir (`-D <dir>`)? */
const namesADataDir = (cmd: string) => /(^|\s)-D\s/.test(cmd);

/**
 * The live process `postmaster.pid` names, when it is still that postmaster:
 * the same pid, a postgres executable, created no later than the start time
 * the file records (a later holder of the pid is a reused pid), and not
 * serving some OTHER data dir. Only then may `pg_ctl stop` be sent, since
 * pg_ctl signals whatever pid the file names.
 */
export function confirmedPostmaster(procs: Proc[], dataDir: string, recorded: PostmasterRecord | undefined): Proc | undefined {
  if (!recorded) return undefined;
  const p = procs.find((x) => x.pid === recorded.pid);
  if (!p || !isPostgres(p) || p.start <= 0 || p.start > recorded.startMs + CLOCK_SLACK_MS) return undefined;
  if (namesADataDir(p.cmd) && !servesDataDir(p.cmd, normDir(dataDir))) return undefined;
  return p;
}

/** A TCP listener: the port and the pid the OS names as its owner. */
export interface Listener {
  port: number;
  pid: number;
}

/**
 * What ties an orphan to THIS checkout: its db port (derived per checkout)
 * and every listener on the machine. Postgres children inherit the
 * postmaster's listening socket. POSIX lists each holder, so an orphan holds
 * the port by its own pid; Windows keeps naming the socket's creator, so the
 * port shows the dead postmaster's pid.
 */
export interface OrphanTie {
  dbPort: number;
  listeners: Listener[];
}

/** Forked postgres children of this cluster whose postmaster is gone: the
 *  children of the pid `postmaster.pid` names, created after the start
 *  time it records, while no live process is still that postmaster (a live
 *  holder of the pid is a later holder; its own children, created after it,
 *  are never taken). And tied to this checkout's db port: the orphan
 *  listens on it, or the dead postmaster is the port's reported owner and
 *  owns no other port (if it did, two clusters' postmasters held that pid
 *  in turn, and their orphans cannot be told apart). No tie, no reaping. */
export function orphanedPostgresChildren(
  procs: Proc[],
  dataDir: string,
  recorded: PostmasterRecord | undefined,
  tie?: OrphanTie,
): Proc[] {
  if (!recorded || !tie || confirmedPostmaster(procs, dataDir, recorded)) return [];
  const holder = procs.find((p) => p.pid === recorded.pid);
  const candidates = procs.filter(
    (p) =>
      p.ppid === recorded.pid &&
      isPostgres(p) &&
      p.start > 0 &&
      p.start >= recorded.startMs - CLOCK_SLACK_MS &&
      (!holder || p.start < holder.start),
  );
  const onPort = new Set(tie.listeners.filter((l) => l.port === tie.dbPort).map((l) => l.pid));
  const deadOwnerTies =
    !holder && onPort.has(recorded.pid) && tie.listeners.every((l) => l.pid !== recorded.pid || l.port === tie.dbPort);
  const dir = normDir(dataDir);
  return candidates.filter((p) => deadOwnerTies || onPort.has(p.pid) || servesDataDir(p.cmd, dir));
}

/** One cluster's processes: its live postmaster(s) (serving `dataDir`, or
 *  the one `postmaster.pid` names), everything under them, and the orphaned
 *  children of a dead postmaster `postmaster.pid` still names that are tied
 *  to this checkout's db port. A cluster on another data dir (another
 *  checkout's, or a throwaway one a unit test started from the very same
 *  binaries) is left alone. */
export function clusterProcesses(procs: Proc[], dataDir: string, recorded?: PostmasterRecord, tie?: OrphanTie): Proc[] {
  const dir = normDir(dataDir);
  const roots = procs.filter((p) => isPostgres(p) && !/--fork/.test(p.cmd) && servesDataDir(p.cmd, dir));
  const pm = confirmedPostmaster(procs, dataDir, recorded);
  if (pm) roots.push(pm);
  const tree = new Map<number, Proc>();
  for (const r of roots) for (const p of descendantsOf(procs, r.pid)) if (isPostgres(p)) tree.set(p.pid, p);
  for (const c of orphanedPostgresChildren(procs, dataDir, recorded, tie))
    for (const p of descendantsOf(procs, c.pid)) if (isPostgres(p)) tree.set(p.pid, p);
  return [...tree.values()];
}

// ── the Next server: this run's by pid AND creation time ─────────────

export interface RunPidsOptions {
  /** Taken just before spawn(): nothing created before it is ours. */
  runStartedMs?: number;
  /** Taken just after spawn() returned: the root was created by then, so a
   *  process under the root's pid created later is a reused pid. */
  spawnedAtMs?: number;
  /** How often the caller samples; bounds when a dead parent was last alive. */
  sampleIntervalMs?: number;
}

/** One process we saw: its creation time and when we last saw it alive. */
interface Seen {
  start: number;
  lastSeen: number;
}

/**
 * The processes this run owns: the Playwright child run.ts spawned (its
 * creation time between the run's start and spawn() returning), and every
 * process seen under it while the run went (the web server Playwright
 * starts, its workers, the browser), each remembered by pid AND creation
 * time, with when it was last seen alive. A pid Windows has since handed
 * to another program has another creation time, so it is not mistaken for
 * ours, whatever its command line says.
 */
export class RunPids {
  private readonly seen = new Map<number, Seen[]>();
  readonly runStartedMs: number;
  readonly spawnedAtMs: number;
  readonly sampleIntervalMs: number;

  constructor(
    readonly rootPid: number,
    opts: RunPidsOptions = {},
  ) {
    this.runStartedMs = opts.runStartedMs ?? 0;
    this.spawnedAtMs = opts.spawnedAtMs ?? Number.POSITIVE_INFINITY;
    this.sampleIntervalMs = opts.sampleIntervalMs ?? 3_000;
  }

  private afterRunStart(p: Proc): boolean {
    return p.start > 0 && p.start >= this.runStartedMs - CLOCK_SLACK_MS;
  }

  /** Is this the process spawn() started, not a later holder of its pid? */
  private isRoot(p: Proc): boolean {
    if (p.pid !== this.rootPid || !this.afterRunStart(p) || p.start > this.spawnedAtMs + CLOCK_SLACK_MS) return false;
    const known = this.seen.get(this.rootPid);
    return !known || known.some((s) => s.start === p.start);
  }

  private record(p: Proc, nowMs: number): void {
    const list = this.seen.get(p.pid) ?? [];
    const hit = list.find((s) => s.start === p.start);
    if (hit) hit.lastSeen = Math.max(hit.lastSeen, nowMs);
    else this.seen.set(p.pid, [...list, { start: p.start, lastSeen: nowMs }]);
  }

  /** Record the verified root, every process already ours that is still
   *  alive, and everything created under them. A browser that is not
   *  Playwright's own (the user's Chrome, Edge or Firefox, opened by the UI
   *  mode or the html report) is never ours, and nor is anything under it.
   *  Call it while the run goes. */
  observe(procs: Proc[], nowMs = Date.now()): void {
    const roots = procs.filter((p) => (this.isRoot(p) || this.owns(p)) && !isForeignBrowser(p));
    for (const r of roots) for (const p of descendantsOf(procs, r.pid, isForeignBrowser)) if (this.afterRunStart(p)) this.record(p, nowMs);
  }

  /** Is this exact process (pid and creation time) one we saw? */
  owns(p: Proc): boolean {
    return this.seen.get(p.pid)?.some((s) => s.start === p.start) ?? false;
  }

  /** Could a process created at `childStart` be the child of the one we saw
   *  under `pid`? Only if ours existed then: created by then, and last seen
   *  alive no more than a sample interval before. */
  ownedParentOf(pid: number, childStart: number): boolean {
    return (this.seen.get(pid) ?? []).some(
      (s) => s.start <= childStart && childStart <= s.lastSeen + this.sampleIntervalMs + CLOCK_SLACK_MS,
    );
  }

  /** The run's processes still alive as the same processes, root excluded. */
  stillAlive(procs: Proc[]): Proc[] {
    return procs.filter((p) => p.pid !== this.rootPid && this.owns(p));
  }

  /** Everything of this run alive now, root included, after recording it:
   *  what a memory stop kills. Nothing when the root is not verified. */
  liveTree(procs: Proc[], nowMs = Date.now()): Proc[] {
    this.observe(procs, nowMs);
    return procs.filter((p) => this.owns(p));
  }

  isAfterRunStart(p: Proc): boolean {
    return this.afterRunStart(p);
  }
}

/** Is this process one of the run's, or under one? Walks up the parents:
 *  a live parent counts only if it is older than its child; a parent that
 *  has exited (Windows keeps its pid on the child) counts only if we saw a
 *  process under that pid that existed when the child was created. */
function underRun(byPid: Map<number, Proc>, p: Proc, run: RunPids): boolean {
  if (!run.isAfterRunStart(p)) return false;
  let cur = p;
  const seen = new Set<number>();
  while (!seen.has(cur.pid)) {
    if (run.owns(cur)) return true;
    seen.add(cur.pid);
    const parent = byPid.get(cur.ppid);
    if (!parent) return cur.ppid > 0 && run.ownedParentOf(cur.ppid, cur.start);
    if (!createdAfter(cur, parent)) return false; // the pid was reused by a younger process
    cur = parent;
  }
  return false;
}

/** Listeners on the app port, split into this run's (by pid and creation
 *  time) and anything else, which is never touched. */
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

/**
 * The PowerShell that stops each target, one pid at a time, in the order
 * given: each pid's creation time is read again immediately before that
 * pid is stopped, and a pid whose creation time differs (it exited and
 * Windows reused it) is skipped. Never `taskkill /T`. Built only from
 * whole numbers, so nothing else can reach the script.
 */
export function windowsKillScript(targets: Proc[]): string {
  for (const t of targets) {
    if (!Number.isSafeInteger(t.pid) || t.pid <= 0 || !Number.isSafeInteger(t.start) || t.start <= 0) {
      throw new Error(`e2e: refusing to kill pid ${t.pid} with creation time ${t.start}: not a verified process`);
    }
  }
  // A flat pid,start list stepped by two: PowerShell flattens `@(@(a,b))`
  // when there is only one pair.
  const list = targets.map((t) => `${t.pid},${t.start}`).join(",");
  return (
    `$f = [long[]]@(${list}); ` +
    `for ($i = 0; $i -lt $f.Count; $i += 2) { $id = $f[$i]; $st = $f[$i + 1]; ` +
    `$c = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue; ` +
    `if ($c -and $c.CreationDate -and ([DateTimeOffset]$c.CreationDate).ToUnixTimeMilliseconds() -eq $st) { ` +
    `Stop-Process -Id $id -Force -ErrorAction SilentlyContinue; "killed $id" } }`
  );
}

// ── processes ────────────────────────────────────────────────────────

function sh(cmd: string, args: string[], timeoutMs = 20_000, env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env }, (_err, stdout) =>
      resolve(String(stdout ?? "")),
    );
  });
}

const PS = ["-NoProfile", "-NonInteractive", "-Command"];
const C_LOCALE = { ...process.env, LC_ALL: "C", LANG: "C" };

export async function listProcesses(): Promise<Proc[]> {
  if (process.platform === "win32") {
    const out = await sh("powershell.exe", [
      ...PS,
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine,ExecutablePath,Name," +
        "@{n='StartMs';e={ if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 } }} " +
        "| ConvertTo-Json -Compress",
    ]);
    try {
      return parseWindowsProcessJson(out);
    } catch {
      return [];
    }
  }
  return parsePsOutput(await sh("ps", ["-axo", "pid=,ppid=,rss=,lstart=,args="], 20_000, C_LOCALE));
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

/**
 * Kill exactly these processes, one verified pid at a time: a fresh listing
 * keeps only the targets still alive with the same creation time (oldest
 * first, so parents go before children), and each pid's creation time is
 * read once more immediately before it is stopped. Returns the pids killed.
 */
export async function killVerified(targets: Proc[]): Promise<number[]> {
  if (targets.length === 0) return [];
  const verified = stillSameProcesses(await listProcesses(), targets);
  if (verified.length === 0) return [];
  if (process.platform === "win32") {
    const out = await sh("powershell.exe", [...PS, windowsKillScript(verified)], 60_000);
    return [...out.matchAll(/killed (\d+)/g)].map((m) => Number(m[1]));
  }
  const killed: number[] = [];
  for (const t of verified) {
    const now = parseLstart(await sh("ps", ["-o", "lstart=", "-p", String(t.pid)], 5_000, C_LOCALE));
    if (now !== t.start) continue;
    try {
      process.kill(t.pid, "SIGKILL");
      killed.push(t.pid);
    } catch {
      // already gone
    }
  }
  return killed;
}

export function parseWindowsListenersJson(json: string): Listener[] {
  if (!json.trim()) return [];
  const raw = JSON.parse(json) as unknown;
  const list = (Array.isArray(raw) ? raw : [raw]) as Array<Record<string, unknown>>;
  return list.map((r) => ({ port: Number(r.LocalPort), pid: Number(r.OwningProcess) })).filter((l) => l.port > 0 && l.pid > 0);
}

/** `lsof -nP -iTCP -sTCP:LISTEN -F pn`: a `p<pid>` line, then its `n<addr>:<port>` lines. */
export function parseLsofListeners(text: string): Listener[] {
  const out: Listener[] = [];
  let pid = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid > 0) {
      const port = Number(/:(\d+)$/.exec(line)?.[1]);
      if (port > 0) out.push({ port, pid });
    }
  }
  return out;
}

/** Every TCP listener on the machine, with the pid the OS names as its owner. */
export async function listListeners(): Promise<Listener[]> {
  if (process.platform === "win32") {
    const out = await sh("powershell.exe", [
      ...PS,
      "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess | ConvertTo-Json -Compress",
    ]);
    try {
      return parseWindowsListenersJson(out);
    } catch {
      return [];
    }
  }
  return parseLsofListeners(await sh("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pn"]));
}

/**
 * The kill after a memory stop, retried on every tick until the child is
 * gone. One attempt used to be all: a process listing that timed out or came
 * back empty killed nothing. Each attempt runs the verified tree kill, then
 * kills the direct child by the handle Node holds (pid-safe: never a pid
 * Windows could have reused). Attempts never overlap.
 */
export class MemoryStopKiller {
  private busy = false;
  constructor(
    private readonly killTree: () => Promise<number[]>,
    private readonly killChild: () => void,
    private readonly childAlive: () => boolean,
  ) {}

  async tick(): Promise<void> {
    if (this.busy || !this.childAlive()) return;
    this.busy = true;
    try {
      await this.killTree();
    } catch {
      // A listing that failed is retried on the next tick.
    } finally {
      try {
        if (this.childAlive()) this.killChild();
      } finally {
        this.busy = false;
      }
    }
  }
}
