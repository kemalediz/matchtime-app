/**
 * BLOCK BOOKINGS: A REFUSAL IS RETURNED, NOT THROWN (2026-12-04).
 *
 * The new-block form and the per-block buttons toasted `err.message`,
 * which a production build replaces with "An error occurred in the Server
 * Components render" (lib/action-result.ts). A refusal the organiser can
 * meet (dates that hold no game, a cost below zero, nothing ticked) now
 * comes back as `{ ok: false, error }`, before anything is written. Not
 * signed in, not an admin, matches of two clubs: still thrown.
 *
 * auth / db / org / next-cache are mocked: no live DB, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const requireOrgAdmin = vi.hoisted(() => vi.fn());
const m = vi.hoisted(() => ({
  transaction: vi.fn(),
  matchFindMany: vi.fn(),
  matchUpdateMany: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/match-cancel-guests", () => ({ tellGuestsGameOff: vi.fn(), tellGuestsGameBackOn: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    activity: {
      findUnique: vi.fn(async () => ({
        id: "act-1",
        orgId: "org-a",
        name: "Tuesday 7s",
        venue: "Goals",
        dayOfWeek: 2,
        time: "20:00",
        deadlineHours: 5,
        sport: { playersPerTeam: 7 },
      })),
    },
    match: { findMany: m.matchFindMany, updateMany: m.matchUpdateMany },
    organisation: { findUnique: vi.fn(async () => ({ language: "en", squadMode: "weekly" })) },
    botJob: { create: vi.fn() },
    $transaction: m.transaction,
  },
}));

import { bulkCancelMatches, bulkRestoreMatches, createBlockBooking, previewBlockBooking } from "../block-bookings";

const BLOCK = { activityId: "act-1", startDate: "2027-01-05", count: 3 };

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u-admin" } });
  requireOrgAdmin.mockResolvedValue(undefined);
  m.matchFindMany.mockResolvedValue([]);
  m.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      blockBooking: { create: vi.fn(async () => ({ id: "blk-1" })) },
      match: { createMany: vi.fn(), updateMany: vi.fn() },
    }),
  );
});

describe("previewBlockBooking / createBlockBooking", () => {
  it("a preview comes back with ok: true and its rows", async () => {
    const res = await previewBlockBooking(BLOCK);
    expect(res.ok).toBe(true);
    expect((res as { rows: unknown[] }).rows).toHaveLength(3);
  });

  it("a create comes back with ok: true and its counts", async () => {
    await expect(createBlockBooking(BLOCK)).resolves.toEqual({ ok: true, blockBookingId: "blk-1", created: 3, adopted: 0 });
  });

  it("an end date before the start is a refusal, and nothing is written", async () => {
    const input = { activityId: "act-1", startDate: "2027-01-05", endDate: "2027-01-01" };
    await expect(previewBlockBooking(input)).resolves.toEqual({ ok: false, error: "endDate is before startDate" });
    await expect(createBlockBooking(input)).resolves.toEqual({ ok: false, error: "endDate is before startDate" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("a range holding no game day is a refusal", async () => {
    // Tuesday games; Wednesday 6th to Sunday 10th holds no Tuesday.
    const input = { activityId: "act-1", startDate: "2027-01-06", endDate: "2027-01-10" };
    await expect(createBlockBooking(input)).resolves.toEqual({ ok: false, error: "No matches fall inside that date range" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("a cost below zero is a refusal, and nothing is written", async () => {
    await expect(createBlockBooking({ ...BLOCK, costPerMatch: -5 })).resolves.toEqual({
      ok: false,
      error: "costPerMatch must be a non-negative number",
    });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("not signed in is still thrown", async () => {
    auth.mockResolvedValue(null);
    await expect(createBlockBooking(BLOCK)).rejects.toThrow("Not authenticated");
  });
});

describe("bulkCancelMatches / bulkRestoreMatches", () => {
  it("nothing ticked is a refusal, before anything is read", async () => {
    await expect(bulkCancelMatches({ matchIds: [] })).resolves.toEqual({ ok: false, error: "No matches selected" });
    await expect(bulkRestoreMatches({ matchIds: [] })).resolves.toEqual({ ok: false, error: "No matches selected" });
    expect(m.matchFindMany).not.toHaveBeenCalled();
    expect(m.matchUpdateMany).not.toHaveBeenCalled();
  });

  it("a cancel comes back with ok: true and its counts", async () => {
    m.matchFindMany.mockResolvedValue([
      { id: "m1", date: new Date("2030-01-01T20:00:00Z"), status: "UPCOMING", isHistorical: false, activity: { orgId: "org-a", name: "Tuesday 7s" } },
    ]);
    await expect(bulkCancelMatches({ matchIds: ["m1"] })).resolves.toEqual({ ok: true, cancelled: 1, skipped: 0, announced: false });
  });

  it("a restore comes back with ok: true and its counts", async () => {
    m.matchFindMany.mockResolvedValue([
      {
        id: "m1",
        date: new Date("2030-01-01T20:00:00Z"),
        status: "CANCELLED",
        isHistorical: false,
        activity: { orgId: "org-a", org: { squadMode: "weekly" } },
      },
    ]);
    await expect(bulkRestoreMatches({ matchIds: ["m1"] })).resolves.toEqual({ ok: true, restored: 1, skipped: 0 });
  });

  it("matches of two clubs are still thrown (no page offers that)", async () => {
    m.matchFindMany.mockResolvedValue([
      { id: "m1", date: new Date("2030-01-01"), status: "UPCOMING", isHistorical: false, activity: { orgId: "org-a", name: "A" } },
      { id: "m2", date: new Date("2030-01-01"), status: "UPCOMING", isHistorical: false, activity: { orgId: "org-b", name: "B" } },
    ]);
    await expect(bulkCancelMatches({ matchIds: ["m1", "m2"] })).rejects.toThrow("Matches span multiple organisations");
    expect(m.matchUpdateMany).not.toHaveBeenCalled();
  });
});
