/**
 * Bot-log events (already cut to the scan window) to digest findings.
 * DM verdicts come from dm-correlate.ts; this file covers everything else
 * the log tells us: unreadable edits, the watchdog, restarts and
 * reconnects, sends WhatsApp rejected, failed platform DMs, and other
 * error lines (grouped by shape, never their full text).
 */
import type { DmVerdict } from "./dm-correlate";
import { describeDm } from "./dm-correlate";
import type { LogEvent } from "./log-parse";
import type { Finding } from "./types";

export function dmFindings(verdicts: DmVerdict[], replyWindowMin: number): Finding[] {
  const out: Finding[] = [];
  for (const v of verdicts) {
    const ev = v.dm.msgId ? [v.dm.msgId] : [];
    if (v.kind === "unanswered") {
      out.push({ severity: "issue", code: "unanswered-dm", what: `DM got no reply within ${replyWindowMin}m: ${describeDm(v.dm)}`, at: v.dm.at, evidence: ev });
    } else if (v.kind === "forward-failed") {
      out.push({ severity: "issue", code: "dm-forward-failed", what: `DM could not be forwarded to the server: ${describeDm(v.dm)}`, at: v.dm.at, evidence: ev });
    } else if (v.kind === "silent-by-design") {
      out.push({ severity: "note", code: "dm-silent-by-design", what: `silent by design? ${describeDm(v.dm)} (${v.why})`, at: v.dm.at, evidence: ev });
    } else if (v.kind === "not-forwarded" && (v.dm.bodyLen ?? 0) > 0) {
      out.push({ severity: "note", code: "dm-not-forwarded", what: `DM seen but never forwarded: ${describeDm(v.dm)}`, at: v.dm.at, evidence: ev });
    }
  }
  return out;
}

export interface LogFindingOptions {
  /** More reconnects than this in the window is an issue, not a note. */
  reconnectIssueAt?: number;
  /** More process starts than this in the window is an issue. */
  restartIssueAt?: number;
}

/** Default reconnect count above which reconnects are an issue, not a note. */
const RECONNECT_ISSUE_AT_DEFAULT = 6;

export function logFindings(events: LogEvent[], opts: LogFindingOptions = {}): Finding[] {
  const out: Finding[] = [];
  const reconnectIssueAt = opts.reconnectIssueAt ?? RECONNECT_ISSUE_AT_DEFAULT;
  const restartIssueAt = opts.restartIssueAt ?? 2;

  const disconnects: Record<string, number> = {};
  let firstDisc: string | undefined;
  const readies: string[] = [];
  const held = new Map<string, number>();
  const errors = new Map<string, { n: number; first: string }>();
  const silences: number[] = [];

  for (const e of events) {
    switch (e.kind) {
      case "unreadable-edit": {
        const where = e.chat.endsWith("@g.us") ? `group ${e.chat}` : `DM ${e.chat}`;
        out.push({
          severity: "issue",
          code: "unreadable-edit",
          what: `edit the bot cannot read (secretEncType=${e.encType ?? "?"}) in ${where}, target=${e.target ?? "?"} targetFromMe=${e.targetFromMe ?? "?"}`,
          at: e.at,
          evidence: [e.id, e.target].filter((x): x is string => !!x),
        });
        break;
      }
      case "platform-dm":
        if (!e.ok) out.push({ severity: "issue", code: "platform-dm-failed", what: `platform DM ${e.jobId} (${e.purpose}) FAILED on the Pi`, at: e.at, evidence: [e.jobId] });
        break;
      case "send-rejected":
        out.push({ severity: "issue", code: "send-rejected", what: `WhatsApp rejected a send (smax-invalid ${e.code})`, at: e.at, evidence: e.msgId ? [e.msgId] : [] });
        break;
      case "watchdog-critical":
        out.push({ severity: "issue", code: "watchdog-critical", what: e.text, at: e.at });
        break;
      case "watchdog-probe-failed":
        out.push({ severity: "issue", code: "watchdog-probe-failed", what: e.text, at: e.at });
        break;
      case "watchdog-silent":
        silences.push(e.seconds);
        break;
      case "process-start":
        readies.push(e.at);
        break;
      case "disconnect":
        disconnects[e.status] = (disconnects[e.status] ?? 0) + 1;
        firstDisc ??= e.at;
        break;
      case "rate-held":
        held.set(e.key, (held.get(e.key) ?? 0) + 1);
        break;
      case "error": {
        const cur = errors.get(e.text);
        if (cur) cur.n++;
        else errors.set(e.text, { n: 1, first: e.at });
        break;
      }
      default:
        break;
    }
  }

  const discTotal = Object.values(disconnects).reduce((a, b) => a + b, 0);
  if (discTotal > 0) {
    const by = Object.entries(disconnects).map(([s, n]) => `${s}x${n}`).join(" ");
    out.push({ severity: discTotal > reconnectIssueAt ? "issue" : "note", code: "reconnects", what: `${discTotal} WhatsApp disconnect(s), status ${by}`, at: firstDisc });
  }
  if (readies.length > 0) {
    out.push({
      severity: readies.length > restartIssueAt ? "issue" : "note",
      code: "restarts",
      what: `bot process started ${readies.length} time(s) (deploy, watchdog or crash restart)`,
      at: readies[0],
    });
  }
  if (silences.length > 0) {
    out.push({ severity: "note", code: "watchdog-silent", what: `watchdog saw no inbound for 20m+ ${silences.length} time(s) (max ${Math.max(...silences)}s); logging only` });
  }
  if (held.size > 0) {
    const repeat = [...held.entries()].filter(([, n]) => n >= 5);
    out.push({
      severity: repeat.length > 0 ? "issue" : "note",
      code: "rate-held",
      what: `${held.size} DM(s) held by the rate limit${repeat.length > 0 ? `; held 5+ times: ${repeat.map(([k, n]) => `${k}x${n}`).join(", ")}` : ""}`,
    });
  }
  for (const [shape, { n, first }] of errors) {
    out.push({ severity: "note", code: "log-error", what: `${n}x ${shape}`, at: first });
  }
  return out;
}
