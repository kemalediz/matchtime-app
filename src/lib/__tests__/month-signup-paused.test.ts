/**
 * A MONTHLY CLUB'S LIST OPENING HONOURS "NO GAMES UNTIL" (2026-12-05,
 * cancel-until.ts). Monday night vets, paused until a January day:
 *
 *   - part of the month paused: the list opens N days before the first game
 *     AFTER the pause, its games count only those, and each paused kickoff
 *     gets a CANCELLED match row (so every month reader, which counts a
 *     kickoff with no row as a game, leaves it out) marked as called off
 *     before anybody joined (so no regular is credited for it);
 *   - the whole month paused: no list, no month, no matches, and the month
 *     after carries its regulars from the last month played.
 *
 * The database is mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pausedUntil: null as Date | null,
  months: [] as Array<{ id: string; monthStart: Date; activityId: string; activity: { venue: string; dayOfWeek: number } }>,
  matchCreates: [] as Array<Record<string, unknown>>,
  monthCreates: [] as Array<Record<string, unknown>>,
  marks: [] as Array<{ key: string; kind: string; createdAt?: Date }>,
  notices: 0,
  monthQueries: [] as string[][],
}));

vi.mock("../db", () => {
  const db: Record<string, unknown> = {
    organisation: {
      findUnique: async () => ({
        squadMode: "monthly",
        monthListOpensDaysBefore: 7,
        seasonBreakMonths: [],
        language: "en",
        approvalStatus: "approved",
        dormantAt: null,
        billingStatus: null,
        openSquad: false,
      }),
    },
    activity: {
      findMany: async () => [
        { id: "act-vets", venue: "Goals", dayOfWeek: 1, time: "21:00", deadlineHours: 5, pausedUntil: h.pausedUntil, sport: { playersPerTeam: 7 } },
      ],
      findUnique: async () => ({ pausedUntil: h.pausedUntil }),
    },
    squadMonth: {
      findMany: async (a: { where: { monthStart: Date | { in: Date[] } } }) => {
        const wanted = a.where.monthStart instanceof Date ? [a.where.monthStart] : a.where.monthStart.in;
        if (!(a.where.monthStart instanceof Date)) h.monthQueries.push(wanted.map((d) => d.toISOString().slice(0, 10)));
        return h.months.filter((m) => wanted.some((d) => d.getTime() === m.monthStart.getTime()));
      },
      create: async (a: { data: Record<string, unknown> }) => {
        h.monthCreates.push(a.data);
        return { id: "month-new" };
      },
    },
    squadMonthMember: { findMany: async () => [], createMany: async () => ({ count: 0 }) },
    squadCredit: { createMany: async () => ({ count: 0 }) },
    membership: { findMany: async () => [] },
    match: {
      findMany: async () => [],
      create: async (a: { data: Record<string, unknown> }) => {
        h.matchCreates.push(a.data);
        return { id: `m${h.matchCreates.length}` };
      },
    },
    sentNotification: {
      findUnique: async () => null,
      create: async (a: { data: { key: string; kind: string; createdAt?: Date } }) => {
        h.marks.push(a.data);
        return a.data;
      },
    },
    $executeRaw: async () => 0,
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db };
});
vi.mock("../admin-channel", () => ({
  sendAdminNotice: async () => {
    h.notices += 1;
    return { channel: "dm", queued: 1 };
  },
}));

const { openDueMonthLists } = await import("../month-signup");

const DEC = { id: "month-dec", monthStart: new Date("2026-12-01T00:00:00.000Z"), activityId: "act-vets", activity: { venue: "Goals", dayOfWeek: 1 } };

beforeEach(() => {
  h.pausedUntil = null;
  h.months = [DEC];
  h.matchCreates.length = 0;
  h.monthCreates.length = 0;
  h.marks.length = 0;
  h.notices = 0;
  h.monthQueries.length = 0;
});

describe("a pause part of the way into the month (until Mon 11 Jan)", () => {
  it("not yet: the list waits for 7 days before the first game after the pause (Mon 18 Jan), not the month's first (Mon 4 Jan)", async () => {
    h.pausedUntil = new Date("2027-01-11T00:00:00.000Z");
    // Mon 28 Dec 11:00: 7 days before 4 Jan, so the list would open today without the pause.
    expect(await openDueMonthLists("org1", new Date("2026-12-28T11:00:00Z"))).toEqual([]);
    expect(h.monthCreates).toHaveLength(0);
  });

  it("due: opened with only the games after the pause; the paused kickoffs get CANCELLED rows marked as called off before anybody joined", async () => {
    h.pausedUntil = new Date("2027-01-11T00:00:00.000Z");
    const now = new Date("2027-01-11T11:00:00Z");
    expect(await openDueMonthLists("org1", now)).toEqual(["month-new"]);
    expect(h.monthCreates[0]).toMatchObject({ gamesScheduled: 2, activityId: "act-vets" });
    const created = h.matchCreates.map((m) => [(m.date as Date).toISOString(), m.status ?? "UPCOMING"]);
    expect(created).toEqual([
      ["2027-01-04T21:00:00.000Z", "CANCELLED"],
      ["2027-01-11T21:00:00.000Z", "CANCELLED"],
      ["2027-01-18T21:00:00.000Z", "UPCOMING"],
      ["2027-01-25T21:00:00.000Z", "UPCOMING"],
    ]);
    const cancelledAt = h.marks.filter((k) => k.key.includes("cancelled-at:"));
    expect(cancelledAt).toHaveLength(2);
    for (const k of cancelledAt) expect(k.createdAt).toEqual(now);
    // Review of the range (2026-12-05, item 1): marked as the range's own,
    // so lifting the break puts them back, and as left out of the month's
    // games, so putting one back counts it in.
    expect(h.marks.filter((k) => k.key.startsWith("cancel-until:")).map((k) => k.key)).toEqual(["cancel-until:m1", "cancel-until:m2"]);
    expect(h.marks.filter((k) => k.key.startsWith("cancel-until-uncounted:")).map((k) => k.key)).toEqual(["cancel-until-uncounted:m1", "cancel-until-uncounted:m2"]);
  });
});

describe("the whole month paused (until 31 Jan)", () => {
  it("no list, no month, no matches, and no 'waiting for your list' notice", async () => {
    h.pausedUntil = new Date("2027-01-31T00:00:00.000Z");
    expect(await openDueMonthLists("org1", new Date("2026-12-28T11:00:00Z"))).toEqual([]);
    expect(h.monthCreates).toHaveLength(0);
    expect(h.matchCreates).toHaveLength(0);
    expect(h.notices).toBe(0);
  });

  it("the month after carries its regulars from the last month played, stepping over the paused one", async () => {
    h.pausedUntil = new Date("2027-01-31T00:00:00.000Z");
    // Mon 25 Jan 11:00: 7 days before Mon 1 Feb.
    expect(await openDueMonthLists("org1", new Date("2027-01-25T11:00:00Z"))).toEqual(["month-new"]);
    expect(h.monthQueries[0]).toContain("2026-12-01");
    expect(h.monthCreates[0]).toMatchObject({ gamesScheduled: 4 });
    expect(h.notices).toBe(0);
  });
});
