import { afterEach, describe, expect, it } from "vitest";
import { makeGracefulShutdown, runWatchdogShutdown, setWatchdogShutdown } from "./graceful-shutdown.js";

function steps(over: Partial<Parameters<typeof makeGracefulShutdown>[0]> = {}) {
  const order: string[] = [];
  const errors: string[] = [];
  const s = {
    stopScheduler: () => void order.push("stopScheduler"),
    stopTimers: () => void order.push("stopTimers"),
    flushBuffers: async (budgetMs: number) => void order.push(`flushBuffers ${budgetMs}`),
    closeDriver: async () => void order.push("closeDriver"),
    log: () => {},
    error: (l: string) => void errors.push(l),
    ...over,
  };
  return { s, order, errors };
}

afterEach(() => setWatchdogShutdown(null));

describe("the graceful shutdown a watchdog exit runs", () => {
  it("stops the scheduler first (claimed DMs release), then the timers, flushes the buffers, then closes the driver", async () => {
    const { s, order } = steps();
    await makeGracefulShutdown(s, { flushBudgetMs: 12_000 })();
    expect(order).toEqual(["stopScheduler", "stopTimers", "flushBuffers 12000", "closeDriver"]);
  });

  it("a step that throws does not stop the ones after it", async () => {
    const { s, order, errors } = steps({
      stopScheduler: () => {
        throw new Error("x");
      },
      flushBuffers: async () => {
        throw new Error("api down");
      },
    });
    await makeGracefulShutdown(s)();
    expect(order).toEqual(["stopTimers", "closeDriver"]);
    expect(errors.join("\n")).toMatch(/stopScheduler.*x/);
    expect(errors.join("\n")).toMatch(/flushBuffers.*api down/);
  });
});

describe("the hook index.ts hands the watchdog", () => {
  it("runs the registered shutdown", async () => {
    let ran = 0;
    setWatchdogShutdown(async () => void ran++);
    await runWatchdogShutdown();
    expect(ran).toBe(1);
  });

  it("with nothing registered, resolves at once", async () => {
    await expect(runWatchdogShutdown()).resolves.toBeUndefined();
  });
});

describe("index.ts registers it (source text: importing index.ts builds a client)", () => {
  it("hands the watchdog the scheduler stop, the buffer flush and driver.close", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const at = src.indexOf("setWatchdogShutdown(");
    expect(at).toBeGreaterThan(0);
    const block = src.slice(at, at + 600);
    expect(block).toMatch(/makeGracefulShutdown\(/);
    expect(block).toMatch(/stopScheduler/);
    expect(block).toMatch(/flushBuffersForShutdown\(budgetMs\)/);
    expect(block).toMatch(/driver\.close\(\)/);
  });
});
