/**
 * `pendingAnalysisCount` and `flushGroupAndWait` (Sutton FC, 2026-11-29):
 * what the scheduler tells the due-posts poll, and how it waits for the
 * analysis before a held group post. A message the running 10-minute flush
 * has taken out of the buffer is still unanalysed until that flush returns.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { InboundMessage } from "./driver.js";
import { makeWwebjsDriver, type WwebjsClientLike } from "./drivers/wwebjs.js";

const postAnalyzeFull = vi.fn();
vi.mock("./api.js", () => ({
  postAnalyzeFull: (...args: unknown[]) => postAnalyzeFull(...args),
}));

const {
  enqueueForAnalysis,
  pendingAnalysisCount,
  pendingAnalysisIds,
  flushGroupAndWait,
  IN_FLIGHT_STALE_MS,
  _test_flushNow,
  _test_reset,
} = await import("./smart-analysis.js");

const GROUP = "447525334985-1607872139@g.us";
const BOT_WID = "447700900999@c.us";
const driver = makeWwebjsDriver({
  info: { wid: { _serialized: BOT_WID } },
  getContactById: async (jid: string) => (jid === BOT_WID ? { pushname: "Match Time", isMe: true } : { pushname: "", isMe: false }),
  getChatById: async () => ({ sendMessage: vi.fn(async () => ({})) }),
  sendMessage: vi.fn(async () => ({ id: { _serialized: "sent" } })),
} as unknown as WwebjsClientLike);

let seq = 0;
function message(body: string): InboundMessage {
  seq += 1;
  return {
    from: GROUP,
    author: "447700900013@c.us",
    body,
    timestamp: 1_764_435_240 + seq,
    id: { _serialized: `false_g_${seq}` },
    mentionedIds: [],
    _data: { body, notifyName: "Reci" },
    getContact: async () => ({ pushname: "Reci", isMe: false }),
  } as unknown as InboundMessage;
}

beforeEach(() => {
  postAnalyzeFull.mockReset();
  _test_reset();
});

describe("pendingAnalysisCount", () => {
  it("is 0 for a group with nothing buffered", () => {
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });

  it("counts buffered messages", async () => {
    await enqueueForAnalysis(driver, message("In"));
    await enqueueForAnalysis(driver, message("lol"));
    expect(pendingAnalysisCount(GROUP)).toBe(2);
  });

  it("counts the messages a running flush carries until it returns", async () => {
    let release!: () => void;
    postAnalyzeFull.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ results: [], nextKickoffMs: null }))),
    );
    await enqueueForAnalysis(driver, message("In"));
    const tick = _test_flushNow(GROUP); // the 10-minute timer flush, still running
    await vi.waitFor(() => expect(postAnalyzeFull).toHaveBeenCalledTimes(1));
    expect(pendingAnalysisCount(GROUP), "taken from the buffer, not yet analysed").toBe(1);
    release();
    await tick;
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });

  it("does not count a message whose analysis already failed (it can never hold posts for good)", async () => {
    postAnalyzeFull.mockRejectedValueOnce(new Error("analyze 504"));
    await enqueueForAnalysis(driver, message("In"));
    await _test_flushNow(GROUP);
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });
});

describe("flushGroupAndWait", () => {
  it("flushes the buffer and resolves once the analysis has returned", async () => {
    postAnalyzeFull.mockResolvedValue({ results: [], nextKickoffMs: null });
    await enqueueForAnalysis(driver, message("In"));
    await flushGroupAndWait(driver, GROUP);
    expect(postAnalyzeFull).toHaveBeenCalledTimes(1);
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });

  it("waits for the running flush, then flushes what arrived meanwhile", async () => {
    let release!: () => void;
    postAnalyzeFull.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ results: [], nextKickoffMs: null }))),
    );
    postAnalyzeFull.mockResolvedValue({ results: [], nextKickoffMs: null });
    await enqueueForAnalysis(driver, message("In"));
    void _test_flushNow(GROUP);
    await vi.waitFor(() => expect(postAnalyzeFull).toHaveBeenCalledTimes(1));
    await enqueueForAnalysis(driver, message("Out"));

    let done = false;
    const waiting = flushGroupAndWait(driver, GROUP).then(() => (done = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(done, "still waiting on the running flush").toBe(false);
    release();
    await waiting;
    expect(postAnalyzeFull).toHaveBeenCalledTimes(2);
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });

  it("nothing buffered: returns at once without calling the analyzer", async () => {
    await flushGroupAndWait(driver, GROUP);
    expect(postAnalyzeFull).not.toHaveBeenCalled();
  });
});

describe("review of #643: bounds on the wait (M1, M3, L6)", () => {
  afterEach(() => vi.useRealTimers());

  /** The analyzer hangs: the flush never returns. */
  const hang = () => postAnalyzeFull.mockImplementation(() => new Promise(() => undefined));

  it("M1: ids, so the scheduler can count only what was waiting at its first poll", async () => {
    await enqueueForAnalysis(driver, message("In"));
    const ids = pendingAnalysisIds(GROUP);
    expect(ids).toHaveLength(1);
    await enqueueForAnalysis(driver, message("later"));
    expect(pendingAnalysisCount(GROUP)).toBe(2);
    expect(pendingAnalysisCount(GROUP, new Set(ids)), "a later arrival is not in the snapshot").toBe(1);
  });

  it("M3: a flush running longer than IN_FLIGHT_STALE_MS no longer counts", async () => {
    vi.useFakeTimers();
    hang();
    await enqueueForAnalysis(driver, message("In"));
    void _test_flushNow(GROUP);
    expect(pendingAnalysisCount(GROUP)).toBe(1);
    await vi.advanceTimersByTimeAsync(IN_FLIGHT_STALE_MS);
    expect(pendingAnalysisCount(GROUP)).toBe(0);
  });

  it("M3: a hung flush is waited for at most the budget", async () => {
    vi.useFakeTimers();
    hang();
    await enqueueForAnalysis(driver, message("In"));
    let done = false;
    void flushGroupAndWait(driver, GROUP, { budgetMs: 5_000 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it("M3: a flush already running is not waited for past the point it stops counting", async () => {
    vi.useFakeTimers();
    hang();
    await enqueueForAnalysis(driver, message("In"));
    void _test_flushNow(GROUP);
    await vi.advanceTimersByTimeAsync(IN_FLIGHT_STALE_MS - 1_000);
    let done = false;
    void flushGroupAndWait(driver, GROUP, { budgetMs: 45_000 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toBe(true);
  });

  it("L6: a stop ends the wait at once", async () => {
    hang();
    await enqueueForAnalysis(driver, message("In"));
    const stop = new AbortController();
    const waiting = flushGroupAndWait(driver, GROUP, { budgetMs: 90_000, signal: stop.signal });
    stop.abort();
    await expect(waiting).resolves.toBeUndefined();
  });
});
