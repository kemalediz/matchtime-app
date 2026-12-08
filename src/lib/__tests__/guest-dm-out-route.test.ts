/**
 * DOES A GUEST'S DM "OUT" REACH THIS MATCH? (review of af4b312f, 8 Dec 2026)
 *
 * A guest's DMs end with "Can't make it after all? Reply OUT here." only
 * when the DM path would really take that OUT to this match. Traced in
 * inbound-dm.ts, in order:
 *   - an organiser's guest with no club of his own: `handleGuestCardDms`,
 *     his soonest live game placed by an organiser;
 *   - a partner guest: `handleGuestDmOut`, his live partner guest place
 *     (taken while it is his only one);
 *   - a pool guest (an offer or a friend link) with no club of his own: the
 *     pool reply reader (`answerPoolOfferReply`), which needs his profile;
 *   - anyone else, a member of the club or a guest who is also a member
 *     elsewhere: `findDmRegistrationTarget`, his soonest game across his
 *     own clubs. Not this match: no OUT line.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  membership: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  attendance: { findUnique: vi.fn() },
  match: { findUnique: vi.fn() },
  guestPlace: { findUnique: vi.fn() },
  poolProfile: { count: vi.fn() },
}));
vi.mock("../db", () => ({ db: dbMock }));
const games = vi.hoisted(() => ({ liveGuestGames: vi.fn() }));
vi.mock("../guest-card/guest-dm", () => games);

import { dmOutReachesGuestMatch, livePartnerGuestPlaces } from "../guest-dm-out-route";

const NOW = new Date("2026-12-08T12:00:00Z");
const KICKOFF = new Date("2026-12-08T21:30:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.attendance.findUnique.mockResolvedValue({ status: "CONFIRMED" });
  dbMock.match.findUnique.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve({ id: where.id, date: KICKOFF, status: "UPCOMING" }));
  dbMock.membership.count.mockResolvedValue(0);
  dbMock.poolProfile.count.mockResolvedValue(1);
  games.liveGuestGames.mockResolvedValue([]);
});

describe("a partner guest", () => {
  it("his only live partner place is this match: OUT reaches it", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ orgId: "sutton", guestFromOrgId: "fnf" });
    dbMock.membership.findMany.mockResolvedValue([{ orgId: "sutton", guestFromOrgId: "fnf", guestMatchId: "m1" }]);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(true);
  });

  it("a second live partner place elsewhere: which one handleGuestDmOut takes is not fixed, so no OUT line", async () => {
    dbMock.membership.findFirst.mockResolvedValue({ orgId: "sutton", guestFromOrgId: "fnf" });
    dbMock.membership.findMany.mockResolvedValue([
      { orgId: "sutton", guestFromOrgId: "fnf", guestMatchId: "m1" },
      { orgId: "merton", guestFromOrgId: "fnf", guestMatchId: "m2" },
    ]);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(false);
  });
});

describe("not a live guest of this match", () => {
  it("a member of both clubs (the first-come path's asGuest false): no OUT line", async () => {
    dbMock.membership.findFirst.mockResolvedValue(null);
    expect(await dmOutReachesGuestMatch("ali", "m1", NOW)).toBe(false);
    // His guest row is read for THIS match, live only.
    expect(dbMock.membership.findFirst.mock.calls[0][0].where).toEqual({ userId: "ali", leftAt: null, guestMatchId: "m1" });
  });
});

describe("a pool guest (no home club)", () => {
  beforeEach(() => dbMock.membership.findFirst.mockResolvedValue({ orgId: "sutton", guestFromOrgId: null }));

  it("a member of another club: his DM OUT goes to his own club's soonest game, so no OUT line", async () => {
    dbMock.membership.count.mockResolvedValue(1);
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: "o1", friendLinkId: null });
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
  });

  it("from a pool offer, no club, a pool profile: the pool reply reader takes it", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: "o1", friendLinkId: null });
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(true);
  });

  it("from a friend link with no pool profile: nothing reads his OUT, no line", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: null, friendLinkId: "f1" });
    dbMock.poolProfile.count.mockResolvedValue(0);
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
  });

  it("an organiser's guest: only when this is his soonest organiser-placed game", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: null, friendLinkId: null });
    games.liveGuestGames.mockResolvedValue([
      { orgId: "sutton", matchId: "m1", kickoff: KICKOFF, byOrganiser: true },
      { orgId: "merton", matchId: "m2", kickoff: new Date("2026-12-09T20:00:00Z"), byOrganiser: true },
    ]);
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(true);
    expect(await dmOutReachesGuestMatch("cem", "m2", NOW)).toBe(false);
  });

  it("no guest place row: no line", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue(null);
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
  });
});

describe("livePartnerGuestPlaces: the places handleGuestDmOut reads", () => {
  it("skips a dropped row and a game that is over", async () => {
    dbMock.membership.findMany.mockResolvedValue([
      { orgId: "a", guestFromOrgId: "fnf", guestMatchId: "m1" },
      { orgId: "b", guestFromOrgId: "fnf", guestMatchId: "m2" },
      { orgId: "c", guestFromOrgId: "fnf", guestMatchId: "m3" },
    ]);
    dbMock.attendance.findUnique.mockImplementation(({ where }: { where: { matchId_userId: { matchId: string } } }) =>
      Promise.resolve({ status: where.matchId_userId.matchId === "m2" ? "DROPPED" : "BENCH" }),
    );
    dbMock.match.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, date: KICKOFF, status: where.id === "m3" ? "COMPLETED" : "UPCOMING" }),
    );
    const places = await livePartnerGuestPlaces("sidney");
    expect(places.map((p) => p.matchId)).toEqual(["m1"]);
  });
});
