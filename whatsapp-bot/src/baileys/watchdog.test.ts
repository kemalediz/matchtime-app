import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInboundWatchdog, type InboundWatchdogDeps } from "./watchdog.js";

const MIN = 60_000;

function setup(over: Partial<InboundWatchdogDeps> = {}) {
  const exits: number[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const saved: number[] = [];
  let stored: number | null = null;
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
      save: (at) => {
        stored = at;
        saved.push(at);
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
    setProbe: (fn: () => Promise<string | void>) => void (probeImpl = fn),
    setPending: (p: number[]) => void (pending = p),
    setStored: (v: number | null) => void (stored = v),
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

  it("two failed probes in a row: logs CRITICAL, saves the exit time, exits 1", async () => {
    const t = setup();
    t.setProbe(failing);
    t.wd.opened();
    t.wd.noteInbound(); // traffic is recent, so only the two-in-a-row rule can fire
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([]);
    t.wd.noteInbound();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.errors.some((e) => e.startsWith("CRITICAL: [watchdog]") && /2 times in a row/.test(e))).toBe(true);
    expect(t.saved).toEqual([Date.now()]);
  });

  it("a probe that never answers fails at 30 seconds", async () => {
    const t = setup();
    t.setProbe(hanging);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(5 * MIN + 30_000);
    expect(t.wd.snapshot().consecutiveFailures).toBe(1);
    expect(t.errors.join("\n")).toMatch(/timed out after 30000ms/);
    // The next probe is 5 minutes after the last one finished.
    await vi.advanceTimersByTimeAsync(5 * MIN + 30_000);
    expect(t.exits).toEqual([1]);
  });

  it("a passing probe resets the streak", async () => {
    const t = setup();
    t.wd.opened();
    t.setProbe(failing);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.wd.noteInbound();
    t.setProbe(async () => "ok");
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.setProbe(failing);
    t.wd.noteInbound();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([]);
    expect(t.wd.snapshot().consecutiveFailures).toBe(1);
  });

  it("20 quiet minutes plus ONE failed probe exits", async () => {
    const t = setup();
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(15 * MIN); // three passing probes, no inbound
    t.setProbe(failing);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
    expect(t.errors.join("\n")).toMatch(/CRITICAL: \[watchdog\] no inbound message for 1200s/);
  });

  it("only logs when it already restarted the bot under 10 minutes ago", async () => {
    const t = setup();
    // The previous watchdog exit is 5 minutes before the second failed probe.
    t.setStored(Date.now() + 5 * MIN);
    t.setProbe(failing);
    t.wd.opened();
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(t.exits).toEqual([]);
    expect(t.errors.join("\n")).toMatch(/CRITICAL: \[watchdog\].*only logging/);
    // Later probes still fail, and by then the guard has run out.
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(t.exits).toEqual([1]);
  });

  it("waits for a send in flight, then exits", async () => {
    const t = setup();
    t.setProbe(failing);
    t.wd.opened();
    t.wd.noteInbound();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    t.wd.noteInbound();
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
