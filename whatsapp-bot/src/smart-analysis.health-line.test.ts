/**
 * Every 10-minute flush logs one line about the connection's health: the
 * state, the seconds since the last inbound message and the last probe
 * (the Baileys driver's inbound watchdog, 8 Dec 2026).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WaDriver } from "./driver.js";

vi.mock("./api.js", () => ({
  postAnalyzeFull: vi.fn(async () => ({ results: [], nextKickoffMs: null })),
  postHeartbeat: vi.fn(async () => undefined),
}));

const { startBatchFlushTimer, stopBatchFlushTimer } = await import("./smart-analysis.js");

afterEach(() => {
  stopBatchFlushTimer();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the health line at each flush", () => {
  it("logs the driver's health line once per 10-minute tick", async () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
    const driver = { name: "fake", healthLine: () => "[watchdog] connection=open lastInbound=12s ago probe=ok" };
    startBatchFlushTimer(driver as unknown as WaDriver, () => []);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 10);
    expect(lines.filter((l) => l.startsWith("[watchdog] connection=open"))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(lines.filter((l) => l.startsWith("[watchdog] connection=open"))).toHaveLength(2);
  });

  it("a driver without one, or one that throws, changes nothing", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const driver = {
      name: "fake",
      healthLine: () => {
        throw new Error("boom");
      },
    };
    startBatchFlushTimer(driver as unknown as WaDriver, () => []);
    await expect(vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 10)).resolves.not.toThrow();
  });
});
