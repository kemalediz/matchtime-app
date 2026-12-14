import { describe, expect, it } from "vitest";
import { computeWindow, dmJudgeRange, parseState } from "../window";

const now = new Date("2026-12-14T12:00:00.000Z");
const H = 60 * 60 * 1000;

describe("computeWindow", () => {
  it("first run looks back 60 minutes", () => {
    const w = computeWindow({ now, state: null });
    expect(w).toEqual({ from: new Date(now.getTime() - H), to: now, basis: "first-run" });
  });

  it("continues from the last run", () => {
    const w = computeWindow({ now, state: { lastRunTo: "2026-12-14T11:30:00.000Z" } });
    expect(w.from.toISOString()).toBe("2026-12-14T11:30:00.000Z");
    expect(w.basis).toBe("state");
  });

  it("caps a stale state at 6 hours", () => {
    const w = computeWindow({ now, state: { lastRunTo: "2026-12-13T22:00:00.000Z" } });
    expect(w.from.toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(w.basis).toBe("state-capped");
  });

  it("--since wins and is not capped", () => {
    const w = computeWindow({ now, since: "2026-12-13T12:00:00Z", state: { lastRunTo: "2026-12-14T11:30:00.000Z" } });
    expect(w.from.toISOString()).toBe("2026-12-13T12:00:00.000Z");
    expect(w.basis).toBe("since");
  });

  it("rejects a bad or future --since", () => {
    expect(() => computeWindow({ now, since: "yesterday" })).toThrow(/not a date/);
    expect(() => computeWindow({ now, since: "2026-12-15T00:00:00Z" })).toThrow(/not before now/);
  });

  it("treats a state in the future or unreadable as no state", () => {
    expect(computeWindow({ now, state: { lastRunTo: "2026-12-15T00:00:00Z" } }).basis).toBe("first-run");
    expect(computeWindow({ now, state: { lastRunTo: "garbage" } }).basis).toBe("first-run");
  });
});

describe("dmJudgeRange", () => {
  it("shifts the window back by the reply grace so consecutive runs judge each DM once", () => {
    const g = 10 * 60 * 1000;
    const a = dmJudgeRange({ from: new Date("2026-12-14T11:00:00Z"), to: new Date("2026-12-14T11:30:00Z") }, g);
    const b = dmJudgeRange({ from: new Date("2026-12-14T11:30:00Z"), to: new Date("2026-12-14T12:00:00Z") }, g);
    expect(a.to.getTime()).toBe(b.from.getTime());
    expect(a.from.toISOString()).toBe("2026-12-14T10:50:00.000Z");
  });
});

describe("parseState", () => {
  it("reads a good file and ignores junk", () => {
    expect(parseState('{"lastRunTo":"2026-12-14T11:30:00.000Z"}')).toEqual({ lastRunTo: "2026-12-14T11:30:00.000Z" });
    expect(parseState("{not json")).toBeNull();
    expect(parseState("{}")).toBeNull();
    expect(parseState(null)).toBeNull();
  });
});
