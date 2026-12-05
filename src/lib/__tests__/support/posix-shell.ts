/**
 * Running the repo's POSIX shell scripts (scripts/*.sh) from vitest on any OS.
 *
 * On Linux and macOS nothing changes: the shell is `sh` from PATH and paths
 * are passed through untouched.
 *
 * On Windows (the CS2 dev host) two things break the scripts, neither of
 * them a bug in the scripts:
 *   1. `sh` is usually not on the Windows PATH (Git for Windows puts only
 *      Git\cmd there), so spawning "sh" fails with ENOENT unless vitest
 *      happened to be launched from Git Bash.
 *   2. Node hands out paths like C:\Users\x\repo\scripts\deploy-pi.sh. The
 *      scripts locate themselves with `case "$0" in /*)`, which a drive
 *      path never matches, and backslashes inside an `sh -c` string or a
 *      generated script are eaten as escapes. Git Bash understands its own
 *      /c/Users/x/... form, so paths that cross into the shell go through
 *      shPath().
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export const IS_WINDOWS = process.platform === "win32";

/** Git for Windows' sh launcher (bin\sh.exe), which also puts its tools (sed, curl, mktemp) on PATH. */
function gitForWindowsSh(): string | null {
  const candidates: string[] = [];
  // git --exec-path is e.g. C:/Program Files/Git/mingw64/libexec/git-core: walk up to the Git root.
  const exec = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  if (exec.status === 0 && exec.stdout.trim()) {
    let dir = path.resolve(exec.stdout.trim());
    for (let i = 0; i < 5; i++) {
      candidates.push(path.join(dir, "bin", "sh.exe"));
      dir = path.dirname(dir);
    }
  }
  for (const root of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]) {
    if (root) candidates.push(path.join(root, "Git", "bin", "sh.exe"));
  }
  return candidates.find((c) => existsSync(c)) ?? null;
}

/**
 * The shell to run POSIX scripts with: `sh` on Linux and macOS; on Windows,
 * Git for Windows' sh (bash in POSIX mode). If Git for Windows cannot be
 * found this stays "sh", so the tests fail loudly with ENOENT rather than
 * being skipped.
 */
export const POSIX_SH: string = IS_WINDOWS ? (gitForWindowsSh() ?? "sh") : "sh";

/**
 * The name process.env really uses for PATH: "PATH" on Linux and macOS,
 * usually "Path" on Windows. Overriding it under another spelling would
 * hand the child two PATH entries, and which one wins is not defined.
 */
export const PATH_KEY: string = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

/**
 * A path as the POSIX shell should see it. Identity on Linux and macOS; on
 * Windows, C:\Users\x\f.sh becomes /c/Users/x/f.sh.
 */
export function shPath(p: string): string {
  if (!IS_WINDOWS) return p;
  const fwd = p.replace(/\\/g, "/");
  const m = fwd.match(/^([A-Za-z]):(\/.*)?$/);
  return m ? `/${m[1].toLowerCase()}${m[2] ?? "/"}` : fwd;
}
