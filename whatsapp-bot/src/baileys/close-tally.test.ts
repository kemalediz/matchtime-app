import { describe, it, expect } from "vitest";
import { createCloseTally, ACK_CLOSE_ALERT_THRESHOLD } from "./close-tally.js";

function setup(start = "2026-12-06T00:07:58Z") {
  let now = new Date(start);
  const errors: string[] = [];
  const tally = createCloseTally({ now: () => now, error: (l) => errors.push(l) });
  return {
    tally,
    errors,
    at: (iso: string) => {
      now = new Date(iso);
    },
  };
}

const ack = { status: 500, streamErrorTag: "ack" };

describe("createCloseTally", () => {
  it("counts each day's closes by status and stream-error tag", () => {
    const t = setup();
    t.tally.record(ack);
    t.tally.record(ack);
    t.tally.record({ status: 428 });
    t.tally.record({ status: undefined });
    expect(t.tally.today()).toEqual({
      day: "2026-12-06",
      counts: { "500/ack": 2, "428": 1, unknown: 1 },
    });
  });

  it("alerts once, on the day's 5th ack close, as a CRITICAL line with the counts", () => {
    expect(ACK_CLOSE_ALERT_THRESHOLD).toBe(5);
    const t = setup();
    t.tally.record({ status: 428 });
    for (let i = 0; i < 4; i++) t.tally.record(ack);
    expect(t.errors).toEqual([]);
    t.tally.record(ack);
    expect(t.errors).toHaveLength(1);
    expect(t.errors[0]).toMatch(/^CRITICAL: /);
    expect(t.errors[0]).toMatch(/2026-12-06/);
    expect(t.errors[0]).toMatch(/500\/ack=5/);
    expect(t.errors[0]).toMatch(/428=1/);
    for (let i = 0; i < 10; i++) t.tally.record(ack);
    expect(t.errors).toHaveLength(1);
  });

  it("does not alert on many ordinary closes", () => {
    const t = setup();
    for (let i = 0; i < 20; i++) t.tally.record({ status: 408 });
    expect(t.errors).toEqual([]);
  });

  it("starts each UTC day afresh, and can alert again the next day", () => {
    const t = setup("2026-12-05T23:00:00Z");
    for (let i = 0; i < 5; i++) t.tally.record(ack);
    expect(t.errors).toHaveLength(1);
    t.at("2026-12-06T00:10:00Z");
    t.tally.record(ack);
    expect(t.tally.today()).toEqual({ day: "2026-12-06", counts: { "500/ack": 1 } });
    for (let i = 0; i < 4; i++) t.tally.record(ack);
    expect(t.errors).toHaveLength(2);
    expect(t.errors[1]).toMatch(/2026-12-06/);
  });

  it("never suggests deleting the session or re-pairing for an ack close", () => {
    const t = setup();
    for (let i = 0; i < 5; i++) t.tally.record(ack);
    expect(t.errors[0]).not.toMatch(/delete|rm -rf|wipe|re-pair/i);
  });
});
