/**
 * Production rows (already read, read-only) to digest findings. Pure: the
 * script does the SQL; these rules decide what is an issue.
 *
 * Message words never reach here: whether a message tagged MatchTime is
 * worked out in SQL, and only the boolean comes back.
 */
import type { Finding } from "./types";

export interface GroupMessageRow {
  waMessageId: string;
  orgName: string;
  groupId: string;
  authorName: string | null;
  authorPhone: string | null;
  handledBy: string;
  intent: string | null;
  action: string | null;
  createdAt: string;
  tagged: boolean;
  degradations: string[];
}

export interface HqMessageRow {
  waMessageId: string;
  orgName: string;
  senderName: string | null;
  hqOutcome: string | null;
  createdAt: string;
  tagged: boolean;
}

export interface PlatformJobRow {
  id: string;
  kind: string;
  purpose: string;
  phone: string | null;
  status: string;
  sendAfter: string | null;
  createdAt: string;
  failedAt: string | null;
  failReason: string | null;
}

export interface BotJobRow {
  id: string;
  orgName: string;
  kind: string;
  phone: string | null;
  sendAfter: string | null;
  createdAt: string;
  /** The club is paused for its fee: MatchTime is quiet there on purpose. */
  orgPaused: boolean;
  /** whatsappBotEnabled is off: muted on purpose. */
  orgMuted: boolean;
  /** Approved through self-join less than 28 days ago: member DMs are capped per day. */
  orgNewClubDmCap: boolean;
}

export interface PoolAskRow {
  id: string;
  orgName: string;
  matchId: string;
  matchDate: string;
  status: string;
  createdAt: string;
  offers: number;
}

export interface PoolOfferRow {
  id: string;
  orgName: string;
  userId: string;
  poolAskId: string;
  sentAt: string | null;
  expiresAt: string;
  outcome: string | null;
  createdAt: string;
}

export interface MatchRow {
  id: string;
  orgName: string;
  activityName: string;
  date: string;
  status: string;
  maxPlayers: number;
  confirmed: number;
  /** userIds with more than one attendance row on this match. */
  dupUsers: string[];
  /** Other live matches of the same activity on the same day. */
  sameDayTwins: number;
}

const short = (s: string | null | undefined, n = 80) => (s ?? "").replace(/\s+/g, " ").slice(0, n);
const who = (name: string | null, phone: string | null) => [name ?? "?", phone].filter(Boolean).join(" ");

/** No action taken: nothing written, nothing said, nothing reacted. */
export function isNoAction(r: Pick<GroupMessageRow, "handledBy" | "action">): boolean {
  if (["router-gate", "ignored", "late-message", "ai-daily-cap", "deduped"].includes(r.handledBy)) return true;
  if (r.action === null) return true;
  return r.action.split("+").every((a) => a === "none" || a === "");
}

export function groupMessageFindings(rows: GroupMessageRow[]): Finding[] {
  const out: Finding[] = [];
  for (const r of rows) {
    const where = `${r.orgName} ${r.groupId}`;
    if (r.handledBy === "error") {
      out.push({ severity: "issue", code: "analysis-error", what: `analysis failed (intent=${r.intent ?? "?"}) for ${who(r.authorName, r.authorPhone)} in ${where}`, at: r.createdAt, evidence: [r.waMessageId] });
      continue;
    }
    if (r.tagged && isNoAction(r)) {
      const noise = r.intent === "noise" || r.intent === null;
      out.push({
        severity: noise ? "note" : "issue",
        code: noise ? "tagged-noise" : "tagged-no-action",
        what: `${noise ? "tagged, read as noise, no reply (silent by design?)" : "tagged, no action or reply"}: ${who(r.authorName, r.authorPhone)} in ${where} handledBy=${r.handledBy} intent=${r.intent ?? "-"} action=${r.action ?? "-"}`,
        at: r.createdAt,
        evidence: [r.waMessageId],
      });
    }
    if (r.handledBy === "ai-daily-cap") {
      out.push({ severity: "issue", code: "ai-daily-cap", what: `AI daily cap hit in ${where}`, at: r.createdAt, evidence: [r.waMessageId] });
    }
    for (const d of r.degradations) {
      out.push({ severity: "note", code: "degradation", what: `pipeline degradation in ${where}: ${short(d, 90)}`, at: r.createdAt, evidence: [r.waMessageId] });
    }
  }
  return out;
}

export function hqFindings(rows: HqMessageRow[]): Finding[] {
  const out: Finding[] = [];
  for (const r of rows) {
    if (!r.tagged) continue;
    const o = r.hqOutcome ?? "";
    if (o === "" || o === "silent" || o === "ignored" || /fail|error/i.test(o)) {
      out.push({
        severity: "issue",
        code: "hq-tag-no-action",
        what: `HQ tag got outcome "${o || "none"}": ${r.senderName ?? "?"} in ${r.orgName} HQ`,
        at: r.createdAt,
        evidence: [r.waMessageId],
      });
    }
  }
  return out;
}

export const STALL_MS = 10 * 60 * 1000;

/** A DM queue is paced (one DM every few seconds, more held behind it): give it longer. */
export const DM_STALL_MS = 30 * 60 * 1000;
/** A queued PlatformJob due longer ago than this is old news, not a live stall. */
export const PLATFORM_JOB_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

export function jobFindings(platform: PlatformJobRow[], bot: BotJobRow[], now: Date, window: { from: Date }): Finding[] {
  const out: Finding[] = [];
  const nowMs = now.getTime();
  for (const j of platform) {
    if (j.status === "failed" && j.failedAt && Date.parse(j.failedAt) >= window.from.getTime()) {
      out.push({ severity: "issue", code: "platform-job-failed", what: `PlatformJob ${j.kind}/${j.purpose} to ${j.phone ?? "?"} failed: ${short(j.failReason)}`, at: j.failedAt, evidence: [j.id] });
    } else if (j.status === "queued" || j.status === "claimed") {
      const due = Date.parse(j.sendAfter ?? j.createdAt);
      const late = nowMs - due;
      if (late > STALL_MS && late <= PLATFORM_JOB_MAX_AGE_MS) {
        out.push({ severity: "issue", code: "platform-job-stalled", what: `PlatformJob ${j.kind}/${j.purpose} to ${j.phone ?? "?"} still ${j.status} ${Math.round(late / 60000)}m past due`, at: new Date(due).toISOString(), evidence: [j.id] });
      }
    }
  }
  for (const j of bot) {
    if (j.orgPaused || j.orgMuted) continue;
    const due = Date.parse(j.sendAfter ?? j.createdAt);
    const late = nowMs - due;
    const isDm = j.kind === "dm";
    if (late <= (isDm ? DM_STALL_MS : STALL_MS)) continue;
    const what = `BotJob ${j.kind} (${j.orgName}) to ${j.phone ?? "group"} unsent ${Math.round(late / 60000)}m past due`;
    if (isDm && j.orgNewClubDmCap) {
      out.push({ severity: "note", code: "bot-job-held-new-club-cap?", what: `${what}; the club is under the new-club DM cap`, at: new Date(due).toISOString(), evidence: [j.id] });
    } else {
      out.push({ severity: "issue", code: "bot-job-stalled", what, at: new Date(due).toISOString(), evidence: [j.id] });
    }
  }
  return out;
}

/** Findings about a state that lasts (a stall, an open ask), printed once a day, not every run. */
const ONGOING = new Set([
  "platform-job-stalled",
  "bot-job-stalled",
  "bot-job-held-new-club-cap?",
  "pool-ask-open-after-kickoff",
  "pool-ask-no-offers",
  "pool-offer-unsent",
  "pool-offer-unresolved",
  "match-over-capacity",
  "match-duplicate-attendance",
  "match-same-day-twin",
  "match-not-closed",
]);
export const REPORT_AGAIN_MS = 24 * 60 * 60 * 1000;

export function dedupeReported(
  findings: Finding[],
  reported: Record<string, string>,
  now: Date,
): { findings: Finding[]; reported: Record<string, string> } {
  const keep: Record<string, string> = {};
  for (const [k, at] of Object.entries(reported)) if (now.getTime() - Date.parse(at) < REPORT_AGAIN_MS) keep[k] = at;
  const out: Finding[] = [];
  for (const f of findings) {
    if (!ONGOING.has(f.code)) {
      out.push(f);
      continue;
    }
    const key = `${f.code}:${f.evidence?.[0] ?? f.what}`;
    if (key in keep) continue;
    keep[key] = now.toISOString();
    out.push(f);
  }
  return { findings: out, reported: keep };
}

export function poolFindings(asks: PoolAskRow[], offers: PoolOfferRow[], now: Date): Finding[] {
  const out: Finding[] = [];
  const nowMs = now.getTime();
  for (const a of asks) {
    if (a.status !== "open") continue;
    if (Date.parse(a.matchDate) < nowMs) {
      out.push({ severity: "issue", code: "pool-ask-open-after-kickoff", what: `PoolAsk still open after kickoff (${a.orgName}, match ${a.matchDate})`, at: a.createdAt, evidence: [a.id, a.matchId] });
    } else if (a.offers === 0 && nowMs - Date.parse(a.createdAt) > STALL_MS) {
      out.push({ severity: "issue", code: "pool-ask-no-offers", what: `PoolAsk open ${Math.round((nowMs - Date.parse(a.createdAt)) / 60000)}m with no offers (${a.orgName})`, at: a.createdAt, evidence: [a.id, a.matchId] });
    }
  }
  for (const o of offers) {
    if (o.outcome !== null) continue;
    if (!o.sentAt && nowMs - Date.parse(o.createdAt) > STALL_MS) {
      out.push({ severity: "issue", code: "pool-offer-unsent", what: `PoolOffer to user ${o.userId} (${o.orgName}) never sent`, at: o.createdAt, evidence: [o.id, o.poolAskId] });
    } else if (nowMs - Date.parse(o.expiresAt) > STALL_MS) {
      out.push({ severity: "issue", code: "pool-offer-unresolved", what: `PoolOffer to user ${o.userId} (${o.orgName}) expired ${o.expiresAt} but has no outcome`, at: o.expiresAt, evidence: [o.id, o.poolAskId] });
    }
  }
  return out;
}

const LIVE = new Set(["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"]);

export function matchFindings(matches: MatchRow[], now: Date): Finding[] {
  const out: Finding[] = [];
  const nowMs = now.getTime();
  for (const m of matches) {
    const where = `${m.orgName} / ${m.activityName} ${m.date}`;
    if (!LIVE.has(m.status)) continue;
    if (m.confirmed > m.maxPlayers) {
      out.push({ severity: "issue", code: "match-over-capacity", what: `${m.confirmed} CONFIRMED > maxPlayers ${m.maxPlayers}: ${where}`, evidence: [m.id] });
    }
    if (m.dupUsers.length > 0) {
      out.push({ severity: "issue", code: "match-duplicate-attendance", what: `duplicate attendance rows for ${m.dupUsers.length} user(s): ${where}`, evidence: [m.id, ...m.dupUsers] });
    }
    if (m.sameDayTwins > 0) {
      out.push({ severity: "issue", code: "match-same-day-twin", what: `${m.sameDayTwins + 1} live matches of one activity on the same day: ${where}`, evidence: [m.id] });
    }
    if (Date.parse(m.date) < nowMs - 6 * 60 * 60 * 1000) {
      out.push({ severity: "note", code: "match-not-closed", what: `kickoff 6h+ ago but still ${m.status}: ${where}`, evidence: [m.id] });
    }
  }
  return out;
}

/** Test and dormant clubs the scanner leaves out of club-level checks. */
export function isTestOrg(name: string): boolean {
  return /^benchtest/i.test(name) || /\btest\b/i.test(name) || /^staff/i.test(name);
}
