/**
 * His own DM asking for a game (T606): the I/O adapter `dm-games.ts`. Which
 * games are looked at, that his row is judged by the rounds' own loader
 * and rules, and which answer goes: offers, a club asked first, or his
 * settings. The choice itself is `dm-games-rules.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KM_PER_MILE } from "../../club-discovery-rules";

const dbMock = vi.hoisted(() => ({
  sentNotification: { create: vi.fn() },
  poolProfile: { findUnique: vi.fn() },
  match: { findMany: vi.fn() },
  poolAsk: { findFirst: vi.fn() },
  poolPlayerRequest: { findUnique: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("../../db", () => ({ db: dbMock }));
const queue = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => queue);
vi.mock("../links", () => ({ buildPoolManageLink: async () => "https://m/r/manage" }));
const cands = vi.hoisted(() => ({ findPoolCandidates: vi.fn() }));
vi.mock("../candidates", () => cands);
const round = vi.hoisted(() => ({ placesOpenOf: vi.fn(), poolAskCutoffOf: vi.fn() }));
vi.mock("../round", () => round);
const pr = vi.hoisted(() => ({ offerGamesToPlayer: vi.fn(), requestGameFromClub: vi.fn() }));
vi.mock("../player-request", () => pr);

import { answerDmGames } from "../dm-games";
import type { PoolCandidateRow, PoolMatchContext } from "../matching-rules";

const NOW = new Date("2026-12-12T19:41:00Z");
const KICKOFF = new Date("2026-12-15T21:30:00Z");
const VENUE = { lat: 51.3618, lng: -0.1945 };
const north = (miles: number) => ({ lat: VENUE.lat + (miles * KM_PER_MILE) / ((6371 * Math.PI) / 180), lng: VENUE.lng });
const ON = { MT_POOL_OPEN: "1", POOL_NEAR_MISS_ENABLED: "1" };

const ctx = (matchId: string): PoolMatchContext => ({
  matchId,
  orgId: "sutton",
  kickoff: KICKOFF,
  durationMins: 60,
  matchStatus: "UPCOMING",
  isHistorical: false,
  venue: VENUE,
  sport: { sport: "football", format: 7 },
  levels: null,
  poolOpen: true,
});
const row = (miles: number): PoolCandidateRow =>
  ({
    userId: "adam",
    status: "active",
    consentAt: NOW,
    hasPhone: true,
    maxMiles: 1,
    area: north(miles),
    sports: [{ sport: "football", formats: [], level: null }],
    availability: [{ day: 2, fromMin: 20 * 60, toMin: 24 * 60 }],
    isClubMember: false,
    onThisMatch: false,
    blocked: false,
    alreadyOffered: false,
    busyGames: [],
    ledger: [],
    record: { played: 0, missed: 0 },
    lastGameAt: null,
  }) as unknown as PoolCandidateRow;

const profile = { areaLat: north(0.5).lat, areaLng: north(0.5).lng, areaDistrict: "SM1", town: "Sutton", maxMiles: 1, staffTest: false, availability: [], sports: [{ sport: "football", otherName: null, formats: [7], level: null, levelText: null }] };
const match = (id: string) => ({ id, date: KICKOFF, activity: { orgId: "sutton", org: { featurePlayerPool: true } } });
const ask = { userId: "adam", phone: "447700900111", lang: "en" as const, now: NOW, env: ON };

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.sentNotification.create.mockResolvedValue({});
  dbMock.poolProfile.findUnique.mockResolvedValue(profile);
  dbMock.match.findMany.mockResolvedValue([match("m1")]);
  dbMock.poolAsk.findFirst.mockResolvedValue(null);
  dbMock.poolPlayerRequest.findUnique.mockResolvedValue(null);
  dbMock.poolPlayerRequest.findFirst.mockResolvedValue(null);
  cands.findPoolCandidates.mockImplementation(async (matchId: string) => ({ ctx: ctx(matchId), selection: { gate: null, eligible: [], excluded: {} }, rows: [row(0.5)] }));
  round.placesOpenOf.mockResolvedValue(2);
  round.poolAskCutoffOf.mockResolvedValue(new Date(KICKOFF.getTime() - 3 * 3600_000));
  pr.offerGamesToPlayer.mockResolvedValue(1);
  pr.requestGameFromClub.mockResolvedValue(true);
});

describe("answerDmGames", () => {
  it("the club asked the player list: offered at once", async () => {
    dbMock.poolAsk.findFirst.mockResolvedValue({ id: "club-ask" });
    expect(await answerDmGames(ask)).toBe("pool-dm-games");
    // ON the club's own ask, so its places cap his offer with the round's.
    expect(pr.offerGamesToPlayer.mock.calls[0][1]).toEqual([expect.objectContaining({ matchId: "m1", orgId: "sutton", reach: "own", approvedByUserId: null, clubAskId: "club-ask" })]);
    expect(pr.requestGameFromClub).not.toHaveBeenCalled();
    // His row only, through the rounds' own loader; the club's own asks only.
    expect(cands.findPoolCandidates).toHaveBeenCalledWith("m1", { now: NOW, env: ON, userId: "adam" });
    expect(dbMock.poolAsk.findFirst.mock.calls[0][0].where).toMatchObject({ status: "open", via: { not: "player" } });
  });

  it("the club has not asked: its organisers are asked first, no offer", async () => {
    expect(await answerDmGames(ask)).toBe("pool-dm-asked-club");
    expect(pr.requestGameFromClub.mock.calls[0][1]).toMatchObject({ matchId: "m1", clubAsked: false, request: null });
    expect(pr.offerGamesToPlayer).not.toHaveBeenCalled();
  });

  it("beyond his limit, within the hard limit, near-miss on: a further game; off: nothing", async () => {
    cands.findPoolCandidates.mockImplementation(async (matchId: string) => ({ ctx: ctx(matchId), selection: { gate: null, eligible: [], excluded: {} }, rows: [row(1.3)] }));
    dbMock.poolAsk.findFirst.mockResolvedValue({ id: "club-ask" });
    await answerDmGames(ask);
    expect(pr.offerGamesToPlayer.mock.calls[0][1][0].reach).toBe("further");
    vi.clearAllMocks();
    dbMock.sentNotification.create.mockResolvedValue({});
    dbMock.poolProfile.findUnique.mockResolvedValue(profile);
    dbMock.match.findMany.mockResolvedValue([match("m1")]);
    expect(await answerDmGames({ ...ask, env: { MT_POOL_OPEN: "1" } })).toBe("pool-dm-nothing");
    expect(pr.offerGamesToPlayer).not.toHaveBeenCalled();
  });

  it("a full game, or past the club's cut-off: not offered; nothing open: his settings and his link", async () => {
    round.placesOpenOf.mockResolvedValue(0);
    expect(await answerDmGames(ask)).toBe("pool-dm-nothing");
    const text = queue.queuePlatformDm.mock.calls[0][0].text as string;
    expect(text).toContain("Nothing near you needs players right now.");
    expect(text).toContain("around *SM1*");
    expect(text).toContain("https://m/r/manage");
  });

  it("the club said no to him for this game: not asked again", async () => {
    dbMock.poolPlayerRequest.findUnique.mockResolvedValue({ status: "declined" });
    expect(await answerDmGames(ask)).toBe("pool-dm-nothing");
    expect(pr.requestGameFromClub).not.toHaveBeenCalled();
  });

  it("the club said no to him in the last 14 days, for another game: not asked again (no weekly re-asking)", async () => {
    dbMock.poolPlayerRequest.findFirst.mockResolvedValue({ id: "old" });
    expect(await answerDmGames(ask)).toBe("pool-dm-nothing");
    expect(pr.requestGameFromClub).not.toHaveBeenCalled();
    const where = dbMock.poolPlayerRequest.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: "adam", orgId: "sutton", status: "declined", decidedAt: { gte: new Date(NOW.getTime() - 14 * 86_400_000) } });
  });

  it("a club's old no does not stop an offer when that club asks the player list itself", async () => {
    dbMock.poolPlayerRequest.findFirst.mockResolvedValue({ id: "old" });
    dbMock.poolAsk.findFirst.mockResolvedValue({ id: "club-ask" });
    expect(await answerDmGames(ask)).toBe("pool-dm-games");
  });

  it("rate-limited: past today's answers, nothing at all", async () => {
    dbMock.sentNotification.create.mockRejectedValue(new Error("dup"));
    expect(await answerDmGames(ask)).toBeNull();
    expect(dbMock.match.findMany).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("only live games of pool-open, awake clubs within reach of his area are looked at", async () => {
    await answerDmGames(ask);
    const where = dbMock.match.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ status: { in: ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] }, isHistorical: false, activity: { org: { featurePlayerPool: true, dormantAt: null } } });
    expect(where.date.gt).toEqual(NOW);
  });
});
