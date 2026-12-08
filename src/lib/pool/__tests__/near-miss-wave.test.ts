/**
 * THE FURTHER WAVE IN THE ROUND RUNNER (Kemal, 8 Dec 2026, option 3).
 * `round.ts` sends it through the same `sendWave` as waves 1 and 2 (the
 * same lock, the same one-per-match index, the same platform DM and
 * dispatch), as wave 3, once per round, only when `waves.ts`
 * `furtherWave` says so. Off, nothing changes: no wave 3, and an ask with
 * nobody in range is refused as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const NOW = new Date("2026-12-08T10:00:00Z");
const KICKOFF = new Date("2026-12-08T20:00:00Z");
const ON = { POOL_NEAR_MISS_ENABLED: "1" };

const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(async () => 0),
  $executeRawUnsafe: vi.fn(async () => 0),
  poolAsk: { findUnique: vi.fn(async () => ({ status: "open" })) },
  poolOffer: {
    findMany: vi.fn(async () => [] as unknown[]),
    create: vi.fn(async () => ({ id: "offer1" })),
    update: vi.fn(async () => ({})),
  },
  platformJob: { findMany: vi.fn(async () => []) },
}));
const dbMock = vi.hoisted(() => ({
  match: { findUnique: vi.fn() },
  poolAsk: { findMany: vi.fn(async () => [] as unknown[]), create: vi.fn(async () => ({ id: "ask1" })), findUnique: vi.fn(), updateMany: vi.fn() },
  poolOffer: { findMany: vi.fn(async () => [] as unknown[]), updateMany: vi.fn() },
  poolProfile: { findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  membership: { findUnique: vi.fn(async () => ({ role: "ADMIN", leftAt: null, guestMatchId: null })) },
  $transaction: vi.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
}));
vi.mock("../../db", () => ({ db: dbMock }));
const jobs = vi.hoisted(() => ({ queuePlatformDm: vi.fn(async () => ({ id: "job1" })), cancelQueuedPlatformDms: vi.fn() }));
vi.mock("../../platform-jobs", () => jobs);
vi.mock("../dispatch", () => ({ stampUnreportedDeliveries: vi.fn(async () => 0), POOL_OFFER_PURPOSE: "pool-offer" }));
vi.mock("../../club-partnership", () => ({ loadPartnerAskSettings: vi.fn(async () => ({ cutoffHours: 4 })) }));
vi.mock("../../partner-ask-round", () => ({ loadRoundFill: vi.fn(async () => ({ placed: 0, wanted: 4 })) }));
vi.mock("../../monthly-week-asks", () => ({
  askPlacesOpen: vi.fn(async () => 4),
  askRequestPlaces: vi.fn(async () => ({ room: 4, ask: 4, openSquad: false })),
}));
const sel = vi.hoisted(() => ({ eligible: [] as unknown[], further: [] as unknown[] as unknown[] | undefined }));
const candidates = vi.hoisted(() => ({
  findPoolCandidates: vi.fn(async () => ({
    ctx: { kickoff: KICKOFF, orgId: "sutton" },
    selection: { gate: null, eligible: sel.eligible, excluded: {}, ...(sel.further ? { further: sel.further } : {}) },
  })),
}));
vi.mock("../candidates", async (orig) => ({ ...(await orig<typeof import("../candidates")>()), findPoolCandidates: candidates.findPoolCandidates }));
vi.mock("../offer-facts", () => ({ loadMatchOfferFacts: vi.fn(async () => ({ club: "Sutton FC" })) }));
const copy = vi.hoisted(() => ({ poolOfferText: vi.fn((..._a: unknown[]) => "offer"), poolPausedText: vi.fn(() => "paused") }));
vi.mock("../offer-copy", () => copy);
vi.mock("../links", () => ({ buildPoolManageLink: vi.fn(async () => "https://x/m") }));
vi.mock("../offer-token", () => ({ poolOfferPath: (id: string) => `/o/${id}` }));
vi.mock("../flags", async (orig) => ({
  ...(await orig<typeof import("../flags")>()),
  poolOffersOpenForClub: () => true,
  poolSwitchUnread: () => false,
  isPoolOffersEnabled: () => true,
}));

import { closePoolAsk, requestPoolAsk, sweepPool } from "../round";

const far = (userId: string, miles: number, maxMiles: number) => ({ userId, distanceMiles: miles, row: { maxMiles } });
const near = (userId: string) => ({ userId, distanceMiles: 1, row: { maxMiles: 3 } });
const created = () => tx.poolOffer.create.mock.calls.map((c) => (c as unknown as [{ data: { userId: string; wave: number } }])[0].data);
const texts = () => copy.poolOfferText.mock.calls.map((c) => c[1] as { distanceMiles: number; limitMiles?: number | null });
const ask = (env: Record<string, string> = ON) =>
  requestPoolAsk({ orgId: "sutton", matchId: "m1", places: 4, roundId: null, approvedByUserId: "u-admin", via: "words", now: NOW, env });

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.POOL_NEAR_MISS_ENABLED;
  sel.eligible = [];
  sel.further = [];
  dbMock.match.findUnique.mockResolvedValue({ date: KICKOFF, activity: { orgId: "sutton", org: { featurePlayerPool: true } } });
  dbMock.poolAsk.findUnique.mockResolvedValue({ id: "ask1", matchId: "m1", orgId: "sutton", places: 4, status: "open" });
  dbMock.poolProfile.findMany.mockImplementation((async (a: { where: { userId: { in: string[] } } }) =>
    a.where.userId.in.map((userId) => ({ userId, language: "en", staffTest: false, user: { phoneNumber: `+44770090${userId}` } }))) as never);
  tx.poolOffer.findMany.mockResolvedValue([]);
  dbMock.poolOffer.findMany.mockResolvedValue([]);
});

describe("an ask with nobody in range but someone a little further", () => {
  it("on: accepted, and the further wave goes at once as wave 3, the DM carrying his own limit", async () => {
    sel.further = [far("far1", 11.7, 3)];
    const r = await ask();
    expect(r).toEqual({ ok: true, askId: "ask1", waveSent: true });
    expect(created()).toEqual([expect.objectContaining({ userId: "far1", wave: 3, distanceMiles: 11.7 })]);
    expect(texts()).toEqual([expect.objectContaining({ distanceMiles: 11.7, limitMiles: 3 })]);
    expect(jobs.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(jobs.queuePlatformDm.mock.calls[0]).toEqual([expect.objectContaining({ purpose: "pool-offer", sendAfter: null })]);
  });

  it("off: refused as nobody near, nothing written or sent", async () => {
    sel.further = undefined;
    const r = await ask({});
    expect(r).toMatchObject({ ok: false, refusal: "none-near" });
    expect(dbMock.poolAsk.create).not.toHaveBeenCalled();
    expect(jobs.queuePlatformDm).not.toHaveBeenCalled();
  });
});

describe("an ask with players in range", () => {
  it("wave 1 is in range only; the further players wait until it has reached people", async () => {
    sel.eligible = [near("n1"), near("n2")];
    sel.further = [far("far1", 11.7, 3)];
    // Wave 1 is queued, not delivered yet, when the further rule looks.
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: null, outcome: null },
      { wave: 1, sentAt: null, outcome: null },
    ]);
    const r = await ask();
    expect(r).toMatchObject({ ok: true, waveSent: true });
    expect(created().map((d) => [d.userId, d.wave])).toEqual([
      ["n1", 1],
      ["n2", 1],
    ]);
    expect(texts().every((f) => f.limitMiles == null)).toBe(true);
  });
});

describe("the sweep", () => {
  const ASK = {
    id: "ask1",
    matchId: "m1",
    orgId: "sutton",
    roundId: null,
    places: 4,
    via: "words",
    createdAt: NOW,
    org: { featurePlayerPool: true, openSquad: false },
    match: { date: KICKOFF, status: "UPCOMING", isHistorical: false },
  };
  const delivered = new Date(NOW.getTime() - 5 * 60_000);
  beforeEach(() => {
    dbMock.poolAsk.findMany.mockResolvedValue([ASK]);
    sel.further = [far("far1", 11.7, 3), far("far2", 8, 5)];
  });

  it("the 7 Dec case: 2 in range delivered for 4 places, nobody else in range: the further wave goes now", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: delivered, outcome: null },
      { wave: 1, sentAt: delivered, outcome: null },
    ]);
    const r = await sweepPool(NOW, ON);
    expect(r.queued).toBe(2);
    expect(created().map((d) => [d.userId, d.wave])).toEqual([
      ["far1", 3],
      ["far2", 3],
    ]);
    expect(texts().map((f) => f.limitMiles)).toEqual([3, 5]);
  });

  it("once per round: a round with its further wave sends no other", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: delivered, outcome: null },
      { wave: 3, sentAt: delivered, outcome: null },
    ]);
    expect((await sweepPool(NOW, ON)).queued).toBe(0);
    expect(tx.poolOffer.create).not.toHaveBeenCalled();
  });

  it("a round that went straight to its further wave never retries an empty wave 1", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([{ wave: 3, sentAt: delivered, outcome: null }]);
    await sweepPool(NOW, ON);
    expect(candidates.findPoolCandidates).not.toHaveBeenCalled();
  });

  it("off: the sweep never looks further, exactly as before", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: delivered, outcome: null },
      { wave: 1, sentAt: delivered, outcome: null },
    ]);
    expect((await sweepPool(NOW, {})).queued).toBe(0);
    expect(candidates.findPoolCandidates).not.toHaveBeenCalled();
  });

  it("review 3: a full look that finds nobody further marks the round (its updatedAt) and sends nothing", async () => {
    sel.further = [];
    dbMock.poolAsk.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: delivered, outcome: null },
      { wave: 1, sentAt: delivered, outcome: null },
    ]);
    expect((await sweepPool(NOW, ON)).queued).toBe(0);
    expect(candidates.findPoolCandidates).toHaveBeenCalledTimes(1);
    expect(dbMock.poolAsk.updateMany).toHaveBeenCalledWith({ where: { id: "ask1", status: "open" }, data: { updatedAt: NOW } });
  });

  it("review 3: marked 10 minutes ago, nobody is read again until 30 minutes have passed", async () => {
    const createdAt = new Date(NOW.getTime() - 3 * 3600_000);
    dbMock.poolAsk.findMany.mockResolvedValue([{ ...ASK, createdAt, updatedAt: new Date(NOW.getTime() - 10 * 60_000) }]);
    dbMock.poolOffer.findMany.mockResolvedValue([
      { wave: 1, sentAt: delivered, outcome: null },
      { wave: 1, sentAt: delivered, outcome: null },
    ]);
    expect((await sweepPool(NOW, ON)).queued).toBe(0);
    expect(candidates.findPoolCandidates).not.toHaveBeenCalled();
    dbMock.poolAsk.findMany.mockResolvedValue([{ ...ASK, createdAt, updatedAt: new Date(NOW.getTime() - 31 * 60_000) }]);
    expect((await sweepPool(NOW, ON)).queued).toBe(2);
  });

  it("in range could fill and the later wave is not due: nothing read, nothing sent", async () => {
    dbMock.poolOffer.findMany.mockResolvedValue([1, 2, 3, 4].map(() => ({ wave: 1, sentAt: delivered, outcome: null })));
    expect((await sweepPool(NOW, ON)).queued).toBe(0);
    expect(candidates.findPoolCandidates).not.toHaveBeenCalled();
  });
});

describe("an unanswered further offer never counts toward the ignored pause", () => {
  const ago = (d: number) => new Date(KICKOFF.getTime() - d * 24 * 3600_000);
  const ledger = (waves: number[]) =>
    waves.map((wave, i) => ({ userId: "u1", matchId: `m${i}`, orgId: "c", sentAt: ago(i + 1), createdAt: ago(i + 1), outcome: "ignored", resolvedAt: ago(i), wave }));
  beforeEach(() => {
    dbMock.poolAsk.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolOffer.updateMany.mockResolvedValue({ count: 1 });
    dbMock.poolProfile.findUnique.mockResolvedValue({ status: "active", language: "en", lastActiveAt: null, user: { phoneNumber: "+447700900111" } });
    dbMock.poolProfile.updateMany.mockResolvedValue({ count: 1 });
  });
  const close = async (waves: number[]) => {
    dbMock.poolOffer.findMany.mockImplementation((async (a: { where: Record<string, unknown> }) =>
      a.where.poolAskId ? [{ id: "o1", userId: "u1", sentAt: ago(1) }] : ledger(waves)) as never);
    await closePoolAsk("ask1", "kickoff", KICKOFF, ON);
  };
  it("three ignored, one of them further: not paused", async () => {
    await close([3, 1, 1]);
    expect(dbMock.poolProfile.updateMany).not.toHaveBeenCalled();
  });
  it("three ignored in range: paused, as before", async () => {
    await close([1, 1, 1]);
    expect(dbMock.poolProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "paused" }) }));
  });
});
