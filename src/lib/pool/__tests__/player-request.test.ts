/**
 * A player-list member's own request for a game (Kemal, 14 Dec 2026, 10:58,
 * T606): the I/O adapter. Offers go on a 'player' ask of their own, in ONE
 * DM; a club that has not asked is asked first; the organiser's yes makes
 * the offer, a no or no answer by the cut-off tells him kindly.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => {
  const m = {
    poolOffer: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    poolAsk: { create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
    attendance: { findFirst: vi.fn() },
    $executeRaw: vi.fn(),
    platformJob: { findUnique: vi.fn() },
    poolProfile: { findUnique: vi.fn() },
    poolPlayerRequest: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    organisation: { findUnique: vi.fn() },
    match: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  m.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(m));
  return m;
});
vi.mock("../../db", () => ({ db: dbMock }));
const queue = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../../platform-jobs", () => queue);
const admin = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));
vi.mock("../../admin-channel", () => admin);
vi.mock("../links", () => ({ buildPoolManageLink: async () => "https://m/r/manage" }));
const free = vi.hoisted(() => ({ firstGameFreeUserIds: vi.fn() }));
vi.mock("../../first-game-free", () => free);
const round = vi.hoisted(() => ({ placesOpenOf: vi.fn(), poolAskCutoffOf: vi.fn() }));
vi.mock("../round", () => round);
const cands = vi.hoisted(() => ({ findPoolCandidates: vi.fn() }));
vi.mock("../candidates", () => cands);
const KICKOFF = new Date("2026-12-15T21:30:00Z");
vi.mock("../offer-facts", () => ({
  loadMatchOfferFacts: async () => ({
    club: "Sutton Football Club",
    sport: "football",
    format: 7,
    kickoff: KICKOFF,
    durationMins: 60,
    venueName: "Goals North Cheam",
    address: "Goals, London Rd, Sutton SM3 9BY",
    mapUrl: null,
    playStyle: null,
    members: 30,
    gamesLast8Weeks: 8,
    fee: null,
    orgId: "sutton",
    language: "en",
  }),
}));

import {
  answerPlayerRequest,
  expirePlayerRequests,
  listedOffersOf,
  offerGamesToPlayer,
  playerRequestPath,
  requestGameFromClub,
} from "../player-request";

const NOW = new Date("2026-12-14T11:00:00Z");
// His row as the rounds' own loader would give it: a fit for the game.
const VENUE = { lat: 51.3618, lng: -0.1945 };
const fitFor = (matchId: string, miles: number, over: Record<string, unknown> = {}) => ({
  ctx: { matchId, orgId: "sutton", kickoff: KICKOFF, durationMins: 60, matchStatus: "UPCOMING", isHistorical: false, venue: VENUE, sport: { sport: "football", format: 7 }, levels: null, poolOpen: true },
  selection: { gate: null, eligible: [], excluded: {} },
  rows: [
    {
      userId: "adam",
      status: "active",
      consentAt: NOW,
      hasPhone: true,
      maxMiles: 1,
      area: { lat: VENUE.lat + (miles * 1.609344) / ((6371 * Math.PI) / 180), lng: VENUE.lng },
      sports: [{ sport: "football", formats: [], level: null }],
      availability: [{ day: 2, fromMin: 0, toMin: 24 * 60 }],
      isClubMember: false,
      onThisMatch: false,
      blocked: false,
      alreadyOffered: false,
      busyGames: [],
      record: { played: 0, missed: 0 },
      lastGameAt: null,
      ledger: [],
      ...over,
    },
  ],
});
const ADAM = { userId: "adam", phone: "447700900111", lang: "en" as const, maxMiles: 1, staffTest: false };
const texts = () => queue.queuePlatformDm.mock.calls.map((c) => c[0].text as string);
const ON = { MT_POOL_OPEN: "1" };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET ||= "test-secret-for-player-request";
  dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMock));
  dbMock.match.findUnique.mockResolvedValue({ date: KICKOFF });
  dbMock.poolOffer.findUnique.mockResolvedValue(null);
  let n = 0;
  dbMock.poolAsk.create.mockImplementation(async () => ({ id: `ask-${++n}` }));
  let o = 0;
  dbMock.poolOffer.create.mockImplementation(async () => ({ id: `offer-${++o}` }));
  dbMock.poolOffer.updateMany.mockResolvedValue({ count: 1 });
  free.firstGameFreeUserIds.mockResolvedValue(new Set());
  round.placesOpenOf.mockResolvedValue(2);
  dbMock.poolAsk.findUnique.mockResolvedValue({ status: "open", matchId: "m1", orgId: "sutton", via: "page" });
  dbMock.poolAsk.findFirst.mockResolvedValue(null);
  dbMock.poolOffer.findFirst.mockResolvedValue(null);
  dbMock.attendance.findFirst.mockResolvedValue(null);
  cands.findPoolCandidates.mockResolvedValue(fitFor("m1", 0.8));
  round.poolAskCutoffOf.mockResolvedValue(new Date(KICKOFF.getTime() - 3 * 3600_000));
  queue.queuePlatformDm.mockResolvedValue({ id: "job-1", channel: "baileys" });
  admin.sendAdminNotice.mockResolvedValue({ channel: "dm", queued: 1 });
});

describe("listedOffersOf", () => {
  it("a numbered list's offers in order; anything else, none", () => {
    expect(listedOffersOf("dm-games:a,b,c")).toEqual(["a", "b", "c"]);
    expect(listedOffersOf("offer-1")).toEqual([]);
    expect(listedOffersOf(null)).toEqual([]);
  });
});

describe("offerGamesToPlayer: real offers on asks of their own, one DM", () => {
  const game = (matchId: string, reach: "own" | "further" = "own") => ({ matchId, orgId: "sutton", distanceMiles: reach === "own" ? 0.8 : 1.3, reach, approvedByUserId: null, clubAskId: null });

  it("one game in range: a 'player' ask of one place, a wave-1 offer, the card with its tap link", async () => {
    expect(await offerGamesToPlayer(ADAM, [game("m1")], NOW)).toBe(1);
    expect(dbMock.poolAsk.create).toHaveBeenCalledWith({
      data: { matchId: "m1", orgId: "sutton", roundId: null, places: 1, via: "player", approvedByUserId: null, createdAt: NOW },
      select: { id: true },
    });
    expect(dbMock.poolOffer.create.mock.calls[0][0].data).toMatchObject({ poolAskId: "ask-1", matchId: "m1", userId: "adam", wave: 1, distanceMiles: 0.8 });
    expect(queue.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(queue.queuePlatformDm.mock.calls[0][0]).toMatchObject({ phone: ADAM.phone, purpose: "pool-reply", refId: "offer-1", sendAfter: null });
    expect(texts()[0]).toContain("Reply *YES* to take a place, or tap: ");
    expect(dbMock.poolOffer.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["offer-1"] } }, data: { platformJobId: "job-1" } });
  });

  it("three games: one DM, numbered, its refId naming the offers in order", async () => {
    expect(await offerGamesToPlayer(ADAM, [game("m1"), game("m2"), game("m3")], NOW)).toBe(3);
    expect(queue.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(queue.queuePlatformDm.mock.calls[0][0].refId).toBe("dm-games:offer-1,offer-2,offer-3");
    expect(texts()[0]).toContain("Reply with the number to take a place");
  });

  it("a further game: wave 3, said as further than his own limit", async () => {
    await offerGamesToPlayer(ADAM, [game("m1", "further")], NOW);
    expect(dbMock.poolOffer.create.mock.calls[0][0].data.wave).toBe(3);
    expect(texts()[0]).toContain("further than your 1 mile");
    expect(texts()[0]).toContain("Reply *YES* and I'll book you in");
  });

  it("first game free only where it is a fact for him", async () => {
    free.firstGameFreeUserIds.mockResolvedValue(new Set(["adam"]));
    await offerGamesToPlayer(ADAM, [game("m1")], NOW);
    expect(texts()[0]).toMatch(/first game free/i);
    queue.queuePlatformDm.mockClear();
    free.firstGameFreeUserIds.mockResolvedValue(new Set());
    await offerGamesToPlayer(ADAM, [game("m1")], NOW);
    expect(texts()[0]).not.toMatch(/free/i);
  });

  it("a game he was already offered (it reached him) is skipped; nothing to send: nothing sent", async () => {
    dbMock.poolOffer.findUnique.mockResolvedValue({ id: "old", sentAt: NOW, outcome: null, platformJobId: "j" });
    expect(await offerGamesToPlayer(ADAM, [game("m1")], NOW)).toBe(0);
    expect(dbMock.poolAsk.create).not.toHaveBeenCalled();
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("the organiser's yes on top of the offer", async () => {
    await offerGamesToPlayer(ADAM, [{ ...game("m1"), approvedByUserId: "org-1" }], NOW, "club-yes");
    expect(texts()[0]).toMatch(/^✅ Good news: the organiser said yes\./);
    expect(dbMock.poolAsk.create.mock.calls[0][0].data.approvedByUserId).toBe("org-1");
  });
});

describe("requestGameFromClub: the club has not asked, so its organisers are asked first", () => {
  const g = { matchId: "m1", orgId: "sutton", kickoff: KICKOFF, distanceMiles: 1.3, reach: "further" as const, clubAsked: false, request: null };
  beforeEach(() => {
    dbMock.poolProfile.findUnique.mockResolvedValue({ displayName: "Adam Smith", sports: [{ sport: "football", formats: [5, 7] }] });
    dbMock.organisation.findUnique.mockResolvedValue({ language: "en" });
    dbMock.poolPlayerRequest.create.mockResolvedValue({ id: "req-1" });
  });

  it("asks the organisers (first name, distance, formats, the answer link; no surname, no number) and tells him", async () => {
    expect(await requestGameFromClub(ADAM, g, NOW)).toBe(true);
    expect(dbMock.poolPlayerRequest.create.mock.calls[0][0].data).toMatchObject({ orgId: "sutton", matchId: "m1", userId: "adam", distanceMiles: 1.3, wave: 3 });
    const notice = admin.sendAdminNotice.mock.calls[0][0];
    expect(notice).toMatchObject({ orgId: "sutton", nextPath: playerRequestPath("req-1") });
    const text = notice.text("https://m/r/ans", "dm") as string;
    expect(text).toContain("Adam from the MatchTime player list would like to play in your game on Tue 15 Dec, 21:30");
    expect(text).toContain("about 1.3 miles from the venue, and they play 5 and 7-a-side");
    expect(text).not.toMatch(/Smith|447700900111/);
    expect(texts()[0]).toContain("I've asked the organiser if you can have a place. I'll let you know.");
    expect(texts()[0]).not.toContain("Reply *YES*");
    // No offer yet.
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
  });

  it("asked already: the line to him again, the organisers not asked twice", async () => {
    dbMock.poolPlayerRequest.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await requestGameFromClub(ADAM, g, NOW)).toBe(true);
    expect(admin.sendAdminNotice).not.toHaveBeenCalled();
    expect(texts()[0]).toContain("I've asked the organiser");
  });
});

describe("answerPlayerRequest: the organiser's answer", () => {
  const pending = {
    id: "req-1",
    orgId: "sutton",
    status: "pending",
    distanceMiles: 0.8,
    org: { name: "Sutton Football Club", language: "en" },
    match: { date: KICKOFF, status: "UPCOMING", isHistorical: false },
    user: { poolProfile: { displayName: "Adam Smith", sports: [{ formats: [7] }] } },
  };
  const row = { userId: "adam", matchId: "m1", orgId: "sutton", distanceMiles: 0.8, wave: 1, org: { featurePlayerPool: true, dormantAt: null } };
  beforeEach(() => {
    dbMock.poolPlayerRequest.findUnique.mockImplementation(async (a: { select: Record<string, unknown> }) => ("user" in a.select ? pending : row));
    dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "en", maxMiles: 1, staffTest: false, user: { phoneNumber: "+447700900111" } });
  });

  it("yes: claimed once, his offer made with the good news, the request points at it", async () => {
    dbMock.poolOffer.findUnique.mockResolvedValueOnce(null).mockResolvedValue({ id: "offer-1" });
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("offered");
    expect(dbMock.poolPlayerRequest.updateMany.mock.calls[0][0]).toEqual({ where: { id: "req-1", status: "pending" }, data: { status: "approved", decidedAt: NOW, decidedByUserId: "org-1" } });
    expect(texts()[0]).toMatch(/^✅ Good news: the organiser said yes\./);
    expect(dbMock.poolPlayerRequest.updateMany).toHaveBeenLastCalledWith({ where: { id: "req-1" }, data: { offerId: "offer-1" } });
  });

  it("no: declined, and he is told kindly with no names", async () => {
    expect(await answerPlayerRequest("req-1", "no", "org-1", NOW, ON)).toBe("declined");
    expect(texts()[0]).toContain("Sorry, the place in Sutton Football Club's game on Tue 15 Dec, 21:30 isn't available this time.");
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
  });

  it("answered already (another organiser, or twice): closed, nothing sent", async () => {
    dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 0 });
    expect(await answerPlayerRequest("req-1", "yes", "org-2", NOW, ON)).toBe("closed");
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("past the club's cut-off, or not pending: closed before anything is written", async () => {
    round.poolAskCutoffOf.mockResolvedValue(new Date(NOW.getTime() - 1));
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("closed");
    expect(dbMock.poolPlayerRequest.updateMany).not.toHaveBeenCalled();
  });

  it("yes, but he switched his offers off meanwhile: no offer, the kind no", async () => {
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "stopped", language: "en", maxMiles: 1, staffTest: false, user: { phoneNumber: "+447700900111" } });
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("not-offered");
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
    expect(texts()[0]).toContain("isn't available this time");
  });

  it("yes, but the game filled meanwhile: no offer, the kind no", async () => {
    round.placesOpenOf.mockResolvedValue(0);
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("not-offered");
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
  });
});

describe("expirePlayerRequests: no answer by the club's cut-off", () => {
  const req = (over: Record<string, unknown> = {}) => ({ id: "req-1", orgId: "sutton", userId: "adam", matchId: "m1", match: { date: KICKOFF, status: "UPCOMING", isHistorical: false }, ...over });
  beforeEach(() => {
    dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolProfile.findUnique.mockResolvedValue({ language: "en", user: { phoneNumber: "+447700900111" } });
  });

  it("before the cut-off: left pending", async () => {
    dbMock.poolPlayerRequest.findMany.mockResolvedValue([req()]);
    expect(await expirePlayerRequests(NOW, ON)).toBe(0);
    expect(dbMock.poolPlayerRequest.updateMany).not.toHaveBeenCalled();
  });
  it("at the cut-off: expired, and he is told kindly", async () => {
    dbMock.poolPlayerRequest.findMany.mockResolvedValue([req()]);
    const cutoff = new Date(KICKOFF.getTime() - 3 * 3600_000);
    expect(await expirePlayerRequests(cutoff, ON)).toBe(1);
    expect(dbMock.poolPlayerRequest.updateMany).toHaveBeenCalledWith({ where: { id: "req-1", status: "pending" }, data: { status: "expired", decidedAt: cutoff } });
    expect(texts()[0]).toContain("isn't available this time");
  });
  it("the game called off: expired at once", async () => {
    dbMock.poolPlayerRequest.findMany.mockResolvedValue([req({ match: { date: KICKOFF, status: "CANCELLED", isHistorical: false } })]);
    expect(await expirePlayerRequests(NOW, ON)).toBe(1);
  });
  it("with the pool switched off: expired, but no message", async () => {
    dbMock.poolPlayerRequest.findMany.mockResolvedValue([req({ match: { date: KICKOFF, status: "CANCELLED", isHistorical: false } })]);
    expect(await expirePlayerRequests(NOW, {})).toBe(1);
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("review of 2087fa76: no over-booking, the club's own round first (item 2)", () => {
  const game = (matchId: string, clubAskId: string | null) => ({ matchId, orgId: "sutton", distanceMiles: 0.8, reach: "own" as const, approvedByUserId: null, clubAskId });

  it("the club HAS an open ask: his offer goes ON it (its places, fill and lock), marked as his own DM; no ask of his own", async () => {
    expect(await offerGamesToPlayer(ADAM, [game("m1", "club-ask")], NOW)).toBe(1);
    expect(dbMock.poolAsk.create).not.toHaveBeenCalled();
    expect(dbMock.$executeRaw).toHaveBeenCalled(); // the ask's lock
    expect(dbMock.poolOffer.create.mock.calls[0][0].data).toMatchObject({ poolAskId: "club-ask", matchId: "m1", userId: "adam", viaDm: true });
  });

  it("1 place, the round's wave and 2 DM players: every offer on the ONE club ask, so its fill caps them all at 1", async () => {
    await offerGamesToPlayer(ADAM, [game("m1", "club-ask")], NOW);
    await offerGamesToPlayer({ ...ADAM, userId: "ben", phone: "447700900222" }, [game("m1", "club-ask")], NOW);
    const asks = dbMock.poolOffer.create.mock.calls.map((c) => c[0].data.poolAskId);
    expect(asks).toEqual(["club-ask", "club-ask"]);
    expect(dbMock.poolAsk.create).not.toHaveBeenCalled();
  });

  it("the club ask closed meanwhile: nothing offered on a dead round", async () => {
    dbMock.poolAsk.findUnique.mockResolvedValue({ status: "filled", matchId: "m1", orgId: "sutton", via: "page" });
    expect(await offerGamesToPlayer(ADAM, [game("m1", "club-ask")], NOW)).toBe(0);
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
  });

  it("no club ask: a one-place 'player' ask, his offer marked as his own DM", async () => {
    await offerGamesToPlayer(ADAM, [{ ...game("m1", null), approvedByUserId: "org-1" }], NOW);
    expect(dbMock.poolAsk.create.mock.calls[0][0].data).toMatchObject({ via: "player", places: 1 });
    expect(dbMock.poolOffer.create.mock.calls[0][0].data.viaDm).toBe(true);
  });
});

describe("review of 2087fa76: the organiser's yes (items 2, 3, 8)", () => {
  const pending = {
    id: "req-1",
    orgId: "sutton",
    matchId: "m1",
    status: "pending",
    distanceMiles: 0.8,
    org: { name: "Sutton Football Club", language: "en" },
    match: { date: KICKOFF, status: "UPCOMING", isHistorical: false },
    user: { poolProfile: { displayName: "Adam Smith", sports: [{ sport: "football", formats: [7] }] } },
  };
  const row = { userId: "adam", matchId: "m1", orgId: "sutton", distanceMiles: 0.8, wave: 1, org: { featurePlayerPool: true, dormantAt: null } };
  beforeEach(() => {
    dbMock.poolPlayerRequest.findUnique.mockImplementation(async (a: { select: Record<string, unknown> }) => ("user" in a.select ? pending : row));
    dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "en", maxMiles: 1, staffTest: false, user: { phoneNumber: "+447700900111" } });
  });

  it("the club asked the pool meanwhile: the offer goes on the club's ask", async () => {
    dbMock.poolAsk.findFirst.mockResolvedValue({ id: "club-ask" });
    dbMock.poolOffer.findUnique.mockResolvedValueOnce(null).mockResolvedValue({ id: "offer-1" });
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("offered");
    expect(dbMock.poolAsk.create).not.toHaveBeenCalled();
    expect(dbMock.poolOffer.create.mock.calls[0][0].data.poolAskId).toBe("club-ask");
  });

  it("he already holds an offer or a place for the game: nothing offered, nothing said, the page says so", async () => {
    dbMock.attendance.findFirst.mockResolvedValue({ status: "CONFIRMED" });
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("already");
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
    dbMock.attendance.findFirst.mockResolvedValue(null);
    dbMock.poolOffer.findFirst.mockResolvedValue({ id: "live" });
    expect(await answerPlayerRequest("req-1", "no", "org-1", NOW, ON)).toBe("already");
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("every matching rule again before offering: blocked, now a member, busy, in a cooldown: no offer, the kind no", async () => {
    for (const over of [{ blocked: true }, { isClubMember: true }, { busyGames: [{ kickoff: KICKOFF, durationMins: 60 }] }]) {
      vi.clearAllMocks();
      dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMock));
      dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 1 });
      cands.findPoolCandidates.mockResolvedValue(fitFor("m1", 0.8, over));
      expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("not-offered");
      expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
      expect(texts()[0]).toContain("isn't available this time");
    }
  });

  it("a club gone dormant: no offer", async () => {
    dbMock.poolPlayerRequest.findUnique.mockImplementation(async (a: { select: Record<string, unknown> }) => ("user" in a.select ? pending : { ...row, org: { featurePlayerPool: true, dormantAt: NOW } }));
    expect(await answerPlayerRequest("req-1", "yes", "org-1", NOW, ON)).toBe("not-offered");
    expect(dbMock.poolOffer.create).not.toHaveBeenCalled();
  });
});

describe("review of 2087fa76: expiry stays quiet when he has the game anyway (item 3)", () => {
  it("expired with no message when he holds a place", async () => {
    dbMock.poolPlayerRequest.findMany.mockResolvedValueOnce([{ id: "req-1", orgId: "sutton", userId: "adam", matchId: "m1", match: { date: KICKOFF, status: "CANCELLED", isHistorical: false } }]).mockResolvedValue([]);
    dbMock.poolPlayerRequest.updateMany.mockResolvedValue({ count: 1 });
    dbMock.attendance.findFirst.mockResolvedValue({ status: "BENCH" });
    expect(await expirePlayerRequests(NOW, ON)).toBe(1);
    expect(queue.queuePlatformDm).not.toHaveBeenCalled();
  });
});
