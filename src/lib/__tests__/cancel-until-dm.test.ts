/**
 * NO GAMES UNTIL A DECLARED DATE, BY DM (2026-12-05; Kemal: "make this
 * functionality immediately available for all groups"). An organiser of one
 * club, weekly or monthly, DMs "cancel all games until 11 January" or "we're
 * back from 4 January": the shared admin extractor reads it, and the range
 * goes through `cancel-until.ts`. A season break stays a monthly club's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  botJob: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("../db", () => ({ db: dbMock }));
const words = vi.hoisted(() => ({ applySeasonBreakWords: vi.fn() }));
vi.mock("../season-break-words", () => words);
const range = vi.hoisted(() => ({ applyCancelUntilWords: vi.fn() }));
vi.mock("../cancel-until", () => range);
vi.mock("../ai-budget", () => ({ withOrgAiBudget: async (_o: string, f: () => unknown) => f() }));

import { handleSeasonBreakDm } from "../season-break-dm";
import type { PipelineModel } from "../pipeline/llm";

const NOW = new Date("2026-12-05T21:18:00Z");
const model = (actions: unknown[]): PipelineModel => ({
  name: "stub",
  async complete() {
    return { text: JSON.stringify({ toMatchTime: true, actions }), stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, ms: 0 };
  },
});
const UNTIL = [{ action: "cancel_match", everyGame: true, untilDate: "2027-01-11", matchDay: "", words: "cancel all games until 11 January" }];
const dm = (actions: unknown[]) =>
  handleSeasonBreakDm({ userId: "u-org", text: "cancel all games until 11 January", authorName: "Kemal", replyPhone: "447700900123", now: NOW, deps: { model: model(actions) } });

beforeEach(() => {
  vi.clearAllMocks();
  range.applyCancelUntilWords.mockResolvedValue({ outcome: "cancel-until-done", replyText: "✅ Done: no games until Mon 11 Jan.", posted: true, changed: true });
  words.applySeasonBreakWords.mockResolvedValue({ outcome: "season-break-set", replyText: "✅ No football in December." });
});

describe("a range by DM", () => {
  it("a WEEKLY club's organiser: done, and the reply DMed back", async () => {
    dbMock.membership.findMany.mockResolvedValue([{ org: { id: "sutton", squadMode: "weekly", language: "en" } }]);
    expect(await dm(UNTIL)).toEqual({ handled: "cancel-until-done" });
    expect(range.applyCancelUntilWords).toHaveBeenCalledWith({ orgId: "sutton", mode: "cancel", untilDate: "2027-01-11", backFrom: null, dayPhrase: null, lang: "en", now: NOW });
    expect(dbMock.botJob.create).toHaveBeenCalledWith({ data: { orgId: "sutton", kind: "dm", phone: "447700900123", text: "✅ Done: no games until Mon 11 Jan." } });
  });

  it("a monthly Turkish club's organiser: the break over, in the club's language", async () => {
    dbMock.membership.findMany.mockResolvedValue([{ org: { id: "erdal", squadMode: "monthly", language: "tr" } }]);
    await dm([{ action: "restore_match", everyGame: true, backFrom: "2027-01-04", words: "4 Ocak'tan itibaren dönüyoruz" }]);
    expect(range.applyCancelUntilWords).toHaveBeenCalledWith(expect.objectContaining({ orgId: "erdal", mode: "restore", backFrom: "2027-01-04", lang: "tr" }));
  });

  it("a season break is still a monthly club's: a weekly organiser's 'no football in December' is left to the other DM handlers", async () => {
    dbMock.membership.findMany.mockResolvedValue([{ org: { id: "sutton", squadMode: "weekly", language: "en" } }]);
    expect(await dm([{ action: "season_break", breakMonths: ["2026-12"], words: "no football in December" }])).toBeNull();
    expect(words.applySeasonBreakWords).not.toHaveBeenCalled();
  });

  it("one game ('cancel Friday') is not done by DM: left to the other handlers", async () => {
    dbMock.membership.findMany.mockResolvedValue([{ org: { id: "sutton", squadMode: "weekly", language: "en" } }]);
    expect(await dm([{ action: "cancel_match", matchDay: "Friday", words: "cancel Friday" }])).toBeNull();
    expect(range.applyCancelUntilWords).not.toHaveBeenCalled();
  });

  // Review of the range (2026-12-05, item 5): never silence. "We're back in
  // January" is a range now, so an organiser of two clubs is asked which.
  it("an organiser of two clubs: a range is answered with which club, nothing changed (one monthly club keeps its season break)", async () => {
    dbMock.membership.findMany.mockResolvedValue([
      { org: { id: "sutton", name: "Sutton FC", squadMode: "weekly", language: "en" } },
      { org: { id: "vets", name: "Monday Vets", squadMode: "monthly", language: "en" } },
    ]);
    expect(await dm([{ action: "restore_match", everyGame: true, backFrom: "2027-01-01", words: "we're back in January" }])).toEqual({ handled: "cancel-until-which-club" });
    expect(range.applyCancelUntilWords).not.toHaveBeenCalled();
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toBe(
      "Which club is that for: Sutton FC or Monday Vets? Tag me in that club's admin group, or its players' group, and say it there.",
    );
    expect(await dm([{ action: "season_break", breakMonths: ["2026-12"], words: "no football in December" }])).toEqual({ handled: "season-break-set" });
    expect(words.applySeasonBreakWords).toHaveBeenCalledWith(expect.objectContaining({ orgId: "vets" }));
  });

  it("an organiser of two weekly clubs: the range is still answered, not dropped", async () => {
    dbMock.membership.findMany.mockResolvedValue([
      { org: { id: "sutton", name: "Sutton FC", squadMode: "weekly", language: "en" } },
      { org: { id: "fnf", name: "FNF", squadMode: "weekly", language: "en" } },
    ]);
    expect(await dm(UNTIL)).toEqual({ handled: "cancel-until-which-club" });
    expect(await dm([{ action: "cancel_match", matchDay: "Friday", words: "cancel Friday" }])).toBeNull();
  });
});
