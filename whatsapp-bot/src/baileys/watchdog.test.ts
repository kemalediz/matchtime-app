import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInboundWatchdog, type InboundWatchdogDeps } from "./watchdog.js";
import type { WatchdogExitRecord } from "./watchdog-rules.js";

const MIN = 60_000;

function setup(over: Partial<InboundWatchdogDeps> = {}) {
  const exits: number[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const saved: WatchdogExitRecord[] = [];
  let stored: WatchdogExitRecord | null = null;
  let probeImpl: () => Promise<string | void> = async () => "ok";
  let pending: number[] = [];
  const probe = vi.fn(() => probeImpl());
  const wd = createInboundWatchdog({
    probe,
    now: () => Date.now(),
    exit: (c) => void exits.push(c),
    log: (l) => void logs.push(l),
    error: (l) => void errors.push(l),
    pendingSendStarts: () => pending,
    exitStore: {
      load: () => stored,
      save: (rec) => {
        stored = rec;
        saved.push(rec);
      },
    },
    ...over,
  });
  return {
    wd,
    probe,
    exits,
    logs,
    errors,
    saved,
    stored: () => stored,
    setProbe: (fn: () => Promise<string | void>) => void (probeImpl = fn),
    setPending: (p: number[]) => void (pending = p),
    setStored: (v: WatchdogExitRecord | null) => void (stored = v),
  };
}

const failing = async () => {
  throw new Error("boom");
};
const hanging = () => new Promise<string>(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T17:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the inbound watchdog", () => {
  it("probes every 5 minutes while open, and never exits while the probe passes", async () => {
    const t = setup();
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN - 1);
    expect(t.probe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(t.probe).toHaveBeenCalledTimes(13);
    expect(t.exits).toEqual([]);
  });

  it("two failed probes in a row: logs CRITICAL, records exit 1 of a run, exits 1", async () => {
    const t = setup();
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.errors.some((e) => e.startsWith("CRITICAL: [watchdog]") && /2 times in a row/.test(e))).toBe(true);
    expect(t.saved).toEqual([{ atMs: Date.now(), count: 1 }]);
  });

  it("counts consecutive exits in the state file", async () => {
    const t = setup();
    t.setStored({ atMs: Date.now() - 3 * 60 * MIN, count: 2 });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.stored()).toEqual({ atMs: Date.now(), count: 3 });
  });

  it("a passing probe resets the exit count to 0, written once", async () => {
    const t = setup();
    t.setStored({ atMs: Date.now() - 20 * MIN, count: 3 });
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.stored()).toEqual({ atMs: Date.now() - 25 * MIN, count: 0 });
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.saved).toHaveLength(1);
  });

  it("after four exits in a row it only logs, until a probe passes", async () => {
    const t = setup();
    t.setStored({ atMs: Date.now() - 24 * 60 * MIN, count: 4 });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(t.exits).toEqual([]);
    expect(t.errors.join("\n")).toMatch(/CRITICAL: \[watchdog\].*only logging/);
    // One pass resets the run; the next two failures exit again.
    t.setProbe(async () => "ok");
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.setProbe(failing);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.stored()?.count).toBe(1);
  });

  it("holds inside the escalating window (10 minutes after one exit)", async () => {
    const t = setup();
    // The previous watchdog exit is 5 minutes before the second failed probe.
    t.setStored({ atMs: Date.now() + 5 * MIN, count: 1 });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
  });

  it("a probe that never answers fails at 30 seconds", async () => {
    const t = setup();
    t.setProbe(hanging);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN + 30_000);
    expect(t.wd.snapshot().consecutiveFailures).toBe(1);
    expect(t.errors.join("\n")).toMatch(/timed out after 30000ms/);
    await vi.advanceTimersByTimeAsync(5 * MIN + 30_000);
    expect(t.exits).toEqual([1]);
  });

  it("one failure and a long silence only log; it takes two failures to exit", async () => {
    const t = setup();
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(20 * MIN); // four passing probes, no inbound
    expect(t.logs.filter((l) => /\[watchdog\] no inbound message for 1200s/.test(l))).toHaveLength(1);
    t.setProbe(failing);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([]);
    // Logged once per quiet spell, not at every probe.
    expect(t.logs.filter((l) => /no inbound message/.test(l))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
  });

  it("an inbound message ends the quiet spell, so the next one is logged again", async () => {
    const t = setup();
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    t.wd.noteInbound();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(t.logs.filter((l) => /no inbound message/.test(l))).toHaveLength(2);
  });

  it("waits for a send in flight, then exits", async () => {
    const t = setup();
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.setPending([Date.now() + 5 * MIN - 2_000]); // starts 2s before the second probe
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([]);
    expect(t.logs.join("\n")).toMatch(/\[watchdog\].*send in flight/);
    t.setPending([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(t.exits).toEqual([1]);
  });

  it("stops probing on close and starts over on the next open", async () => {
    const t = setup();
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.wd.closed();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(t.probe).toHaveBeenCalledTimes(1);
    t.wd.opened();
    expect(t.wd.snapshot().consecutiveFailures).toBe(0);
    expect(t.exits).toEqual([]);
  });

  it("a probe that finishes after a close is ignored", async () => {
    const t = setup();
    let release: () => void = () => {};
    t.setProbe(
      () =>
        new Promise<string>((_r, reject) => {
          release = () => reject(new Error("late"));
        }),
    );
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.wd.closed();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.wd.snapshot().consecutiveFailures).toBe(0);
  });

  it("summarises its state in one line for the flush timer", async () => {
    const t = setup();
    expect(t.wd.summary()).toMatch(/^\[watchdog\] connection=closed lastInbound=never probe=none/);
    t.wd.opened();
    t.wd.noteInbound();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.wd.summary()).toMatch(/connection=open lastInbound=300s ago probe=ok \(ok\) 0s ago/);
    t.setProbe(failing);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.wd.summary()).toMatch(/probe=FAILED \(boom\) 0s ago, 1 in a row/);
  });

  it("an exit store that throws never stops the exit", async () => {
    const t = setup({
      exitStore: {
        load: () => {
          throw new Error("unreadable");
        },
        save: () => {
          throw new Error("read-only disk");
        },
      },
    });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([1]);
  });
});

describe("the graceful shutdown before an exit", () => {
  it("runs the shutdown hook first, then exits 1", async () => {
    const order: string[] = [];
    const t = setup({
      shutdown: async () => {
        order.push("shutdown");
      },
      exit: (c) => void order.push(`exit ${c}`),
    });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(order).toEqual(["shutdown", "exit 1"]);
  });

  it("the exit is recorded BEFORE the shutdown, so a hang or crash in it still counts", async () => {
    let seenAtShutdown: WatchdogExitRecord | null = null;
    const t = setup();
    const t2 = setup({
      exitStore: { load: () => null, save: (r) => void (seenAtShutdown = r) },
      shutdown: async () => {
        expect(seenAtShutdown).not.toBeNull();
      },
    });
    void t;
    t2.setProbe(failing);
    t2.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t2.exits).toEqual([1]);
  });

  it("a shutdown that hangs is cut off at 20 seconds, and the exit still happens", async () => {
    const t = setup({ shutdown: () => new Promise<void>(() => {}) });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    await vi.advanceTimersByTimeAsync(20_000 - 1);
    expect(t.exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.exits).toEqual([1]);
    expect(t.errors.join("\n")).toMatch(/shutdown did not finish within 20s/);
  });

  it("a shutdown that throws still exits 1", async () => {
    const t = setup({
      shutdown: async () => {
        throw new Error("close failed");
      },
    });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.errors.join("\n")).toMatch(/close failed/);
  });

  it("a hold never runs the shutdown", async () => {
    const shutdown = vi.fn(async () => {});
    const t = setup({ shutdown });
    t.setStored({ atMs: Date.now(), count: 4 });
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(shutdown).not.toHaveBeenCalled();
  });
});
