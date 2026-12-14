import { describe, expect, it } from "vitest";
import { dedupeReported, jobFindings } from "../db-findings";
import { nextState, parseState } from "../window";

const now = new Date("2026-12-14T12:00:00.000Z");
const window = { from: new Date("2026-12-14T11:00:00.000Z"), to: now };
const org = { orgPaused: false, orgMuted: false, orgNewClubDmCap: false };

describe("nextState (review item 3)", () => {
  it("advances only when every source read OK", () => {
    const ok = [{ name: "pi-log", ok: true, detail: "" }, { name: "db", ok: true, detail: "" }];
    expect(nextState({ lastRunTo: "x", reported: {} }, window, ok, {})).toEqual({ lastRunTo: now.toISOString(), reported: {} });
    const bad = [...ok, { name: "vercel", ok: false, detail: "cli missing" }];
    expect(nextState({ lastRunTo: "2026-12-14T11:00:00.000Z", reported: {} }, window, bad, { "k": "t" })).toEqual({
      lastRunTo: "2026-12-14T11:00:00.000Z",
      reported: { k: "t" },
    });
  });
  it("keeps the reported map through the state file", () => {
    expect(parseState('{"lastRunTo":"2026-12-14T11:00:00.000Z","reported":{"bot-job-stalled:B1":"2026-12-14T10:00:00.000Z"}}')).toEqual({
      lastRunTo: "2026-12-14T11:00:00.000Z",
      reported: { "bot-job-stalled:B1": "2026-12-14T10:00:00.000Z" },
    });
  });
});

describe("stalled jobs (review item 10)", () => {
  const bj = (over: object) => ({ id: "B1", orgName: "FNF", kind: "dm", phone: "4477", sendAfter: null, createdAt: "2026-12-14T11:40:00Z", ...org, ...over });
  it("leaves out paused and muted clubs", () => {
    expect(jobFindings([], [bj({ orgPaused: true }), bj({ id: "B2", orgMuted: true })], now, window)).toEqual([]);
  });
  it("gives a DM 30 minutes for pacing, a group post 10", () => {
    expect(jobFindings([], [bj({ createdAt: "2026-12-14T11:40:00Z" })], now, window)).toEqual([]);
    expect(jobFindings([], [bj({ createdAt: "2026-12-14T11:20:00Z" })], now, window).map((f) => f.code)).toEqual(["bot-job-stalled"]);
    expect(jobFindings([], [bj({ kind: "group", createdAt: "2026-12-14T11:45:00Z" })], now, window).map((f) => f.code)).toEqual(["bot-job-stalled"]);
  });
  it("a DM of a club under the new-club DM cap is a note, not an issue", () => {
    expect(jobFindings([], [bj({ createdAt: "2026-12-14T11:00:00Z", orgNewClubDmCap: true })], now, window).map((f) => [f.severity, f.code])).toEqual([
      ["note", "bot-job-held-new-club-cap?"],
    ]);
  });
  it("ignores queued PlatformJobs due more than 2 days ago", () => {
    const pj = { id: "P1", kind: "dm", purpose: "x", phone: "4477", status: "queued", sendAfter: null, createdAt: "2026-12-10T00:00:00Z", failedAt: null, failReason: null };
    expect(jobFindings([pj], [], now, window)).toEqual([]);
  });
});

describe("dedupeReported (review item 10)", () => {
  it("reports a stall once a day across runs, and keeps other findings", () => {
    const f = [
      { severity: "issue" as const, code: "bot-job-stalled", what: "x", evidence: ["B1"] },
      { severity: "issue" as const, code: "unanswered-dm", what: "y", evidence: ["M1"] },
      { severity: "note" as const, code: "rate-held", what: "9 DM(s) held by the rate limit" },
    ];
    const first = dedupeReported(f, {}, now);
    expect(first.findings).toHaveLength(3);
    expect(first.reported).toEqual({ "bot-job-stalled:B1": now.toISOString() });
    const second = dedupeReported(f, first.reported, new Date(now.getTime() + 3600e3));
    expect(second.findings.map((x) => x.code)).toEqual(["unanswered-dm", "rate-held"]);
    const dayLater = dedupeReported(f, first.reported, new Date(now.getTime() + 25 * 3600e3));
    expect(dayLater.findings).toHaveLength(3);
  });
});
