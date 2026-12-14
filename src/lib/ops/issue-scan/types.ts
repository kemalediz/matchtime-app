/**
 * Shared shapes for the read-only issue scanner (T604, scripts/scan-issues.ts).
 *
 * A Finding is one line of the digest. ISSUES are likely real problems a
 * person should look at now; NOTES are lower-signal context. Findings carry
 * ids, JIDs, names and phone numbers (Kemal's rule: bot logs keep ids), and
 * never the words of a message.
 */

export type Severity = "issue" | "note";

export interface Finding {
  severity: Severity;
  /** Short stable category, e.g. "unanswered-dm", "job-failed". */
  code: string;
  /** One line: what happened, who or where. */
  what: string;
  /** When it happened (ISO), if it has one time. */
  at?: string;
  /** Evidence ids (message ids, job ids, match ids). */
  evidence?: string[];
}

export interface ScanWindow {
  from: Date;
  to: Date;
}

/** Where a source stands after the run: read, skipped (with why), or failed. */
export interface SourceStatus {
  name: string;
  ok: boolean;
  detail: string;
}
