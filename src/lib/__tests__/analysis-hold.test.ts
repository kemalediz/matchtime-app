/**
 * NO GROUP POST WHILE THE GROUP'S MESSAGES ARE STILL UNREAD (Sutton FC,
 * Sun 29 Nov 2026).
 *
 * Recai wrote "In" at 16:54 London. The Pi buffers group messages and sends
 * them to the analyzer on a 10-minute tick (whatsapp-bot/src/smart-analysis.ts);
 * that process started at 07:52, so the ticks fell at :x2 and his "In" sat in
 * the buffer until 17:02. The 17:00 post was composed by
 * /api/whatsapp/due-posts on the 17:00:55 poll from the attendance rows as
 * they were, so it listed 12 and asked for 2 more. It should have listed 13
 * and asked for 1.
 *
 * The fix: the Pi tells the poll how many of the group's messages it holds
 * unanalysed (`x-mt-analysis-pending`). While that is above zero the route
 * hands out no GROUP post and says `analysisFirst`; the Pi flushes the group,
 * waits for the analysis to land, and polls again, so the post is composed
 * from rows that include those messages. DMs are not held.
 */
import { describe, it, expect } from "vitest";
import {
  ANALYSIS_PENDING_HEADER,
  holdGroupPostsForAnalysis,
  parseAnalysisPending,
} from "@/lib/analysis-hold";

const evening = {
  kind: "group-message" as const,
  key: "cmtbrqkw10004009kjw3lrvst:evening-update:2026-11-29",
  matchId: "cmtbrqkw10004009kjw3lrvst",
  text: "🗓 *Tuesday 7-a-side* needs *2 more*. Say *IN* if you can play ⚽",
};
const dm = { kind: "dm" as const, key: "botjob-1", phone: "447700900001", text: "hi", targetUser: "u1" };
const poll = { kind: "group-poll" as const, key: "m:payment-poll", question: "q", options: ["a", "b"] };
const bench = { kind: "bench-prompt" as const, key: "m:bench:u2", phone: "447700900002", userId: "u2", text: "t" };
const admin = { kind: "admin-group-message" as const, key: "m:organisers:evening", groupId: "hq@g.us", text: "t" };
const react = { kind: "update-reaction" as const, key: "retro-react-1", waMessageId: "w", emoji: "✅" };

describe("parseAnalysisPending", () => {
  it("is the header the Pi sends", () => {
    expect(ANALYSIS_PENDING_HEADER).toBe("x-mt-analysis-pending");
  });
  it("is null for a Pi that does not send it (an older build)", () => {
    expect(parseAnalysisPending(null)).toBeNull();
    expect(parseAnalysisPending(undefined)).toBeNull();
    expect(parseAnalysisPending("")).toBeNull();
  });
  it("reads a count", () => {
    expect(parseAnalysisPending("0")).toBe(0);
    expect(parseAnalysisPending("2")).toBe(2);
  });
  it("is null for anything that is not a whole count", () => {
    expect(parseAnalysisPending("-1")).toBeNull();
    expect(parseAnalysisPending("abc")).toBeNull();
    expect(parseAnalysisPending("1.5")).toBeNull();
  });
});

describe("holdGroupPostsForAnalysis", () => {
  it("THE INCIDENT: Recai's In still in the Pi's buffer at 17:00, the 17:00 post is held", () => {
    const r = holdGroupPostsForAnalysis([evening], 1);
    expect(r.send).toEqual([]);
    expect(r.held).toEqual([evening.key]);
    expect(r.analysisFirst).toBe(true);
  });

  it("holds every group post (players' group and admin group), never a DM or a reaction", () => {
    const r = holdGroupPostsForAnalysis([dm, evening, poll, bench, admin, react], 3);
    expect(r.send).toEqual([dm, react]);
    expect(r.held).toEqual([evening.key, poll.key, bench.key, admin.key]);
    expect(r.analysisFirst).toBe(true);
  });

  it("nothing waiting for analysis: everything goes, as before", () => {
    const all = [dm, evening, poll];
    expect(holdGroupPostsForAnalysis(all, 0)).toEqual({ send: all, held: [], analysisFirst: false });
  });

  it("an older Pi (no header): everything goes, as before", () => {
    const all = [dm, evening];
    expect(holdGroupPostsForAnalysis(all, null)).toEqual({ send: all, held: [], analysisFirst: false });
  });

  it("messages waiting but no group post due: nothing held, no flush asked for (the 10-minute batch is kept)", () => {
    expect(holdGroupPostsForAnalysis([dm], 4)).toEqual({ send: [dm], held: [], analysisFirst: false });
  });
});
