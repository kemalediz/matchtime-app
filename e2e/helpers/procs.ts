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
 * Ownership is decided by path, never by name: a process is this run's
 * only when its binary or command line lives under THIS checkout's own
 * `node_modules` (`<repo>/node_modules/@embedded-postgres/`, `<repo>/node_modules/next/`).
 * Matching on the bare checkout path would be wrong: a worktree lives
 * inside the main checkout, so the main checkout's path is a prefix of
 * every worktree's.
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
const under = (repo: string, ...parts: string[]) => `${norm(repo).replace(/\/+$/, "")}/${parts.join("/")}/`;

/** Every postgres started from THIS checkout's embedded-postgres binaries,
 *  plus (POSIX, where a child's title carries no path) the tree under the
 *  postmaster pid read from `postmaster.pid`. */
export function ownedPostgres(procs: Proc[], repo: string, postmasterPid?: number): Proc[] {
  const prefix = under(repo, "node_modules", "@embedded-postgres");
  const mine = new Map<number, Proc>();
  for (const p of procs) if (norm(p.exe).startsWith(prefix) || norm(p.cmd).includes(prefix)) mine.set(p.pid, p);
  if (postmasterPid) for (const p of descendantsOf(procs, postmasterPid)) mine.set(p.pid, p);
  return [...mine.values()];
}

/** Forked postgres children of this checkout whose postmaster is gone.
 *  A postmaster itself (no `--fork` in its command line) is never one:
 *  a cluster left up by a crashed run is reused by design (preflight.ts). */
export function orphanedPostgresChildren(procs: Proc[], repo: string): Proc[] {
  const owned = ownedPostgres(procs, repo);
  const ownedPids = new Set(owned.map((p) => p.pid));
  return owned.filter((p) => /--fork/.test(p.cmd) && !ownedPids.has(p.ppid));
}

/** One cluster's processes: the postmaster serving `dataDir`, its forked
 *  children, and any orphaned child of this checkout (the leak this file
 *  exists for). A throwaway cluster a unit test started from the same
 *  binaries, with a live postmaster on another data dir, is left alone. */
export function clusterProcesses(procs: Proc[], repo: string, dataDir: string, postmasterPid?: number): Proc[] {
  const owned = ownedPostgres(procs, repo, postmasterPid);
  const dir = norm(dataDir).replace(/\/+$/, "");
  const postmasters = owned.filter((p) => !/--fork/.test(p.cmd) && norm(p.cmd).includes(dir));
  const pmPids = new Set(postmasters.map((p) => p.pid));
  if (postmasterPid) pmPids.add(postmasterPid);
  const tree = new Map<number, Proc>();
  for (const pm of pmPids) for (const p of descendantsOf(procs, pm)) tree.set(p.pid, p);
  for (const p of orphanedPostgresChildren(procs, repo)) tree.set(p.pid, p);
  return [...tree.values()];
}

/** Listeners on the app port, split into this checkout's Next server (its
 *  command line, or an ancestor's, runs `<repo>/node_modules/next/`) and
 *  anything else, which is never touched. */
export function appServerLeftovers(procs: Proc[], listenerPids: number[], repo: string): { ours: Proc[]; foreign: Proc[] } {
  const nextDir = under(repo, "node_modules", "next");
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const ours: Proc[] = [];
  const foreign: Proc[] = [];
  for (const pid of listenerPids) {
    const p = byPid.get(pid);
    if (!p) continue;
    let cur: Proc | undefined = p;
    let mine = false;
    const seen = new Set<number>();
    while (cur && !seen.has(cur.pid)) {
      seen.add(cur.pid);
      if (norm(cur.cmd).includes(nextDir)) {
        mine = true;
        break;
      }
      cur = byPid.get(cur.ppid);
    }
    (mine ? ours : foreign).push(p);
  }
  return { ours, foreign };
}

/** This checkout's Next server processes for one port (a dev or prod
 *  server started by Playwright), for the memory sampler. */
export function appServerRoots(procs: Proc[], repo: string, port: number): Proc[] {
  const nextDir = under(repo, "node_modules", "next");
  const portRe = new RegExp(`--port\\s+${port}\\b`);
  return procs.filter((p) => norm(p.cmd).includes(nextDir) && portRe.test(p.cmd) && !/\bnpx\b|cmd\.exe/i.test(p.exe));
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
