/**
 * INCIDENT 30 NOV 2026 (Monday night vets): the partner sweep retired the
 * asking club's guests BEFORE it closed the asks. For a CANCELLED match
 * `retirePastGuests` sets `leftAt` at once, so `standDownVolunteers` (run
 * by the close) no longer saw them as this ask's own guests and told
 * nobody: Selim's Vets membership got `leftAt` 14:41:13.297, the same
 * instant as the ask's `closedAt`, and no DM was queued. The asks close
 * first now; the retiring follows.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  organisation: { findUnique: vi.fn() },
  attendance: { count: vi.fn() },
  partnerAsk: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  botJob: { create: vi.fn() },
  match: { findUnique: vi.fn() },
  $executeRaw: vi.fn(),
}));
vi.mock("../db", () => ({ db: dbMock }));
const guest = vi.hoisted(() => ({ retirePastGuests: vi.fn(), standDownVolunteers: vi.fn(), tellGuestsMoved: vi.fn() }));
vi.mock("../partner-guest", () => guest);
vi.mock("../admin-channel", () => ({ sendAdminNotice: vi.fn() }));
vi.mock("../club-partnership", () => ({ loadPartnerAskSettings: vi.fn().mockResolvedValue({ cutoffHours: 4 }) }));
vi.mock("../partner-ask-round", () => ({ loadRoundFill: vi.fn().mockResolvedValue({ placed: 1, wanted: 1 }) }));

import { sweepPartnerAsks } from "../partner-ask";

const KICKOFF = new Date("2026-11-30T20:15:00Z");
const NOW = new Date("2026-11-30T14:41:13Z");

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.partnerAsk.findMany.mockResolvedValue([
    {
      id: "ask1",
      roundId: null,
      matchId: "m1",
      places: 1,
      status: "posted",
      postBy: new Date(KICKOFF.getTime() - 4 * 3600_000),
      closesAt: KICKOFF,
      postedAt: new Date("2026-11-28T21:55:20Z"),
      postWaMessageId: "wa1",
      postJobId: "job1",
      askerOrgId: "vets",
      volunteerUserIds: ["selim"],
      pickedUserIds: [],
      partnership: { status: "active" },
      match: { id: "m1", date: KICKOFF, status: "CANCELLED" },
    },
  ]);
  dbMock.partnerAsk.updateMany.mockResolvedValue({ count: 1 });
  dbMock.partnerAsk.findUnique.mockResolvedValue(null);
  dbMock.attendance.count.mockResolvedValue(0);
  dbMock.organisation.findUnique.mockResolvedValue({ openSquad: false });
  guest.retirePastGuests.mockResolvedValue(1);
  guest.standDownVolunteers.mockResolvedValue({ thanked: 1, picked: 0 });
});

describe("sweepPartnerAsks: a cancelled match", () => {
  it("closes the ask and stands its volunteers down BEFORE retiring the club's guests", async () => {
    expect(await sweepPartnerAsks("vets", NOW)).toEqual({ closed: 1 });
    expect(guest.standDownVolunteers).toHaveBeenCalledWith("ask1", "match-cancelled", NOW);
    expect(guest.retirePastGuests).toHaveBeenCalledWith("vets", NOW);
    expect(guest.standDownVolunteers.mock.invocationCallOrder[0]).toBeLessThan(guest.retirePastGuests.mock.invocationCallOrder[0]);
  });

  it("guests are still retired when reading the asks fails", async () => {
    dbMock.partnerAsk.findMany.mockRejectedValue(new Error("db down"));
    await sweepPartnerAsks("vets", NOW);
    expect(guest.retirePastGuests).toHaveBeenCalledWith("vets", NOW);
  });
});
