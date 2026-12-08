import { describe, expect, it } from "vitest";
import {
  WATCHDOG_EXIT_HOLDS_MS,
  WATCHDOG_MAX_DEFER_MS,
  WATCHDOG_SEND_GRACE_MS,
  WATCHDOG_SILENCE_MS,
  decideWatchdog,
  type WatchdogInput,
} from "./watchdog-rules.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = 1_000_000_000_000;

function input(over: Partial<WatchdogInput> = {}): WatchdogInput {
  return {
    now: NOW,
    openedAt: NOW - 60 * MIN,
    lastInboundAt: NOW - 1 * MIN,
    consecutiveFailures: 0,
    pendingSendStarts: [],
    lastExit: null,
    deferringSince: null,
    ...over,
  };
}

describe("decideWatchdog: when the bot should exit", () => {
  it("does nothing while the probe passes, however quiet the groups are", () => {
    expect(decideWatchdog(input({ lastInboundAt: null })).action).toBe("none");
    expect(decideWatchdog(input({ lastInboundAt: NOW - 600 * MIN })).action).toBe("none");
  });

  it("does nothing when the connection is not open", () => {
    expect(decideWatchdog(input({ openedAt: null, consecutiveFailures: 5 })).action).toBe("none");
  });

  it("one failed probe is never enough, even after hours of silence", () => {
    // A quiet night plus one long messageMutex hold (history sync, app-state
    // resync) must not restart a healthy bot (review of 94c8ec79).
    expect(decideWatchdog(input({ consecutiveFailures: 1 })).action).toBe("none");
    expect(decideWatchdog(input({ consecutiveFailures: 1, lastInboundAt: NOW - 8 * HOUR })).action).toBe("none");
    expect(decideWatchdog(input({ consecutiveFailures: 1, lastInboundAt: null })).action).toBe("none");
  });

  it("exits after two failed probes in a row", () => {
    const d = decideWatchdog(input({ consecutiveFailures: 2 }));
    expect(d.action).toBe("exit");
    expect(d.reason).toMatch(/2 times in a row/);
  });
});

describe("decideWatchdog: silence is only ever noted", () => {
  it("notes 20 minutes with nothing inbound on an open connection, and still does nothing", () => {
    const d = decideWatchdog(input({ lastInboundAt: NOW - WATCHDOG_SILENCE_MS }));
    expect(d.action).toBe("none");
    expect(d.silentForMs).toBe(WATCHDOG_SILENCE_MS);
  });

  it("counts silence from the open when nothing arrived on this connection", () => {
    expect(decideWatchdog(input({ lastInboundAt: NOW - 90 * MIN, openedAt: NOW - 10 * MIN })).silentForMs).toBeUndefined();
    expect(decideWatchdog(input({ lastInboundAt: null, openedAt: NOW - 25 * MIN })).silentForMs).toBe(25 * MIN);
  });
});

describe("decideWatchdog: escalating backoff, never a loop", () => {
  it("holds for 10 minutes, then 30 minutes, then 2 hours after consecutive watchdog exits", () => {
    expect(WATCHDOG_EXIT_HOLDS_MS).toEqual([10 * MIN, 30 * MIN, 2 * HOUR]);
    const cases: Array<[count: number, hold: number]> = [
      [1, 10 * MIN],
      [2, 30 * MIN],
      [3, 2 * HOUR],
    ];
    for (const [count, hold] of cases) {
      const d1 = decideWatchdog(input({ consecutiveFailures: 2, lastExit: { atMs: NOW - hold + 1, count } }));
      expect(d1.action, `count ${count} inside the hold`).toBe("hold");
      const d2 = decideWatchdog(input({ consecutiveFailures: 2, lastExit: { atMs: NOW - hold, count } }));
      expect(d2.action, `count ${count} after the hold`).toBe("exit");
    }
  });

  it("after the fourth consecutive exit it only logs, however long ago that was", () => {
    const d = decideWatchdog(input({ consecutiveFailures: 2, lastExit: { atMs: NOW - 48 * HOUR, count: 4 } }));
    expect(d.action).toBe("hold");
    expect(d.reason).toMatch(/2 times in a row/);
  });

  it("no recorded exit, or a count of 0 (reset by a passing probe): exits", () => {
    expect(decideWatchdog(input({ consecutiveFailures: 2, lastExit: null })).action).toBe("exit");
    expect(decideWatchdog(input({ consecutiveFailures: 2, lastExit: { atMs: NOW - MIN, count: 0 } })).action).toBe("exit");
  });

  it("ignores a recorded exit time in the future (a clock jump) for the timed holds", () => {
    expect(decideWatchdog(input({ consecutiveFailures: 2, lastExit: { atMs: NOW + HOUR, count: 1 } })).action).toBe("exit");
  });
});

describe("decideWatchdog: never mid-send", () => {
  it("defers while a send that started under a minute ago is still in flight", () => {
    expect(decideWatchdog(input({ consecutiveFailures: 2, pendingSendStarts: [NOW - 5_000] })).action).toBe("defer");
  });

  it("a send pending for a minute or more is stuck, not mid-way, and does not hold the exit", () => {
    expect(
      decideWatchdog(input({ consecutiveFailures: 2, pendingSendStarts: [NOW - WATCHDOG_SEND_GRACE_MS] })).action,
    ).toBe("exit");
  });

  it("stops deferring after two minutes, even if fresh sends keep starting", () => {
    expect(
      decideWatchdog(
        input({ consecutiveFailures: 2, pendingSendStarts: [NOW - 1_000], deferringSince: NOW - WATCHDOG_MAX_DEFER_MS }),
      ).action,
    ).toBe("exit");
  });

  it("a hold wins over a send in flight (it never exits, so a send is safe)", () => {
    expect(
      decideWatchdog(
        input({ consecutiveFailures: 2, pendingSendStarts: [NOW - 1_000], lastExit: { atMs: NOW - MIN, count: 1 } }),
      ).action,
    ).toBe("hold");
  });
});
