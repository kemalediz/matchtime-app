/**
 * Before a watchdog exit, whatever sits in the analysis buffers goes to the
 * server, so a buffered bare IN/OUT is analysed rather than lost with the
 * process (review of 94c8ec79).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboundMessage } from "./driver.js";
import { makeWwebjsDriver, type WwebjsClientLike } from "./drivers/wwebjs.js";

const postAnalyzeFull = vi.fn();
vi.mock("./api.js", () => ({
  postAnalyzeFull: (...args: unknown[]) => postAnalyzeFull(...args),
  postHeartbeat: vi.fn(async () => undefined),
}));

const { enqueueForAnalysis, startBatchFlushTimer, stopBatchFlushTimer, flushBuffersForShutdown, _test_reset } =
  await import("./smart-analysis.js");
const handlers = await import("./handlers.js");

const GID = "120363000000000042@g.us";
const client = () => ({
  info: { wid: { _serialized: "447525334985@c.us" } },
  getContactById: async () => ({ pushname: "Erdal", name: "Erdal", isMe: false }),
  getChatById: async () => {
    throw new Error("r");
  },
  sendMessage: vi.fn(async () => ({ id: { _serialized: "sent" } })),
});
const msg = (id: string, body: string) =>
  ({
    from: GID,
    author: "447700900001@c.us",
    body,
    timestamp: 1_758_000_000,
    mentionedIds: [],
    _data: { body, notifyName: "Erdal" },
    id: { _serialized: id },
    getContact: async () => ({ pushname: "Erdal", name: "Erdal", isMe: false }),
  }) as unknown as InboundMessage;

beforeEach(() => {
  postAnalyzeFull.mockReset();
  postAnalyzeFull.mockResolvedValue({ results: [], nextKickoffMs: null });
  _test_reset();
  handlers.setMonitoredGroups([GID]);
});
afterEach(() => {
  stopBatchFlushTimer();
  vi.useRealTimers();
});

describe("flushBuffersForShutdown", () => {
  it("sends a buffered message to the server at once, without waiting for the tick", async () => {
    const c = makeWwebjsDriver(client() as unknown as WwebjsClientLike);
    startBatchFlushTimer(c, () => [GID]);
    stopBatchFlushTimer(); // the shutdown stops the timer first
    await enqueueForAnalysis(c, msg("m1", "in"));
    expect(postAnalyzeFull).not.toHaveBeenCalled();
    const groups = await flushBuffersForShutdown(5_000);
    expect(groups).toBe(1);
    expect(postAnalyzeFull).toHaveBeenCalledTimes(1);
    expect(postAnalyzeFull.mock.calls[0][0]).toMatchObject({
      groupId: GID,
      messages: [expect.objectContaining({ waMessageId: "m1", body: "in" })],
    });
  });

  it("nothing buffered: no call", async () => {
    const c = makeWwebjsDriver(client() as unknown as WwebjsClientLike);
    startBatchFlushTimer(c, () => [GID]);
    stopBatchFlushTimer();
    expect(await flushBuffersForShutdown(5_000)).toBe(0);
    expect(postAnalyzeFull).not.toHaveBeenCalled();
  });

  it("gives up at the budget when the server never answers", async () => {
    postAnalyzeFull.mockImplementation(() => new Promise(() => {}));
    const c = makeWwebjsDriver(client() as unknown as WwebjsClientLike);
    startBatchFlushTimer(c, () => [GID]);
    stopBatchFlushTimer();
    await enqueueForAnalysis(c, msg("m1", "in"));
    const started = Date.now();
    await flushBuffersForShutdown(50);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
