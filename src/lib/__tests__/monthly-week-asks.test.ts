/**
 * The adapter (`monthly-week-asks.ts`): a weekly club's answers are exactly
 * the old count with one small read; a monthly week's come from the week.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  match: { findUnique: vi.fn() },
  attendance: { count: vi.fn() },
}));
vi.mock("../db", () => ({ db: dbMock }));
const weekMock = vi.hoisted(() => ({ loadMonthlyWeek: vi.fn() }));
vi.mock("../monthly-week", () => weekMock);

import { askPlacesOpen, guestFeeLabel, guestPaygPence } from "../monthly-week-asks";

const reg = (userId: string, slot: number) => ({ userId, name: userId, kind: "regular", slot, paid: "confirmed", absent: false, paygDated: false });
const WEEK = {
  matchId: "m1",
  orgId: "vets",
  seeded: true,
  maxPlayers: 4,
  paygPricePence: 800,
  pickMode: "first-come",
  members: [reg("a", 1), reg("b", 2), reg("c", 3)],
  rows: [
    { userId: "a", name: "a", status: "CONFIRMED", position: 1 },
    { userId: "b", name: "b", status: "CONFIRMED", position: 2 },
    { userId: "c", name: "c", status: "DROPPED", position: 3 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "monthly" } } });
  dbMock.attendance.count.mockResolvedValue(10);
  weekMock.loadMonthlyWeek.mockResolvedValue(WEEK);
});

describe("a weekly club", () => {
  beforeEach(() => dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "weekly" } } }));

  it("places open: its size less its CONFIRMED rows; the month is never read", async () => {
    expect(await askPlacesOpen("m1")).toBe(4);
    expect(weekMock.loadMonthlyWeek).not.toHaveBeenCalled();
  });

  it("no PAYG price", async () => {
    expect(await guestPaygPence("m1")).toBeNull();
  });

  it("no such match: nothing open", async () => {
    dbMock.match.findUnique.mockResolvedValue(null);
    expect(await askPlacesOpen("gone")).toBe(0);
  });
});

describe("a monthly week", () => {
  it("places open: the week's own count", async () => {
    expect(await askPlacesOpen("m1")).toBe(2);
    expect(dbMock.attendance.count).not.toHaveBeenCalled();
  });

  it("a monthly club's match with no running month: the plain count", async () => {
    weekMock.loadMonthlyWeek.mockResolvedValue(null);
    expect(await askPlacesOpen("m1")).toBe(4);
    expect(await guestPaygPence("m1")).toBeNull();
  });

  it("the PAYG price", async () => {
    expect(await guestPaygPence("m1")).toBe(800);
  });
});

describe("an open squad (2026-11-17): only the players short of the minimum", () => {
  const openOrg = (squadMode: string) => ({
    maxPlayers: 14,
    activity: { minPlayers: 12, sport: { playersPerTeam: 7 }, org: { squadMode, openSquad: true } },
  });

  it("weekly: nothing at or above the minimum, whatever the places", async () => {
    dbMock.match.findUnique.mockResolvedValue(openOrg("weekly"));
    dbMock.attendance.count.mockResolvedValue(13);
    expect(await askPlacesOpen("m1")).toBe(0);
    dbMock.attendance.count.mockResolvedValue(10);
    expect(await askPlacesOpen("m1")).toBe(2);
  });

  it("monthly: the week's confirmed against the minimum", async () => {
    dbMock.match.findUnique.mockResolvedValue({ ...openOrg("monthly"), activity: { ...openOrg("monthly").activity, minPlayers: 3 } });
    expect(await askPlacesOpen("m1")).toBe(1);
  });
});

describe("askRequestPlaces: an organiser's explicit request (Vets, 28 Nov 2026)", () => {
  it("an open squad above its minimum: room without limit, a few asked for", async () => {
    const { askRequestPlaces } = await import("../monthly-week-asks");
    const { OPEN_SQUAD_EXTRA_ASK } = await import("../open-squad");
    dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { minPlayers: 12, sport: { playersPerTeam: 7 }, org: { squadMode: "weekly", openSquad: true } } });
    dbMock.attendance.count.mockResolvedValue(13);
    expect(await askRequestPlaces("m1")).toEqual({ room: Number.POSITIVE_INFINITY, ask: OPEN_SQUAD_EXTRA_ASK, openSquad: true });
    // The automatic count is unchanged: nothing above the minimum.
    expect(await askPlacesOpen("m1")).toBe(0);
  });

  it("a fixed squad: the plain places open", async () => {
    const { askRequestPlaces } = await import("../monthly-week-asks");
    dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "weekly" } } });
    expect(await askRequestPlaces("m1")).toEqual({ room: 4, ask: 4, openSquad: false });
  });

  it("no such match: nothing", async () => {
    const { askRequestPlaces } = await import("../monthly-week-asks");
    dbMock.match.findUnique.mockResolvedValue(null);
    expect(await askRequestPlaces("gone")).toEqual({ room: 0, ask: 0, openSquad: false });
  });
});

describe("guestFeeLabel: the fee as the guest reads it (review of af4b312f)", () => {
  const match = (over: { feePerPlayer?: number | null; activityFee?: number | null; split?: boolean } = {}) => ({
    id: "m1",
    feePerPlayer: over.feePerPlayer ?? null,
    activity: { feePerPlayer: over.activityFee ?? null, feeSplitTotal: over.split ?? false },
  });

  it("a match fee wins outright, and the month is never read", async () => {
    expect(await guestFeeLabel(match({ feePerPlayer: 8, activityFee: 5 }))).toBe("£8");
    expect(await guestFeeLabel(match({ feePerPlayer: 7.5 }))).toBe("£7.50");
    expect(dbMock.match.findUnique).not.toHaveBeenCalled();
    expect(weekMock.loadMonthlyWeek).not.toHaveBeenCalled();
  });

  it("a week of a running month: the club's PAYG price", async () => {
    expect(await guestFeeLabel(match({ activityFee: 5 }))).toBe("£8");
  });

  it("a weekly club with no match fee: the activity's per-player fee", async () => {
    dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "weekly" } } });
    expect(await guestFeeLabel(match({ activityFee: 6 }))).toBe("£6");
  });

  it("a split total is not a per-player fee: no price", async () => {
    dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "weekly" } } });
    expect(await guestFeeLabel(match({ activityFee: 90, split: true }))).toBeNull();
  });

  it("no fee anywhere: no price", async () => {
    dbMock.match.findUnique.mockResolvedValue({ maxPlayers: 14, activity: { org: { squadMode: "weekly" } } });
    expect(await guestFeeLabel(match())).toBeNull();
  });
});
