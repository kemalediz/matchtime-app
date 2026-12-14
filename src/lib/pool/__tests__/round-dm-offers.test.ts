/**
 * A PLAYER'S OWN DM OFFERS AND THE CLUB'S ROUND (T606, review of 2087fa76).
 *
 * An offer he asked for himself by DM sits on the club's own open ask when
 * there is one (`player-request.ts` `offerGamesToPlayer`), marked `viaDm`.
 * The round (`round.ts`) must not take it for one of its waves (it would
 * skip its own first wave), and when the club's ask closes or is
 * cancelled, a player's own approved ask for the same game closes with it,
 * and a DM about an offer not sent yet is cancelled.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const KICKOFF = new Date("2026-12-15T21:30:00Z");
const NOW = new Date("2026-12-14T11:00:00Z");

const dbMock = vi.hoisted(() => ({
  poolAsk: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  poolOffer: { findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  poolProfile: { findUnique: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
  platformJob: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../../db", () => ({ db: dbMock }));
vi.mock("../dispatch", () => ({ stampUnreportedDeliveries: vi.fn(async () => 0), POOL_OFFER_PURPOSE: "pool-offer" }));
vi.mock("../../club-partnership", () => ({ loadPartnerAskSettings: vi.fn(async () => ({ cutoffHours: 2 })) }));
vi.mock("../../partner-ask-round", () => ({ loadRoundFill: vi.fn(async () => ({ placed: 0, wanted: 1 })) }));
vi.mock("../../monthly-week-asks", () => ({ askPlacesOpen: vi.fn(async () => 1) }));
const jobs = vi.hoisted(() => ({ queuePlatformDm: vi.fn(async () => ({ id: "job1" })), cancelQueuedPlatformDms: vi.fn(async () => ({ cancelled: 1, alreadyClaimed: 0, byPurpose: {} })) }));
vi.mock("../../platform-jobs", () => jobs);
vi.mock("../flags", async (orig) => ({
  ...(await orig<typeof import("../flags")>()),
  poolOffersOpenForClub: () => true,
  poolSwitchUnread: () => false,
  isPoolOffersEnabled: () => true,
}));
const candidates = vi.hoisted(() => ({ findPoolCandidates: vi.fn() }));
vi.mock("../candidates", () => candidates);
vi.mock("../offer-facts", () => ({ loadMatchOfferFacts: vi.fn(async () => ({ club: "Sutton" })) }));
vi.mock("../offer-copy", () => ({ poolOfferText: vi.fn(() => "offer"), poolPausedText: vi.fn(() => "paused") }));
vi.mock("../links", () => ({ buildPoolManageLink: vi.fn(async () => "https://x/m") }));
vi.mock("../player-request", () => ({ expirePlayerRequests: vi.fn(async () => 0) }));

import { cancelPoolAsk, closePoolAsk, sweepPool } from "../round";

const CLUB_ASK = { id: "club-ask", matchId: "m1", orgId: "sutton", via: "page" };
const THEIR_ASK = { id: "his-ask", matchId: "m1", orgId: "sutton", via: "player" };

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.poolAsk.updateMany.mockResolvedValue({ count: 1 });
  dbMock.poolOffer.updateMany.mockResolvedValue({ count: 1 });
  dbMock.poolOffer.count.mockResolvedValue(0);
  dbMock.poolProfile.findUnique.mockResolvedValue(null);
  dbMock.platformJob.findMany.mockResolvedValue([]);
  dbMock.poolAsk.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === "club-ask" ? CLUB_ASK : THEIR_ASK));
  dbMock.poolAsk.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => (where.via === "player" ? [{ id: "his-ask" }] : []));
  dbMock.poolOffer.findMany.mockResolvedValue([]);
});

describe("closing or cancelling the club's ask", () => {
  it("closes a player's own approved ask for the same game too", async () => {
    expect(await closePoolAsk("club-ask", "filled", NOW)).toBe(true);
    const closed = dbMock.poolAsk.updateMany.mock.calls.map((c) => c[0].where.id);
    expect(closed).toEqual(["club-ask", "his-ask"]);
    expect(dbMock.poolAsk.findMany.mock.calls[0][0].where).toMatchObject({ matchId: "m1", orgId: "sutton", status: "open", via: "player" });
  });

  it("closing a player's own ask never closes the club's", async () => {
    await closePoolAsk("his-ask", "kickoff", NOW);
    expect(dbMock.poolAsk.updateMany.mock.calls.map((c) => c[0].where.id)).toEqual(["his-ask"]);
  });

  it("the organiser's cancel closes both", async () => {
    dbMock.poolAsk.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => (where.via === "player" ? [{ id: "his-ask" }] : [{ id: "club-ask" }]));
    expect(await cancelPoolAsk({ orgId: "sutton", matchId: "m1", roundKey: "r1", now: NOW })).toBe(1);
    expect(dbMock.poolAsk.updateMany.mock.calls.map((c) => c[0].where.id)).toEqual(["club-ask", "his-ask"]);
  });

  it("his DM about a game not sent yet is cancelled, once every game it carries has ended", async () => {
    dbMock.poolOffer.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.poolAskId === "club-ask" && where.outcome === null ? [{ id: "o1", userId: "adam", sentAt: null, platformJobId: "j-list" }] : [],
    );
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-list", refId: "dm-games:o1,o2" }]);
    await closePoolAsk("club-ask", "organiser-cancelled", NOW);
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith(expect.objectContaining({ purposes: ["pool-reply"], refIds: ["dm-games:o1,o2"] }));
    expect(dbMock.poolOffer.count.mock.calls[0][0].where).toEqual({ platformJobId: "j-list", outcome: null });
  });

  it("review item 9: the organiser's cancel also cancels a queued pool-reply DM carrying one offer of that ask (refId = the offer)", async () => {
    dbMock.poolAsk.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => (where.via === "player" ? [] : [{ id: "club-ask" }]));
    dbMock.poolOffer.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.poolAskId === "club-ask" && where.outcome === null
        ? [
            { id: "wave-o", userId: "zed", sentAt: null, platformJobId: "j-wave" },
            { id: "dm-o", userId: "adam", sentAt: null, platformJobId: "j-dm" },
          ]
        : [],
    );
    // Only "pool-reply" jobs are read back: the wave's own is a "pool-offer" job.
    dbMock.platformJob.findMany.mockImplementation(async ({ where }: { where: { purpose: string } }) => (where.purpose === "pool-reply" ? [{ id: "j-dm", refId: "dm-o" }] : []));
    expect(await cancelPoolAsk({ orgId: "sutton", matchId: "m1", roundKey: "r1", now: NOW })).toBe(1);
    const calls = jobs.cancelQueuedPlatformDms.mock.calls.map((c) => (c as unknown as [{ purposes: string[]; refIds: string[] }])[0]);
    expect(calls).toContainEqual(expect.objectContaining({ purposes: ["pool-offer"], refIds: ["wave-o", "dm-o"] }));
    expect(calls).toContainEqual(expect.objectContaining({ purposes: ["pool-reply"], refIds: ["dm-o"] }));
    expect(dbMock.platformJob.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ["j-wave", "j-dm"] }, purpose: "pool-reply", status: { in: ["queued", "claimed"] } });
  });

  it("review item 9: closing a player's own ask (the organiser's yes) cancels his queued 'club said yes' DM too", async () => {
    dbMock.poolOffer.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.poolAskId === "his-ask" && where.outcome === null ? [{ id: "yes-o", userId: "adam", sentAt: null, platformJobId: "j-yes" }] : [],
    );
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-yes", refId: "yes-o" }]);
    await closePoolAsk("club-ask", "organiser-cancelled", NOW);
    expect(jobs.cancelQueuedPlatformDms).toHaveBeenCalledWith(expect.objectContaining({ purposes: ["pool-reply"], refIds: ["yes-o"] }));
  });

  it("an offer that already reached him: no DM cancelled (it went)", async () => {
    dbMock.poolOffer.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.poolAskId === "club-ask" && where.outcome === null ? [{ id: "dm-o", userId: "adam", sentAt: NOW, platformJobId: "j-dm" }] : [],
    );
    await closePoolAsk("club-ask", "organiser-cancelled", NOW);
    expect(jobs.cancelQueuedPlatformDms).not.toHaveBeenCalled();
  });

  it("a list DM that still carries a live game is not cancelled", async () => {
    dbMock.poolOffer.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.poolAskId === "club-ask" && where.outcome === null ? [{ id: "o1", userId: "adam", sentAt: null, platformJobId: "j-list" }] : [],
    );
    dbMock.platformJob.findMany.mockResolvedValue([{ id: "j-list", refId: "dm-games:o1,o2" }]);
    dbMock.poolOffer.count.mockResolvedValue(1);
    await closePoolAsk("club-ask", "organiser-cancelled", NOW);
    expect(jobs.cancelQueuedPlatformDms).not.toHaveBeenCalledWith(expect.objectContaining({ purposes: ["pool-reply"] }));
  });
});

describe("the round's waves never count his own DM offer", () => {
  it("a DM offer on the club's ask is not its first wave: the wave check reads the round's own offers only", async () => {
    dbMock.poolAsk.findMany.mockResolvedValue([
      { ...CLUB_ASK, roundId: null, places: 1, createdAt: NOW, updatedAt: NOW, org: { featurePlayerPool: true, openSquad: false }, match: { date: KICKOFF, status: "UPCOMING", isHistorical: false } },
    ]);
    candidates.findPoolCandidates.mockResolvedValue({ ctx: null, selection: { gate: "x", eligible: [] } });
    await sweepPool(NOW, {});
    const waveReads = dbMock.poolOffer.findMany.mock.calls.map((c) => c[0].where).filter((w) => w.poolAskId === "club-ask");
    expect(waveReads.length).toBeGreaterThan(0);
    for (const w of waveReads) expect(w).toMatchObject({ viaDm: false });
  });
});
