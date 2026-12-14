/**
 * The digest a person (or the main session) reads every 30 minutes:
 * ISSUES first, then NOTES, then one summary line. Compact on purpose.
 */
import type { Finding, ScanWindow, SourceStatus } from "./types";

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(5, 16).replace("T", " ");
};

function line(f: Finding): string {
  const at = f.at ? `[${hhmm(f.at)}Z] ` : "";
  const ev = f.evidence && f.evidence.length > 0 ? ` {${f.evidence.join(", ")}}` : "";
  return `- ${at}${f.code}: ${f.what}${ev}`;
}

function sortFindings(fs: Finding[]): Finding[] {
  return [...fs].sort((a, b) => (a.at ?? "~").localeCompare(b.at ?? "~") || a.code.localeCompare(b.code));
}

export function summaryLine(findings: Finding[], window: ScanWindow, sources: SourceStatus[]): string {
  const issues = findings.filter((f) => f.severity === "issue").length;
  const notes = findings.length - issues;
  const failed = sources.filter((s) => !s.ok).map((s) => s.name);
  return (
    `scan ${window.from.toISOString()} -> ${window.to.toISOString()}: ${issues} issue(s), ${notes} note(s)` +
    (failed.length > 0 ? `; sources not read: ${failed.join(", ")}` : "")
  );
}

export function formatDigest(findings: Finding[], window: ScanWindow, sources: SourceStatus[]): string {
  const issues = sortFindings(findings.filter((f) => f.severity === "issue"));
  const notes = sortFindings(findings.filter((f) => f.severity === "note"));
  const out: string[] = [];
  out.push(`ISSUES (${issues.length})`);
  out.push(...(issues.length > 0 ? issues.map(line) : ["- none"]));
  out.push("");
  out.push(`NOTES (${notes.length})`);
  out.push(...(notes.length > 0 ? notes.map(line) : ["- none"]));
  out.push("");
  out.push(`SOURCES: ${sources.map((s) => `${s.name}=${s.ok ? "ok" : "FAILED"} (${s.detail})`).join("; ")}`);
  out.push(summaryLine(findings, window, sources));
  return out.join("\n");
}

export function digestJson(findings: Finding[], window: ScanWindow, sources: SourceStatus[]) {
  return {
    window: { from: window.from.toISOString(), to: window.to.toISOString() },
    summary: summaryLine(findings, window, sources),
    issues: sortFindings(findings.filter((f) => f.severity === "issue")),
    notes: sortFindings(findings.filter((f) => f.severity === "note")),
    sources,
  };
}
