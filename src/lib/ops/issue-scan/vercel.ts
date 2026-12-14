/**
 * Vercel runtime logs (`vercel logs --json`, JSON Lines ending with a
 * summary) to findings. Errors are grouped by route and message shape; the
 * Node deprecation warning every function prints is counted, not listed.
 * The Pro plan keeps runtime logs for about 12 hours, so the script asks
 * for at most that much.
 */
import { errorShape } from "./log-parse";
import type { ServerHint } from "./dm-correlate";
import type { Finding } from "./types";

export interface VercelLog {
  at: string;
  path: string;
  level: string;
  message: string;
}

export function parseVercelJsonLines(raw: string): { logs: VercelLog[]; error: string | null } {
  const logs: VercelLog[] = [];
  let error: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    let v: { type?: string; status?: string; message?: string; data?: Record<string, unknown> };
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (v.status === "error") error = String(v.message ?? "error");
    if (v.type !== "log" || !v.data) continue;
    const d = v.data;
    logs.push({
      at: String(d.timestamp ?? ""),
      path: String(d.requestPath ?? "?"),
      level: String(d.level ?? "?"),
      message: String(d.message ?? ""),
    });
  }
  return { logs, error };
}

const NOISE = [/DeprecationWarning/];

export function vercelFindings(logs: VercelLog[]): Finding[] {
  const groups = new Map<string, { n: number; first: string; path: string; shape: string; noise: boolean }>();
  for (const l of logs) {
    if (l.level !== "error" && l.level !== "fatal") continue;
    const firstLine = l.message.split("\n")[0];
    const noise = NOISE.some((re) => re.test(firstLine));
    const shape = noise ? "DeprecationWarning (node)" : errorShape(firstLine);
    const key = `${l.path}|${shape}`;
    const g = groups.get(key);
    if (g) {
      g.n++;
      if (l.at < g.first) g.first = l.at;
    } else groups.set(key, { n: 1, first: l.at, path: l.path, shape, noise });
  }
  return [...groups.values()].map((g) => ({
    severity: g.noise ? "note" : "issue",
    code: g.noise ? "vercel-noise" : "vercel-error",
    what: `${g.n}x ${g.path}: ${g.shape}`,
    at: g.first,
  }));
}

/** dm-reply's own log lines, as hints for the DM correlation. */
export function dmReplyHints(logs: VercelLog[]): ServerHint[] {
  return logs
    .filter((l) => l.path.startsWith("/api/whatsapp/dm-reply"))
    .map((l) => ({ at: l.at, text: errorShape(l.message.split("\n")[0]) }));
}
