/**
 * Review of e4fe30a8, 1: every writer of a no-show (the organiser's mark,
 * the 24-hour finalisation) withdraws the open after-game invitation for
 * that game. Un-marking does not.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  guestPlace: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  match: { findUnique: vi.fn() },
  attendance: { findUnique: vi.fn(), findMany: vi.fn() },
}));
vi.mock("../../db", () => ({ db }));
vi.mock("../../platform-jobs", () => ({ queuePlatformDm: vi.fn() }));
const wd = vi.hoisted(() => ({ withdrawAfterGameInvitations: vi.fn(async () => 1) }));
vi.mock("../after-game-withdraw", async (orig) => ({ ...(await orig<typeof import("../after-game-withdraw")>()), ...wd }));

import { finaliseGuestPlaces, markGuestNoShow } from "../no-shows";

// Liam's game: Tue 8 Dec 2026 21:30, 60 minutes; marked the next morning.
const KICK = new Date("2026-12-08T21:30:00Z");
const MORNING = new Date("2026-12-09T10:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  db.guestPlace.updateMany.mockResolvedValue({ count: 1 });
  db.match.findUnique.mockResolvedValue({ date: KICK, status: "COMPLETED" });
  db.attendance.findUnique.mockResolvedValue({ status: "CONFIRMED" });
  db.attendance.findMany.mockResolvedValue([]);
});

describe("the organiser marks a no-show after the question went", () => {
  it("the open after-game invitation for that game is withdrawn", async () => {
    db.guestPlace.findUnique.mockResolvedValue({ id: "gp1", orgId: "o1", result: "booked", settledAt: null });
    expect(await markGuestNoShow({ orgId: "o1", matchId: "m1", userId: "u1", byUserId: "org1", noShow: true, now: MORNING })).toEqual({ ok: true, result: "no-show" });
    expect(wd.withdrawAfterGameInvitations).toHaveBeenCalledWith({ matchId: "m1", userId: "u1", now: MORNING });
  });

  it("un-marking (back to played) withdraws nothing", async () => {
    db.guestPlace.findUnique.mockResolvedValue({ id: "gp1", orgId: "o1", result: "no-show", settledAt: null });
    expect(await markGuestNoShow({ orgId: "o1", matchId: "m1", userId: "u1", byUserId: "org1", noShow: false, now: MORNING })).toEqual({ ok: true, result: "booked" });
    expect(wd.withdrawAfterGameInvitations).not.toHaveBeenCalled();
  });

  it("a mark that lost its race withdraws nothing", async () => {
    db.guestPlace.findUnique.mockResolvedValue({ id: "gp1", orgId: "o1", result: "booked", settledAt: null });
    db.guestPlace.updateMany.mockResolvedValue({ count: 0 });
    await markGuestNoShow({ orgId: "o1", matchId: "m1", userId: "u1", byUserId: "org1", noShow: true, now: MORNING });
    expect(wd.withdrawAfterGameInvitations).not.toHaveBeenCalled();
  });
});

describe("the 24-hour finalisation", () => {
  const LATER = new Date("2026-12-09T22:00:00Z");
  it("a place finalised as withdrawn (taken off after kickoff) or no-show withdraws it; played does not", async () => {
    db.guestPlace.findMany
      .mockResolvedValueOnce([
        { id: "gp1", userId: "u1", matchId: "m1", result: "booked", match: { date: KICK, status: "COMPLETED" } },
        { id: "gp2", userId: "u2", matchId: "m1", result: "no-show", match: { date: KICK, status: "COMPLETED" } },
        { id: "gp3", userId: "u3", matchId: "m1", result: "booked", match: { date: KICK, status: "COMPLETED" } },
      ])
      .mockResolvedValueOnce([]);
    db.attendance.findMany.mockResolvedValue([
      { matchId: "m1", userId: "u1", status: "DROPPED" },
      { matchId: "m1", userId: "u3", status: "CONFIRMED" },
    ]);
    await finaliseGuestPlaces(LATER);
    expect(wd.withdrawAfterGameInvitations.mock.calls.map((c) => (c as unknown as [{ userId: string }])[0].userId).sort()).toEqual(["u1", "u2"]);
  });
});
