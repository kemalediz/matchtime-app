/**
 * My invitations lists an open club invitation unless he is already in that
 * club's WhatsApp group (`inClubGroup`), not merely a member of the club
 * (Kemal, 8 Dec 2026). Liam, Sutton FC, 9 Dec 2026: an ordinary member never
 * seen in the group got an open after-game invitation at 09:00 and his link
 * showed "No club invitations right now".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  poolProfile: { findUnique: vi.fn() },
  membership: { findFirst: vi.fn(), findMany: vi.fn() },
  clubInvitation: { findMany: vi.fn() },
  poolOffer: { findMany: vi.fn() },
  organisation: { findUnique: vi.fn() },
}));
vi.mock("../../db", () => ({ db }));
vi.mock("../guest-report-loader", () => ({ loadGuestFacts: vi.fn(async () => ({ games: [], people: [] })) }));
vi.mock("../guest-report", () => ({ buildGuestPlayers: vi.fn(() => ({ cards: {} })) }));
vi.mock("../offer-facts", () => ({ loadMatchOfferFacts: vi.fn(async () => null) }));

import { loadMyInvitations } from "../my-invitations";

const NOW = new Date("2026-12-09T10:00:00Z");
const SEEN = new Date("2026-12-01T18:00:00Z");

const invitation = { id: "inv1", orgId: "sutton", matchId: "m1", playerYesAt: null, origin: "guest-after-game" };

beforeEach(() => {
  vi.clearAllMocks();
  db.poolProfile.findUnique.mockResolvedValue({ language: "en" });
  db.clubInvitation.findMany.mockResolvedValue([invitation]);
  db.poolOffer.findMany.mockResolvedValue([]);
  db.organisation.findUnique.mockResolvedValue({ name: "Sutton FC" });
});

describe("My invitations: hidden only when he is in the club's group", () => {
  it("Liam: an ordinary member never seen in the group still sees his open after-game invitation", async () => {
    db.membership.findMany.mockResolvedValue([{ orgId: "sutton", leftAt: null, lastSeenInGroupAt: null }]);
    const view = await loadMyInvitations("liam", NOW);
    expect(view.invitations.map((i) => i.id)).toEqual(["inv1"]);
    expect(view.invitations[0]).toMatchObject({ club: "Sutton FC", state: "waiting-him", canSayLater: true });
  });

  it("a member seen in the club's group: hidden", async () => {
    db.membership.findMany.mockResolvedValue([{ orgId: "sutton", leftAt: null, lastSeenInGroupAt: SEEN }]);
    expect((await loadMyInvitations("u1", NOW)).invitations).toEqual([]);
  });

  it("left the club (even if once seen in the group): listed", async () => {
    db.membership.findMany.mockResolvedValue([{ orgId: "sutton", leftAt: SEEN, lastSeenInGroupAt: SEEN }]);
    expect((await loadMyInvitations("u1", NOW)).invitations.map((i) => i.id)).toEqual(["inv1"]);
  });

  it("no membership at all: listed", async () => {
    db.membership.findMany.mockResolvedValue([]);
    expect((await loadMyInvitations("u1", NOW)).invitations.map((i) => i.id)).toEqual(["inv1"]);
  });

  it("reads the group sighting from the database (the gate needs lastSeenInGroupAt)", async () => {
    db.membership.findMany.mockResolvedValue([]);
    await loadMyInvitations("u1", NOW);
    const select = db.membership.findMany.mock.calls[0][0].select;
    expect(select).toMatchObject({ orgId: true, leftAt: true, lastSeenInGroupAt: true });
  });
});
