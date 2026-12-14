import { describe, expect, it } from "vitest";
import { groupMessageFindings, hqFindings, isNoAction, isTestOrg, jobFindings, matchFindings, poolFindings } from "../db-findings";
import { formatDigest } from "../digest";
import { logFindings } from "../log-findings";
import { parseLog } from "../log-parse";
import { parseVercelJsonLines, vercelFindings } from "../vercel";

const now = new Date("2026-12-14T12:00:00.000Z");
const window = { from: new Date("2026-12-14T11:00:00.000Z"), to: now };

describe("logFindings", () => {
  it("turns unreadable edits, rejected sends and failed platform DMs into issues, and counts the rest", () => {
    const raw = [
      "2026-12-14T11:01:00.000Z [baileys][msg] upsert=notify chat=111@lid id=E1 age=1s skipped: secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads target=T1 targetFromMe=false",
      '2026-12-14T11:02:00.000Z [baileys warn] smax-invalid (479): stanza rejected by server {"msgId":"3EB0X"}',
      "2026-12-14T11:03:00.000Z [platform] DM cmjob1 (otp) FAILED, reported as failed:",
      "2026-12-14T11:04:00.000Z Client disconnected: connection closed (status 428), reconnecting in 1000ms (attempt 1)",
      "2026-12-14T11:05:00.000Z MatchTime WhatsApp Bot starting...",
      "2026-12-14T11:06:00.000Z [FNF] scheduler tick failed: TypeError: fetch failed",
      "2026-12-14T11:07:00.000Z [FNF] scheduler tick failed: TypeError: fetch failed",
    ].join("\n");
    const f = logFindings(parseLog(raw));
    const byCode = Object.fromEntries(f.map((x) => [x.code, x]));
    expect(byCode["unreadable-edit"]).toMatchObject({ severity: "issue", evidence: ["E1", "T1"] });
    expect(byCode["send-rejected"]).toMatchObject({ severity: "issue", evidence: ["3EB0X"] });
    expect(byCode["platform-dm-failed"]).toMatchObject({ severity: "issue" });
    expect(byCode["reconnects"]).toMatchObject({ severity: "note", what: "1 WhatsApp disconnect(s), status 428x1" });
    expect(byCode["restarts"]).toMatchObject({ severity: "note" });
    expect(byCode["log-error"]).toMatchObject({ severity: "note", what: "2x [FNF] scheduler tick failed: TypeError: fetch failed" });
  });
});

describe("group and HQ messages", () => {
  const base = { waMessageId: "W1", orgName: "FNF", groupId: "1-2@g.us", authorName: "Ali", authorPhone: "4477", createdAt: "2026-12-14T11:10:00.000Z", degradations: [] as string[] };
  it("decides what 'no action' means", () => {
    expect(isNoAction({ handledBy: "router-gate", action: null })).toBe(true);
    expect(isNoAction({ handledBy: "attendance-engine", action: "none" })).toBe(true);
    expect(isNoAction({ handledBy: "admin-ops-engine", action: "none+none" })).toBe(true);
    expect(isNoAction({ handledBy: "admin-ops-engine", action: "none+partner-ask:2" })).toBe(false);
    expect(isNoAction({ handledBy: "answer-engine", action: "reply" })).toBe(false);
  });
  it("flags a tagged request with no action, notes tagged noise, ignores untagged", () => {
    const f = groupMessageFindings([
      { ...base, handledBy: "attendance-engine", intent: "replacement_request", action: "none", tagged: true },
      { ...base, waMessageId: "W2", handledBy: "router-gate", intent: "noise", action: null, tagged: true },
      { ...base, waMessageId: "W3", handledBy: "router-gate", intent: "noise", action: null, tagged: false },
      { ...base, waMessageId: "W4", handledBy: "error", intent: "in", action: null, tagged: false },
      { ...base, waMessageId: "W5", handledBy: "answer-engine", intent: "question", action: "reply", tagged: true, degradations: ["extractor W5: timeout"] },
    ]);
    expect(f.map((x) => [x.severity, x.code, x.evidence?.[0]])).toEqual([
      ["issue", "tagged-no-action", "W1"],
      ["note", "tagged-noise", "W2"],
      ["issue", "analysis-error", "W4"],
      ["note", "degradation", "W5"],
    ]);
  });
  it("flags a tagged HQ message that stayed silent", () => {
    const f = hqFindings([
      { waMessageId: "H1", orgName: "FNF", senderName: "Org", hqOutcome: "silent", createdAt: "x", tagged: true },
      { waMessageId: "H2", orgName: "FNF", senderName: "Org", hqOutcome: "squad-changed", createdAt: "x", tagged: true },
      { waMessageId: "H3", orgName: "FNF", senderName: "Org", hqOutcome: "silent", createdAt: "x", tagged: false },
    ]);
    expect(f.map((x) => x.evidence?.[0])).toEqual(["H1"]);
  });
});

describe("jobs, pool, matches", () => {
  it("flags failed and stalled jobs", () => {
    const f = jobFindings(
      [
        { id: "P1", kind: "dm", purpose: "otp", phone: "4477", status: "failed", sendAfter: null, createdAt: "2026-12-14T11:00:00Z", failedAt: "2026-12-14T11:30:00Z", failReason: "not-connected" },
        { id: "P2", kind: "dm", purpose: "pool-offer", phone: "4477", status: "queued", sendAfter: "2026-12-14T11:40:00Z", createdAt: "2026-12-14T11:00:00Z", failedAt: null, failReason: null },
        { id: "P3", kind: "dm", purpose: "pool-offer", phone: "4477", status: "queued", sendAfter: "2026-12-14T11:55:00Z", createdAt: "2026-12-14T11:00:00Z", failedAt: null, failReason: null },
        { id: "P4", kind: "dm", purpose: "otp", phone: "4477", status: "failed", sendAfter: null, createdAt: "2026-10-01T00:00:00Z", failedAt: "2026-10-01T00:00:00Z", failReason: "old" },
      ],
      [{ id: "B1", orgName: "FNF", kind: "dm", phone: "4477", sendAfter: null, createdAt: "2026-12-14T11:00:00Z", orgPaused: false, orgMuted: false, orgNewClubDmCap: false }],
      now,
      window,
    );
    expect(f.map((x) => [x.code, x.evidence?.[0]])).toEqual([
      ["platform-job-failed", "P1"],
      ["platform-job-stalled", "P2"],
      ["bot-job-stalled", "B1"],
    ]);
  });
  it("flags stuck pool asks and offers", () => {
    const f = poolFindings(
      [
        { id: "A1", orgName: "FNF", matchId: "M1", matchDate: "2026-12-14T10:00:00Z", status: "open", createdAt: "2026-12-13T10:00:00Z", offers: 3 },
        { id: "A2", orgName: "FNF", matchId: "M2", matchDate: "2026-12-15T10:00:00Z", status: "open", createdAt: "2026-12-14T11:00:00Z", offers: 0 },
        { id: "A3", orgName: "FNF", matchId: "M3", matchDate: "2026-12-15T10:00:00Z", status: "open", createdAt: "2026-12-14T11:58:00Z", offers: 0 },
      ],
      [
        { id: "O1", orgName: "FNF", userId: "U1", poolAskId: "A2", sentAt: null, expiresAt: "2026-12-14T13:00:00Z", outcome: null, createdAt: "2026-12-14T11:00:00Z" },
        { id: "O2", orgName: "FNF", userId: "U2", poolAskId: "A2", sentAt: "2026-12-14T09:00:00Z", expiresAt: "2026-12-14T11:00:00Z", outcome: null, createdAt: "2026-12-14T09:00:00Z" },
        { id: "O3", orgName: "FNF", userId: "U3", poolAskId: "A2", sentAt: "2026-12-14T09:00:00Z", expiresAt: "2026-12-14T11:00:00Z", outcome: "expired", createdAt: "2026-12-14T09:00:00Z" },
      ],
      now,
    );
    expect(f.map((x) => [x.code, x.evidence?.[0]])).toEqual([
      ["pool-ask-open-after-kickoff", "A1"],
      ["pool-ask-no-offers", "A2"],
      ["pool-offer-unsent", "O1"],
      ["pool-offer-unresolved", "O2"],
    ]);
  });
  it("flags over-capacity, duplicate rows and same-day twins on live matches only", () => {
    const m = { orgName: "FNF", activityName: "Fri", date: "2026-12-18T19:00:00Z", maxPlayers: 14, dupUsers: [] as string[], sameDayTwins: 0 };
    const f = matchFindings(
      [
        { ...m, id: "M1", status: "UPCOMING", confirmed: 15 },
        { ...m, id: "M2", status: "UPCOMING", confirmed: 10, dupUsers: ["U1"] },
        { ...m, id: "M3", status: "CANCELLED", confirmed: 20 },
        { ...m, id: "M4", status: "TEAMS_GENERATED", confirmed: 14, sameDayTwins: 1 },
      ],
      now,
    );
    expect(f.map((x) => [x.code, x.evidence?.[0]])).toEqual([
      ["match-over-capacity", "M1"],
      ["match-duplicate-attendance", "M2"],
      ["match-same-day-twin", "M4"],
    ]);
  });
  it("recognises test clubs", () => {
    expect(isTestOrg("BenchTest mpl6m779")).toBe(true);
    expect(isTestOrg("MT Test")).toBe(true);
    expect(isTestOrg("FNF")).toBe(false);
    expect(isTestOrg("Friday MT Community")).toBe(false);
  });
});

describe("vercel and digest", () => {
  it("parses JSON lines, groups errors, counts the deprecation warning as noise", () => {
    const raw = [
      JSON.stringify({ type: "log", data: { timestamp: "2026-12-14T11:00:00Z", requestPath: "/api/whatsapp/due-posts", level: "error", message: "(node:8) DeprecationWarning: Calling client.query" } }),
      JSON.stringify({ type: "log", data: { timestamp: "2026-12-14T11:01:00Z", requestPath: "/api/whatsapp/analyze", level: "error", message: "Error: boom\n  at x" } }),
      JSON.stringify({ type: "log", data: { timestamp: "2026-12-14T11:02:00Z", requestPath: "/api/whatsapp/analyze", level: "error", message: "Error: boom" } }),
      JSON.stringify({ type: "summary", recordsReturned: 3 }),
    ].join("\n");
    const { logs, error } = parseVercelJsonLines(raw);
    expect(error).toBeNull();
    const f = vercelFindings(logs);
    expect(f.map((x) => [x.severity, x.what])).toEqual([
      ["note", "1x /api/whatsapp/due-posts: DeprecationWarning (node)"],
      ["issue", "2x /api/whatsapp/analyze: Error: boom"],
    ]);
    expect(parseVercelJsonLines('{"status":"error","message":"outside retention"}').error).toBe("outside retention");
  });
  it("prints ISSUES, NOTES, sources and a summary line", () => {
    const d = formatDigest(
      [
        { severity: "note", code: "reconnects", what: "1 disconnect" },
        { severity: "issue", code: "unanswered-dm", what: "Adam", at: "2026-12-14T11:01:51.000Z", evidence: ["3AD9"] },
      ],
      window,
      [{ name: "pi-log", ok: true, detail: "120 lines" }, { name: "vercel", ok: false, detail: "cli missing" }],
    );
    expect(d).toContain("ISSUES (1)\n- [12-14 11:01Z] unanswered-dm: Adam {3AD9}");
    expect(d).toContain("NOTES (1)\n- reconnects: 1 disconnect");
    expect(d.split("\n").at(-1)).toBe("scan 2026-12-14T11:00:00.000Z -> 2026-12-14T12:00:00.000Z: 1 issue(s), 1 note(s); sources not read: vercel");
  });
});
