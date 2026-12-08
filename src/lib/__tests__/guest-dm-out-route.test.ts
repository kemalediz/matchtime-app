/**
 * DOES A GUEST'S DM "OUT" REACH THIS MATCH? (review of af4b312f, 8 Dec 2026)
 *
 * A guest's DMs end with "Can't make it after all? Reply OUT here." only
 * when the DM path would really take that OUT to this match. Traced in
 * inbound-dm.ts, in order:
 *   - an open bench offer, a maybe follow-up or a roster check-in on another
 *     match takes a DM OUT before any guest reader: no OUT line;
 *   - an organiser's guest with no club of his own: `handleGuestCardDms`,
 *     his soonest live game placed by an organiser;
 *   - a partner guest: `handleGuestDmOut`, his live partner guest place
 *     (taken while it is his only one);
 *   - a pool guest (an offer or a friend link) with no club of his own: the
 *     pool reply reader (`answerPoolOfferReply`), which needs his profile,
 *     and only when no organiser has placed him anywhere (that reader runs
 *     first);
 *   - anyone else, a member of the club or a guest who is also a member
 *     elsewhere: `findDmRegistrationTarget`, his soonest game across his
 *     own clubs. Not this match: no OUT line.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  membership: { findMany: vi.fn(), count: vi.fn() },
  attendance: { findUnique: vi.fn(), count: vi.fn() },
  match: { findUnique: vi.fn() },
  guestPlace: { findUnique: vi.fn() },
  poolProfile: { count: vi.fn() },
  tentativeAvailability: { count: vi.fn() },
  rosterSurveyDM: { count: vi.fn() },
}));
vi.mock("../db", () => ({ db: dbMock }));
const games = vi.hoisted(() => ({ liveGuestGames: vi.fn() }));
vi.mock("../guest-card/guest-dm", () => games);

import { dmOutReachesGuestMatch, livePartnerGuestPlaces, ROSTER_SURVEY_DM_MAX_AGE_MS } from "../guest-dm-out-route";

const NOW = new Date("2026-12-08T12:00:00Z");
const KICKOFF = new Date("2026-12-08T21:30:00Z");

type Mem = { orgId: string; guestFromOrgId: string | null; guestMatchId: string };
/** His live guest rows: the first read (any guest row) and the partner lister's read. */
function guestRows(rows: Mem[]) {
  dbMock.membership.findMany.mockImplementation(({ where }: { where: { guestFromOrgId?: unknown } }) =>
    Promise.resolve(where.guestFromOrgId ? rows.filter((r) => r.guestFromOrgId) : rows),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.attendance.findUnique.mockResolvedValue({ status: "CONFIRMED" });
  dbMock.attendance.count.mockResolvedValue(0);
  dbMock.tentativeAvailability.count.mockResolvedValue(0);
  dbMock.rosterSurveyDM.count.mockResolvedValue(0);
  dbMock.match.findUnique.mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve({ id: where.id, date: KICKOFF, status: "UPCOMING" }));
  dbMock.membership.count.mockResolvedValue(0);
  dbMock.poolProfile.count.mockResolvedValue(1);
  games.liveGuestGames.mockResolvedValue([]);
});

describe("a partner guest", () => {
  it("his only live partner place is this match: OUT reaches it", async () => {
    guestRows([{ orgId: "sutton", guestFromOrgId: "fnf", guestMatchId: "m1" }]);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(true);
  });

  it("a second live partner place elsewhere: which one handleGuestDmOut takes is not fixed, so no OUT line", async () => {
    guestRows([
      { orgId: "sutton", guestFromOrgId: "fnf", guestMatchId: "m1" },
      { orgId: "merton", guestFromOrgId: "fnf", guestMatchId: "m2" },
    ]);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(false);
  });
});

describe("not a live guest of this match", () => {
  it("a member of both clubs (the first-come path's asGuest false): no OUT line", async () => {
    guestRows([{ orgId: "merton", guestFromOrgId: "fnf", guestMatchId: "m2" }]);
    expect(await dmOutReachesGuestMatch("ali", "m1", NOW)).toBe(false);
    // His live guest rows are read by the guest definition (guestMatchId set), live only.
    expect(dbMock.membership.findMany.mock.calls[0][0].where).toEqual({ userId: "ali", leftAt: null, guestMatchId: { not: null } });
  });
});

describe("a pool guest (no home club)", () => {
  beforeEach(() => guestRows([{ orgId: "sutton", guestFromOrgId: null, guestMatchId: "m1" }]));

  it("a member of another club: his DM OUT goes to his own club's soonest game, so no OUT line", async () => {
    dbMock.membership.count.mockResolvedValue(1);
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: "o1", friendLinkId: null });
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
  });

  it("from a pool offer, no club, a pool profile: the pool reply reader takes it", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: "o1", friendLinkId: null });
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(true);
  });

  it("review of 9a2d2a29 (2): a pool place here and an organiser's guest place on another game: the guest-card reader runs first and would take his OUT there, so no line", async () => {
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: "o1", friendLinkId: null });
    games.liveGuestGames.mockResolvedValue([{ orgId: "merton", matchId: "m2", kickoff: KICKOFF, byOrganiser: true }]);
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
    dbMock.guestPlace.findUnique.mockResolvedValue({ poolOfferId: null, friendLinkId: "f1" });
    expect(await dmOutReachesGuestMatch("cem", "m1", NOW)).toBe(false);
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

describe("review of 9a2d2a29 (3): a reader earlier in inbound-dm.ts would take his DM OUT", () => {
  beforeEach(() => guestRows([{ orgId: "sutton", guestFromOrgId: "fnf", guestMatchId: "m1" }]));

  it("an open roster check-in DM of the last 14 days (the survey reader, `if (!dm)`)", async () => {
    dbMock.rosterSurveyDM.count.mockResolvedValue(1);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(false);
    expect(dbMock.rosterSurveyDM.count).toHaveBeenCalledWith({
      where: { userId: "sidney", survey: { status: "open", createdAt: { gte: new Date(NOW.getTime() - ROSTER_SURVEY_DM_MAX_AGE_MS) } } },
    });
  });

  it("an open maybe follow-up on another live match", async () => {
    dbMock.tentativeAvailability.count.mockResolvedValue(1);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(false);
    expect(dbMock.tentativeAvailability.count.mock.calls[0][0].where).toMatchObject({ userId: "sidney", resolvedAt: null, matchId: { not: "m1" } });
  });

  it("he is on another match's bench with a place on offer (the bench confirmation reader)", async () => {
    dbMock.attendance.count.mockResolvedValue(1);
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(false);
    expect(dbMock.attendance.count.mock.calls[0][0].where).toMatchObject({ userId: "sidney", status: "BENCH", matchId: { not: "m1" } });
  });

  it("none of them: the guest reader takes it", async () => {
    expect(await dmOutReachesGuestMatch("sidney", "m1", NOW)).toBe(true);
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
