/**
 * A no-show, late cancel or withdrawal recorded AFTER the after-game
 * question went (review of e4fe30a8, 1): the question now goes an hour
 * after the game, before organisers mark no-shows, so the open after-game
 * invitation for that game is withdrawn silently and its queued DMs are
 * cancelled. Nothing is sent to him.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ clubInvitation: { findMany: vi.fn(), updateMany: vi.fn() } }));
vi.mock("../../db", () => ({ db }));
const jobs = vi.hoisted(() => ({ cancelQueuedPlatformDms: vi.fn(), queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);

import { isUnplayedGuestResult, withdrawAfterGameInvitations } from "../after-game-withdraw";

const NOW = new Date("2026-12-09T10:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  db.clubInvitation.updateMany.mockResolvedValue({ count: 1 });
});

describe("withdrawAfterGameInvitations", () => {
  it("withdraws his OPEN after-game invitation for that game (answered or not) and cancels its queued DMs; sends nothing", async () => {
    db.clubInvitation.findMany.mockResolvedValue([{ id: "inv1" }]);
    expect(await withdrawAfterGameInvitations({ matchId: "m1", userId: "u1", now: NOW })).toBe(1);
    expect(db.clubInvitation.findMany).toHaveBeenCalledWith({
      where: { matchId: "m1", userId: "u1", origin: { in: ["after-game", "guest-after-game"] }, status: "open" },
      select: { id: true },
    });
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith(
      expect.objectContaining({ purposes: ["club-invite-ask", "club-invite-reminder", "club-invite-link", "club-invite-closed", "club-invite-reply"], refIds: ["inv1"], now: NOW }),
    );
    expect(db.clubInvitation.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["inv1"] }, status: "open" }, data: { status: "withdrawn", closedAt: NOW } });
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("nothing open: nothing cancelled, nothing written", async () => {
    db.clubInvitation.findMany.mockResolvedValue([]);
    expect(await withdrawAfterGameInvitations({ matchId: "m1", userId: "u1", now: NOW })).toBe(0);
    expect(jobs.cancelQueuedPlatformDms).not.toHaveBeenCalled();
    expect(db.clubInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("the results that were not a game", () => {
    for (const r of ["no-show", "late-cancel", "withdrawn"]) expect(isUnplayedGuestResult(r)).toBe(true);
    for (const r of ["booked", "played", null]) expect(isUnplayedGuestResult(r)).toBe(false);
  });
});
