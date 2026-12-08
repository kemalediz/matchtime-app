/**
 * WHEN A GUEST'S MATCH-DAY DM GOES (Kemal, 8 Dec 2026): the pure rule.
 *
 * At 17:00 London on match day, the moment of the club's own match-day post
 * (the daily 17:00 update, bot-scheduler.ts block 2). A game that kicks off
 * before 18:00 London (an afternoon game, or one just after midnight that
 * belongs to the night before) has no useful 17:00 on its own date, so its
 * DM goes at 17:00 the evening before. Never after kickoff, never in the
 * club's quiet hours, never for a game that is off or over.
 */
import { describe, expect, it } from "vitest";
import { guestMatchdayDue, guestMatchdayKey, guestMatchdaySendAt } from "../guest-matchday-rules";

const at = (iso: string) => new Date(iso);

describe("guestMatchdaySendAt", () => {
  it("an evening game: 17:00 London that day (GMT in December)", () => {
    expect(guestMatchdaySendAt(at("2026-12-08T21:30:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z");
  });

  it("an evening game in summer: 17:00 London is 16:00 UTC", () => {
    expect(guestMatchdaySendAt(at("2026-06-10T19:00:00Z")).toISOString()).toBe("2026-06-10T16:00:00.000Z");
  });

  it("an 18:00 kickoff still gets 17:00 the same day", () => {
    expect(guestMatchdaySendAt(at("2026-12-08T18:00:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z");
  });

  it("a kickoff just after midnight: 17:00 the evening before, never after the game", () => {
    // Sat 12 Dec 00:30 London: Friday night's game.
    expect(guestMatchdaySendAt(at("2026-12-12T00:30:00Z")).toISOString()).toBe("2026-12-11T17:00:00.000Z");
    // Summer: Sat 13 Jun 00:15 BST is Fri 12 Jun 23:15 UTC; the London date is the 13th.
    expect(guestMatchdaySendAt(at("2026-06-12T23:15:00Z")).toISOString()).toBe("2026-06-12T16:00:00.000Z");
  });

  it("an afternoon or morning game: 17:00 the evening before", () => {
    expect(guestMatchdaySendAt(at("2026-12-13T10:00:00Z")).toISOString()).toBe("2026-12-12T17:00:00.000Z");
    expect(guestMatchdaySendAt(at("2026-12-13T17:30:00Z")).toISOString()).toBe("2026-12-12T17:00:00.000Z");
  });

  it("the clocks going back overnight: the evening before is still 17:00 London", () => {
    // Sun 25 Oct 2026, 10:00 GMT; Saturday the 24th is BST, 17:00 = 16:00 UTC.
    expect(guestMatchdaySendAt(at("2026-10-25T10:00:00Z")).toISOString()).toBe("2026-10-24T16:00:00.000Z");
  });
});

describe("guestMatchdayDue", () => {
  const kickoff = at("2026-12-08T21:30:00Z");
  const due = (now: string, over: Partial<Parameters<typeof guestMatchdayDue>[0]> = {}) =>
    guestMatchdayDue({ kickoff, status: "UPCOMING", now: at(now), ...over });

  it("from the send moment until kickoff", () => {
    expect(due("2026-12-08T16:59:00Z")).toBe(false);
    expect(due("2026-12-08T17:00:00Z")).toBe(true);
    expect(due("2026-12-08T21:29:00Z")).toBe(true);
    expect(due("2026-12-08T21:30:00Z")).toBe(false);
  });

  it("a live game only: teams generated or published still counts; cancelled or completed never", () => {
    expect(due("2026-12-08T17:05:00Z", { status: "TEAMS_PUBLISHED" })).toBe(true);
    expect(due("2026-12-08T17:05:00Z", { status: "TEAMS_GENERATED" })).toBe(true);
    expect(due("2026-12-08T17:05:00Z", { status: "CANCELLED" })).toBe(false);
    expect(due("2026-12-08T17:05:00Z", { status: "COMPLETED" })).toBe(false);
  });

  it("waits out the club's quiet hours", () => {
    const quiet = { enabled: true, from: "16:00", to: "18:00" };
    expect(due("2026-12-08T17:05:00Z", { quiet })).toBe(false);
    expect(due("2026-12-08T18:00:00Z", { quiet })).toBe(true);
  });

  it("a game just after midnight: due the evening before, and not after kickoff", () => {
    const late = at("2026-12-12T00:30:00Z");
    expect(guestMatchdayDue({ kickoff: late, status: "UPCOMING", now: at("2026-12-11T17:00:00Z") })).toBe(true);
    expect(guestMatchdayDue({ kickoff: late, status: "UPCOMING", now: at("2026-12-12T17:00:00Z") })).toBe(false);
  });
});

describe("guestMatchdayKey", () => {
  it("one DM per guest per match", () => {
    expect(guestMatchdayKey("m1", "ali")).toBe("m1:guest-matchday:ali");
  });
});

describe("its key's feature", () => {
  it("is attendance: a club with attendance off never sends it, and a swipe-reply to it reads as about the game", async () => {
    const { featureForDueKey, topicOfDueKey } = await import("../due-key-feature");
    expect(featureForDueKey(guestMatchdayKey("m1", "ali"))).toBe("attendance");
    expect(topicOfDueKey(guestMatchdayKey("m1", "ali"))).toBe("attendance");
  });
});
