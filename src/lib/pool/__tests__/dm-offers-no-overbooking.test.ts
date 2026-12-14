/**
 * NO OVER-BOOKING ACROSS THE CLUB'S ROUND AND PLAYERS' OWN DMs (T606,
 * review finding 2, re-checked). The club asked the player list for ONE
 * place; its round's wave went out; then two players DM "sign me up". Their
 * offers go ON the club's ask (`offerGamesToPlayer`), so every yes is judged
 * by the SAME round number under the SAME per-match lock (`placePoolGuest`,
 * `loadRoundFill` with the pool's share): however the three answer, in
 * turn or all at once, exactly one takes the place.
 *
 * A small in-memory database: the real offer writer, the real round fill
 * and the real guest writer; only attendance's own writer, the facts and the
 * DM queue are stand-ins. No network, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const world = vi.hoisted(() => ({
  asks: [] as Row[],
  offers: [] as Row[],
  attendance: [] as Row[],
  memberships: [] as Row[],
  places: [] as Row[],
  seq: 0,
}));

vi.mock("../../db", () => {
  const match = (row: Row, where: Row | undefined): boolean =>
    !where ||
    Object.entries(where).every(([k, c]) => {
      if (k === "OR") return (c as Row[]).some((w) => match(row, w));
      if (k === "matchId_userId") return row.matchId === (c as Row).matchId && row.userId === (c as Row).userId;
      if (k === "userId_orgId") return row.userId === (c as Row).userId && row.orgId === (c as Row).orgId;
      if (c && typeof c === "object" && !(c instanceof Date)) {
        const o = c as Row;
        if ("in" in o) return (o.in as unknown[]).includes(row[k]);
        if ("not" in o) return row[k] !== o.not;
        return false;
      }
      return (row[k] ?? null) === c;
    });
  const tables: Record<string, () => Row[]> = {
    poolAsk: () => world.asks,
    poolOffer: () => world.offers,
    attendance: () => world.attendance,
    membership: () => world.memberships,
    guestPlace: () => world.places,
    match: () => [{ id: "m1", date: new Date("2026-12-15T21:30:00Z") }],
  };
  const model = (name: string) => {
    const rows = () => tables[name]?.() ?? [];
    return {
      findMany: async (a: { where?: Row } = {}) => rows().filter((r) => match(r, a.where)),
      findFirst: async (a: { where?: Row } = {}) => rows().find((r) => match(r, a.where)) ?? null,
      findUnique: async (a: { where?: Row } = {}) => rows().find((r) => match(r, a.where)) ?? null,
      count: async (a: { where?: Row } = {}) => rows().filter((r) => match(r, a.where)).length,
      create: async (a: { data: Row }) => {
        const row = { id: `${name}-${++world.seq}`, ...a.data };
        rows().push(row);
        return row;
      },
      updateMany: async (a: { where?: Row; data: Row }) => {
        const hit = rows().filter((r) => match(r, a.where));
        for (const r of hit) Object.assign(r, a.data);
        return { count: hit.length };
      },
      upsert: async (a: { where: Row; create: Row; update: Row }) => {
        const found = rows().find((r) => match(r, a.where));
        if (found) return Object.assign(found, a.update);
        const row = { id: `${name}-${++world.seq}`, ...a.create };
        rows().push(row);
        return row;
      },
    };
  };
  // One transaction at a time: the advisory locks the writers take.
  let chain: Promise<unknown> = Promise.resolve();
  const db: unknown = new Proxy(
    {},
    {
      get(_t, key: string) {
        if (key === "then") return undefined;
        if (key === "$transaction")
          return (fn: (tx: unknown) => Promise<unknown>) => {
            const run = chain.then(() => fn(db));
            chain = run.catch(() => undefined);
            return run;
          };
        if (key === "$executeRaw") return async () => 0;
        if (key === "$queryRaw") return async () => [];
        return model(key);
      },
    },
  );
  return { db };
});

// Attendance's own writer: CONFIRMED while the match has places (it has 10).
vi.mock("../../attendance", () => ({
  registerAttendance: vi.fn(async (userId: string, matchId: string) => {
    const row = { matchId, userId, status: "CONFIRMED" };
    world.attendance.push(row);
    return row;
  }),
  cancelAttendance: vi.fn(),
}));
vi.mock("../../team-slot-fill", () => ({ fillVacatedSlots: async () => [] }));
vi.mock("../../admin-channel", () => ({ sendAdminNotice: vi.fn() }));
vi.mock("../../partner-guest-standing", () => ({ loadGuestStandings: vi.fn() }));
vi.mock("../after-game-withdraw", async (orig) => ({ ...(await orig<typeof import("../after-game-withdraw")>()), withdrawAfterGameInvitations: async () => 0 }));
vi.mock("../../platform-jobs", () => ({ queuePlatformDm: vi.fn(async () => ({ id: `job-${++world.seq}` })) }));
vi.mock("../links", () => ({ buildPoolManageLink: async () => "https://m/r/manage" }));
vi.mock("../../first-game-free", () => ({ firstGameFreeUserIds: async () => new Set<string>() }));
vi.mock("../round", () => ({ placesOpenOf: async () => 10, poolAskCutoffOf: async () => new Date("2026-12-15T19:30:00Z") }));
const KICKOFF = new Date("2026-12-15T21:30:00Z");
vi.mock("../offer-facts", () => ({
  loadMatchOfferFacts: async () => ({
    club: "Sutton Football Club",
    sport: "football",
    format: 7,
    kickoff: KICKOFF,
    durationMins: 60,
    venueName: "Goals North Cheam",
    address: null,
    mapUrl: null,
    playStyle: null,
    members: 30,
    gamesLast8Weeks: 8,
    fee: null,
    orgId: "sutton",
    language: "en",
  }),
}));

import { loadRoundFill } from "../../partner-ask-round";
import { placePoolGuest } from "../../partner-guest";
import { offerGamesToPlayer } from "../player-request";

const NOW = new Date("2026-12-14T11:00:00Z");
const player = (userId: string, phone: string) => ({ userId, phone, lang: "en" as const, maxMiles: 2, staffTest: false });
const game = { matchId: "m1", orgId: "sutton", distanceMiles: 0.8, reach: "own" as const, approvedByUserId: null, clubAskId: "club-ask" };

/** acceptOffer's own steps: claim the offer, then the guest writer with the round's fill (`poolAskFill`). */
async function sayYes(offerId: string) {
  const o = world.offers.find((x) => x.id === offerId)!;
  if (o.outcome != null) return "answered";
  o.outcome = "accepted";
  const ask = world.asks.find((a) => a.id === o.poolAskId)!;
  const placed = await placePoolGuest({
    offerId,
    userId: o.userId as string,
    orgId: "sutton",
    matchId: "m1",
    benchPickMode: null,
    fill: () => loadRoundFill({ id: ask.id as string, roundId: (ask.roundId as string) ?? null, matchId: "m1", places: ask.places as number, volunteerUserIds: [], pickedUserIds: [] }),
    now: NOW,
  });
  if (placed.kind === "gone") o.outcome = "filled";
  return placed.kind;
}

beforeEach(() => {
  process.env.AUTH_SECRET ||= "test-secret-for-overbooking";
  for (const k of ["asks", "offers", "attendance", "memberships", "places"] as const) world[k].length = 0;
  // The club's own ask: ONE place, its first wave already out to "wave".
  world.asks.push({ id: "club-ask", matchId: "m1", orgId: "sutton", roundId: null, places: 1, status: "open", via: "page" });
  world.offers.push({ id: "wave-offer", poolAskId: "club-ask", matchId: "m1", userId: "wave", outcome: null, sentAt: NOW, viaDm: false, wave: 1 });
});

describe("1 place asked, the round's wave out, 2 players DM 'sign me up'", () => {
  it("both DM offers go on the club's one ask, and no other ask exists", async () => {
    expect(await offerGamesToPlayer(player("adam", "447700900111"), [game], NOW)).toBe(1);
    expect(await offerGamesToPlayer(player("ben", "447700900222"), [game], NOW)).toBe(1);
    expect(world.asks.map((a) => a.id)).toEqual(["club-ask"]);
    expect(world.offers.map((o) => [o.userId, o.poolAskId, o.viaDm])).toEqual([
      ["wave", "club-ask", false],
      ["adam", "club-ask", true],
      ["ben", "club-ask", true],
    ]);
  });

  it("all three say yes in turn: one place taken, the other two hear it has gone", async () => {
    await offerGamesToPlayer(player("adam", "447700900111"), [game], NOW);
    await offerGamesToPlayer(player("ben", "447700900222"), [game], NOW);
    const ids = world.offers.map((o) => o.id as string);
    const results = [];
    for (const id of [ids[1], ids[0], ids[2]]) results.push(await sayYes(id));
    expect(results).toEqual(["in", "gone", "gone"]);
    expect(world.attendance.filter((a) => a.status === "CONFIRMED")).toHaveLength(1);
  });

  it("all three say yes at the same moment: still exactly one pool guest", async () => {
    await offerGamesToPlayer(player("adam", "447700900111"), [game], NOW);
    await offerGamesToPlayer(player("ben", "447700900222"), [game], NOW);
    const results = await Promise.all(world.offers.map((o) => sayYes(o.id as string)));
    expect(results.filter((r) => r === "in")).toHaveLength(1);
    expect(results.filter((r) => r === "gone")).toHaveLength(2);
    expect(world.attendance.filter((a) => a.status === "CONFIRMED")).toHaveLength(1);
    expect(world.places).toHaveLength(1);
  });

  it("the round filled first: a DM afterwards finds the ask closed and makes no offer on it", async () => {
    await sayYes("wave-offer");
    world.asks[0].status = "filled";
    expect(await offerGamesToPlayer(player("adam", "447700900111"), [game], NOW)).toBe(0);
    expect(world.offers).toHaveLength(1);
  });
});
