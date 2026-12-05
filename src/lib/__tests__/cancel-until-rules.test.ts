/**
 * NO GAMES UNTIL A DECLARED DATE (2026-12-05, Monday night vets): the pure
 * rules. Which games fall in the range (London days, the declared day
 * included), when games resume, which kickoffs the generator skips, how a
 * pause is lifted early, and which weekly game is meant.
 */
import { describe, expect, it } from "vitest";
import {
  activePause,
  addDaysKey,
  checkUntilDate,
  dateKeyOf,
  fixturesOf,
  isPausedKickoff,
  liftPlan,
  londonDayKey,
  matchesInRange,
  monthFullyPaused,
  pickFixture,
  resumeKickoff,
} from "../cancel-until-rules";

// Sat 5 Dec 2026, 21:18 London (GMT, so UTC too): when Kemal cancelled the
// vets' games one by one.
const NOW = new Date("2026-12-05T21:18:00Z");
// The vets play Mondays at 21:00 London.
const MON = 1;

describe("londonDayKey", () => {
  it("is the London calendar day, not the UTC one", () => {
    // 23:30 UTC on 30 June is 00:30 on 1 July in London (BST).
    expect(londonDayKey(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07-01");
    expect(londonDayKey(new Date("2026-12-07T21:00:00Z"))).toBe("2026-12-07");
  });
});

describe("dateKeyOf", () => {
  it("reads a DATE column (UTC midnight) as its day, and null as null", () => {
    expect(dateKeyOf(new Date("2027-01-11T00:00:00.000Z"))).toBe("2027-01-11");
    expect(dateKeyOf(null)).toBeNull();
    expect(dateKeyOf(undefined)).toBeNull();
  });
});

describe("addDaysKey", () => {
  it("steps over month and year ends", () => {
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysKey("2027-01-04", -1)).toBe("2027-01-03");
    expect(addDaysKey("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("checkUntilDate", () => {
  it("a calendar day from today on, up to a year ahead", () => {
    expect(checkUntilDate("2027-01-11", NOW)).toEqual({ ok: true, key: "2027-01-11" });
    expect(checkUntilDate(" 2027-01-11 ", NOW)).toEqual({ ok: true, key: "2027-01-11" });
    // Today counts: a game later today is still to come.
    expect(checkUntilDate("2026-12-05", NOW)).toEqual({ ok: true, key: "2026-12-05" });
  });
  it("missing: MatchTime asks which date", () => {
    expect(checkUntilDate("", NOW)).toEqual({ ok: false, error: "missing" });
    expect(checkUntilDate(null, NOW)).toEqual({ ok: false, error: "missing" });
    expect(checkUntilDate(undefined, NOW)).toEqual({ ok: false, error: "missing" });
  });
  it("not a real day, gone by, or more than a year away: refused", () => {
    expect(checkUntilDate("2027-02-30", NOW)).toEqual({ ok: false, error: "bad" });
    expect(checkUntilDate("January", NOW)).toEqual({ ok: false, error: "bad" });
    expect(checkUntilDate("2026-12-04", NOW)).toEqual({ ok: false, error: "past" });
    expect(checkUntilDate("2028-01-11", NOW)).toEqual({ ok: false, error: "too-far" });
  });
});

describe("isPausedKickoff", () => {
  it("every kickoff up to the END of the declared London day, inclusive", () => {
    // Mon 11 Jan 2027 at 21:00 London: on the declared day, so paused.
    expect(isPausedKickoff(new Date("2027-01-11T21:00:00Z"), "2027-01-11")).toBe(true);
    // Mon 18 Jan: the day after the pause, so not.
    expect(isPausedKickoff(new Date("2027-01-18T21:00:00Z"), "2027-01-11")).toBe(false);
  });
  it("a late summer kickoff is read on its London day, not its UTC day", () => {
    // 23:30 London on Fri 3 July 2026 is 22:30 UTC on 3 July.
    expect(isPausedKickoff(new Date("2026-07-03T22:30:00Z"), "2026-07-03")).toBe(true);
    // 00:30 London on Sat 4 July is 23:30 UTC on 3 July: the 4th in London.
    expect(isPausedKickoff(new Date("2026-07-03T23:30:00Z"), "2026-07-03")).toBe(false);
  });
  it("no pause: nothing skipped", () => {
    expect(isPausedKickoff(new Date("2027-01-11T21:00:00Z"), null)).toBe(false);
  });
});

describe("activePause", () => {
  it("a pause still running (its last day today or later), else null", () => {
    expect(activePause("2027-01-11", NOW)).toBe("2027-01-11");
    expect(activePause("2026-12-05", NOW)).toBe("2026-12-05");
    expect(activePause("2026-12-04", NOW)).toBeNull();
    expect(activePause(null, NOW)).toBeNull();
  });
});

describe("matchesInRange", () => {
  const m = (id: string, iso: string, status = "UPCOMING") => ({ id, date: new Date(iso), status });
  // The vets on 5 Dec: 7 and 14 Dec, 21 and 28 Dec still to come, one long gone.
  const all = [
    m("nov30", "2026-11-30T21:00:00Z", "COMPLETED"),
    m("dec14", "2026-12-14T21:00:00Z", "TEAMS_PUBLISHED"),
    m("dec07", "2026-12-07T21:00:00Z", "TEAMS_GENERATED"),
    m("dec21", "2026-12-21T21:00:00Z"),
    m("dec28", "2026-12-28T21:00:00Z"),
    m("dec28x", "2026-12-28T21:00:00Z", "CANCELLED"),
    m("jan18", "2027-01-18T21:00:00Z"),
  ];
  it("every game still to come, not yet played or off, up to the declared day, soonest first", () => {
    expect(matchesInRange(all, NOW, "2027-01-11").map((x) => x.id)).toEqual(["dec07", "dec14", "dec21", "dec28"]);
  });
  it("the declared day's own game is in", () => {
    expect(matchesInRange(all, NOW, "2026-12-21").map((x) => x.id)).toEqual(["dec07", "dec14", "dec21"]);
  });
  it("a game that has kicked off is never in", () => {
    const later = new Date("2026-12-07T21:30:00Z");
    expect(matchesInRange(all, later, "2026-12-14").map((x) => x.id)).toEqual(["dec14"]);
  });
});

describe("resumeKickoff", () => {
  it("the first kickoff after the declared day", () => {
    // Until Mon 11 Jan: back on Mon 18 Jan 21:00.
    expect(resumeKickoff("2027-01-11", MON, "21:00")?.toISOString()).toBe("2027-01-18T21:00:00.000Z");
    // Until Sun 10 Jan: back on Mon 11 Jan.
    expect(resumeKickoff("2027-01-10", MON, "21:00")?.toISOString()).toBe("2027-01-11T21:00:00.000Z");
    // Until "February" (31 Jan): Mon 1 Feb.
    expect(resumeKickoff("2027-01-31", MON, "21:00")?.toISOString()).toBe("2027-02-01T21:00:00.000Z");
  });
  it("in summer, the London wall clock", () => {
    // Until Tue 30 June 2026; a Friday 20:30 game resumes Fri 3 July 19:30 UTC.
    expect(resumeKickoff("2026-06-30", 5, "20:30")?.toISOString()).toBe("2026-07-03T19:30:00.000Z");
  });
  it("an unreadable time: null", () => {
    expect(resumeKickoff("2027-01-11", MON, "9pm")).toBeNull();
  });
});

describe("liftPlan", () => {
  it("back from a day: the pause ends the day before", () => {
    expect(liftPlan("2027-01-31", "2027-01-04", NOW)).toEqual({ kind: "lift", next: "2027-01-03" });
  });
  it("back now (no day said): the pause is cleared", () => {
    expect(liftPlan("2027-01-31", null, NOW)).toEqual({ kind: "lift", next: null });
  });
  it("back from today or tomorrow: cleared, not a pause ending in the past", () => {
    expect(liftPlan("2027-01-31", "2026-12-05", NOW)).toEqual({ kind: "lift", next: null });
    expect(liftPlan("2027-01-31", "2026-12-06", NOW)).toEqual({ kind: "lift", next: "2026-12-05" });
  });
  it("back after the pause already ends: unchanged (that would be a longer break)", () => {
    expect(liftPlan("2027-01-11", "2027-01-18", NOW)).toEqual({ kind: "unchanged", current: "2027-01-11" });
    expect(liftPlan("2027-01-11", "2027-01-12", NOW)).toEqual({ kind: "unchanged", current: "2027-01-11" });
  });
  it("no pause running: nothing to lift", () => {
    expect(liftPlan(null, "2027-01-04", NOW)).toEqual({ kind: "no-pause" });
    expect(liftPlan("2026-11-30", null, NOW)).toEqual({ kind: "no-pause" });
  });
});

describe("fixturesOf and pickFixture", () => {
  const a = (id: string, name: string, dayOfWeek: number, venue = "Goals", pausedUntil: string | null = null) => ({
    id,
    name,
    dayOfWeek,
    time: "21:00",
    venue,
    pausedUntil,
  });
  it("two formats of one weekly game are ONE fixture (paused together)", () => {
    const f = fixturesOf([a("a7", "Monday Vets 7s", MON), a("a6", "Monday Vets 6s", MON, "Goals", "2027-01-11")]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ name: "Monday Vets 7s", dayOfWeek: MON, activityIds: ["a7", "a6"], pausedUntil: "2027-01-11" });
  });
  it("one fixture: it, whatever day is named", () => {
    const f = fixturesOf([a("a1", "Monday Vets", MON)]);
    expect(pickFixture(f, null)).toMatchObject({ kind: "one", fixture: { activityIds: ["a1"] } });
    expect(pickFixture(f, "Monday")).toMatchObject({ kind: "one" });
  });
  it("several fixtures: the day named picks one (English or Turkish), else MatchTime asks", () => {
    const f = fixturesOf([a("tue", "Tuesday 5s", 2), a("fri", "Friday 7s", 5)]);
    expect(pickFixture(f, "Friday")).toMatchObject({ kind: "one", fixture: { activityIds: ["fri"] } });
    expect(pickFixture(f, "salı")).toMatchObject({ kind: "one", fixture: { activityIds: ["tue"] } });
    expect(pickFixture(f, null)).toMatchObject({ kind: "which" });
    expect(pickFixture(f, "this week")).toMatchObject({ kind: "which" });
    expect(pickFixture(f, "Sunday")).toMatchObject({ kind: "which" });
  });
  it("no active game: none", () => {
    expect(pickFixture([], null)).toEqual({ kind: "none" });
  });
});

describe("monthFullyPaused", () => {
  it("every kickoff of the month on or before the pause", () => {
    expect(monthFullyPaused("2027-01-01", MON, "21:00", "2027-01-31")).toBe(true);
    expect(monthFullyPaused("2027-01-01", MON, "21:00", "2027-01-25")).toBe(true);
    expect(monthFullyPaused("2027-01-01", MON, "21:00", "2027-01-11")).toBe(false);
    expect(monthFullyPaused("2027-01-01", MON, "21:00", null)).toBe(false);
  });
});
