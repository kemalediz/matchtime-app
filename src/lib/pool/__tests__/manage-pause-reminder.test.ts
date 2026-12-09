/**
 * His pause on the manage page takes back any club invitation reminder
 * still queued (T562 review): a reminder never lands after he asked for a
 * break. Resume does not.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  poolProfile: { findUnique: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../../db", () => ({ db }));
const jobs = vi.hoisted(() => ({ cancelQueuedPlatformDms: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);
const inv = vi.hoisted(() => ({ withdrawInvitationsForConsent: vi.fn(), cancelQueuedReminders: vi.fn() }));
vi.mock("../club-invitation", () => inv);
vi.mock("../consent-record", () => ({ recordPoolConsent: vi.fn() }));

import { applyManageAction } from "../manage";

const NOW = new Date("2026-12-09T12:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  db.poolProfile.updateMany.mockResolvedValue({ count: 1 });
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe("pause takes back his queued club invitation reminders", () => {
  it("pause: cancelled", async () => {
    db.poolProfile.findUnique.mockResolvedValue({ id: "p1", status: "active", pausedReason: null, pausedAt: null });
    expect(await applyManageAction("u1", "pause", { now: NOW })).toEqual({ ok: true });
    expect(inv.cancelQueuedReminders).toHaveBeenCalledWith("u1", "he paused", NOW);
  });

  it("resume: nothing cancelled", async () => {
    db.poolProfile.findUnique.mockResolvedValue({ id: "p1", status: "paused", pausedReason: "self", pausedAt: NOW });
    await applyManageAction("u1", "resume", { now: NOW });
    expect(inv.cancelQueuedReminders).not.toHaveBeenCalled();
  });

  it("a failed cancel never undoes the pause", async () => {
    db.poolProfile.findUnique.mockResolvedValue({ id: "p1", status: "active", pausedReason: null, pausedAt: null });
    inv.cancelQueuedReminders.mockRejectedValueOnce(new Error("db"));
    expect(await applyManageAction("u1", "pause", { now: NOW })).toEqual({ ok: true });
  });
});
