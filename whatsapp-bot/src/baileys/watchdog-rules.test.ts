import { describe, expect, it } from "vitest";
import {
  WATCHDOG_MAX_DEFER_MS,
  WATCHDOG_MIN_EXIT_GAP_MS,
  WATCHDOG_SEND_GRACE_MS,
  WATCHDOG_SILENCE_MS,
  decideWatchdog,
  type WatchdogInput,
} from "./watchdog-rules.js";

const MIN = 60_000;
const NOW = 1_000_000_000_000;

function input(over: Partial<WatchdogInput> = {}): WatchdogInput {
  return {
    now: NOW,
    openedAt: NOW - 60 * MIN,
    lastInboundAt: NOW - 1 * MIN,
    consecutiveFailures: 0,
    pendingSendStarts: [],
    lastWatchdogExitAt: null,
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

  it("one failed probe with recent inbound traffic is not enough", () => {
    expect(decideWatchdog(input({ consecutiveFailures: 1 })).action).toBe("none");
  });

  it("exits after two failed probes in a row", () => {
    const d = decideWatchdog(input({ consecutiveFailures: 2 }));
    expect(d.action).toBe("exit");
    expect(d.reason).toMatch(/2 .*in a row/);
  });

  it("exits on ONE failed probe when nothing inbound arrived for 20 minutes of an open connection", () => {
    const d = decideWatchdog(input({ consecutiveFailures: 1, lastInboundAt: NOW - WATCHDOG_SILENCE_MS }));
    expect(d.action).toBe("exit");
    expect(d.reason).toMatch(/no inbound message for 1200s/);
  });

  it("counts silence from the open when nothing ever arrived on this connection", () => {
    expect(
      decideWatchdog(input({ consecutiveFailures: 1, lastInboundAt: null, openedAt: NOW - WATCHDOG_SILENCE_MS })).action,
    ).toBe("exit");
    // Open for 19 minutes only: not yet 20 minutes of silence.
    expect(
      decideWatchdog(input({ consecutiveFailures: 1, lastInboundAt: null, openedAt: NOW - 19 * MIN })).action,
    ).toBe("none");
    // An inbound from before this open does not shorten the silence either way.
    expect(
      decideWatchdog(
        input({ consecutiveFailures: 1, lastInboundAt: NOW - 90 * MIN, openedAt: NOW - 10 * MIN }),
      ).action,
    ).toBe("none");
  });
});

describe("decideWatchdog: never in a loop", () => {
  it("only logs when the watchdog itself exited less than 10 minutes ago", () => {
    const d = decideWatchdog(
      input({ consecutiveFailures: 2, lastWatchdogExitAt: NOW - WATCHDOG_MIN_EXIT_GAP_MS + 1 }),
    );
    expect(d.action).toBe("hold");
    expect(d.reason).toMatch(/in a row/);
  });

  it("exits again once 10 minutes have passed since the last watchdog exit", () => {
    expect(
      decideWatchdog(input({ consecutiveFailures: 2, lastWatchdogExitAt: NOW - WATCHDOG_MIN_EXIT_GAP_MS })).action,
    ).toBe("exit");
  });

  it("ignores a recorded exit time in the future (a clock jump), rather than holding forever", () => {
    expect(decideWatchdog(input({ consecutiveFailures: 2, lastWatchdogExitAt: NOW + 60 * MIN })).action).toBe(
      "exit",
    );
  });
});

describe("decideWatchdog: never mid-send", () => {
  it("defers while a send that started under a minute ago is still in flight", () => {
    const d = decideWatchdog(input({ consecutiveFailures: 2, pendingSendStarts: [NOW - 5_000] }));
    expect(d.action).toBe("defer");
  });

  it("a send pending for a minute or more is stuck, not mid-way, and does not hold the exit", () => {
    expect(
      decideWatchdog(input({ consecutiveFailures: 2, pendingSendStarts: [NOW - WATCHDOG_SEND_GRACE_MS] })).action,
    ).toBe("exit");
  });

  it("stops deferring after two minutes, even if fresh sends keep starting", () => {
    expect(
      decideWatchdog(
        input({
          consecutiveFailures: 2,
          pendingSendStarts: [NOW - 1_000],
          deferringSince: NOW - WATCHDOG_MAX_DEFER_MS,
        }),
      ).action,
    ).toBe("exit");
  });

  it("the restart guard wins over a send in flight (it never exits, so a send is safe)", () => {
    expect(
      decideWatchdog(
        input({ consecutiveFailures: 2, pendingSendStarts: [NOW - 1_000], lastWatchdogExitAt: NOW - MIN }),
      ).action,
    ).toBe("hold");
  });
});
