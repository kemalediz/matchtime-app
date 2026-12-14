import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs ops script, no types
import { advance, cuidFloor, markSeen, startState, unseen } from "../watch-cursor.mjs";

const now = Date.parse("2026-12-14T12:00:00.000Z");

describe("startState", () => {
  it("no cursor or junk: now - 60 s, nothing seen", () => {
    expect(startState(null, now)).toEqual({ from: "2026-12-14T11:59:00.000Z", seen: {} });
    expect(startState("{oops", now)).toEqual({ from: "2026-12-14T11:59:00.000Z", seen: {} });
  });
  it("resumes from the file, keeping only seen rows after from", () => {
    const text = JSON.stringify({
      from: "2026-12-14T11:50:00.000Z",
      seen: { "am:a": "2026-12-14T11:51:00.000Z", "am:old": "2026-12-14T11:40:00.000Z", "am:bad": "x" },
    });
    expect(startState(text, now)).toEqual({ from: "2026-12-14T11:50:00.000Z", seen: { "am:a": "2026-12-14T11:51:00.000Z" } });
  });
  it("caps a stale cursor at 2 hours and a future one at now", () => {
    expect(startState(JSON.stringify({ from: "2026-12-13T00:00:00.000Z" }), now).from).toBe("2026-12-14T10:00:00.000Z");
    expect(startState(JSON.stringify({ from: "2026-12-15T00:00:00.000Z" }), now).from).toBe("2026-12-14T12:00:00.000Z");
  });
});

describe("a poll cycle: no loss, no repeats", () => {
  it("prints each row once across overlapping polls and a restart", () => {
    let s = startState(null, now);
    const rowA = { key: "am:a", at: "2026-12-14T11:59:30.000Z" };
    const fresh1 = unseen([rowA], s.seen);
    expect(fresh1).toEqual([rowA]);
    s = markSeen(s, fresh1);
    // Poll start 12:00, overlap 2 min: from would be 11:58, but it never
    // moves back past 11:59; the row is after it, so it stays in seen.
    s = advance(s, now);
    expect(s.from).toBe("2026-12-14T11:59:00.000Z");
    expect(s.seen).toEqual({ "am:a": rowA.at });

    // The next poll re-reads the overlap and sees row A again plus row B.
    const rowB = { key: "am:b", at: "2026-12-14T12:00:20.000Z" };
    expect(unseen([rowA, rowB], s.seen)).toEqual([rowB]);
    s = markSeen(s, [rowB]);

    // Restart from the written cursor: still nothing printed twice.
    const restarted = startState(JSON.stringify(s), now + 60e3);
    expect(unseen([rowA, rowB], restarted.seen)).toEqual([]);
  });
  it("drops seen rows the query can no longer return, and never moves from back", () => {
    const s = { from: "2026-12-14T11:59:00.000Z", seen: { "x:1": "2026-12-14T11:58:30.000Z", "x:2": "2026-12-14T11:59:30.000Z" } };
    const a = advance(s, now - 5 * 60e3); // poll start long before from: from stays
    expect(a.from).toBe("2026-12-14T11:59:00.000Z");
    expect(a.seen).toEqual({ "x:2": "2026-12-14T11:59:30.000Z" });
  });
});

describe("cuidFloor", () => {
  it("is the cuid prefix of a time, below any id created after it", () => {
    const ms = Date.parse("2026-12-12T21:00:08.239Z");
    expect(cuidFloor(ms)).toBe("cmxkwf7ov".slice(0, 9));
    // A real id from that moment sorts above the floor of a moment before it.
    expect("cmxkwf7ov000n08lctsc1ha6j" > cuidFloor(ms - 1000)).toBe(true);
    expect("cmxkwf7ov000n08lctsc1ha6j" > cuidFloor(ms + 60_000)).toBe(false);
  });
});
