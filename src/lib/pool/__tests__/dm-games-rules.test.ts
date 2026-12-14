/**
 * A player-list member's own DM (Kemal, 14 Dec 2026, T606): which open
 * games he is told about. His reach for one game (every rule of a normal
 * offer, the day and week caps waived because he asked, never the decline
 * cooldown), whether a game is still open to him, which games the reply
 * names (his own distance first, else the nearest a little further, else
 * nothing), the wave the offer is stored with, a numbered pick, and the
 * rate-limit keys.
 */
import { describe, expect, it } from "vitest";
import { KM_PER_MILE } from "../../club-discovery-rules";
import { londonDateTimeToUtc } from "../../london-time";
import type { PoolCandidateRow, PoolMatchContext } from "../matching-rules";
import { POOL_FURTHER_WAVE } from "../near-miss";
import {
  POOL_DM_GAMES_LISTED,
  dmGameOpen,
  dmGameReach,
  dmOfferWave,
  dmReplySlotKeys,
  listedPick,
  pickDmGames,
  planDmGames,
  requestCutoffPassed,
  type DmGame,
} from "../dm-games-rules";

const VENUE = { lat: 51.3618, lng: -0.1945 };
const north = (miles: number) => ({ lat: VENUE.lat + (miles * KM_PER_MILE) / ((6371 * Math.PI) / 180), lng: VENUE.lng });
const KICKOFF = londonDateTimeToUtc("2026-12-15", "21:30"); // Tuesday
const NOW = londonDateTimeToUtc("2026-12-12", "19:41");
const DAY = 24 * 3600_000;

const ctx: PoolMatchContext = {
  matchId: "m1",
  orgId: "sutton",
  kickoff: KICKOFF,
  durationMins: 60,
  matchStatus: "UPCOMING",
  isHistorical: false,
  venue: VENUE,
  sport: { sport: "football", format: 7 },
  levels: null,
  poolOpen: true,
};

const row = (o: Partial<PoolCandidateRow> = {}): PoolCandidateRow => ({
  userId: "adam",
  status: "active",
  consentAt: new Date("2026-11-01T00:00:00Z"),
  hasPhone: true,
  maxMiles: 1,
  area: north(0.5),
  sports: [{ sport: "football", formats: [5, 7], level: null }],
  availability: [{ day: 2, fromMin: 20 * 60, toMin: 24 * 60 }],
  isClubMember: false,
  onThisMatch: false,
  blocked: false,
  alreadyOffered: false,
  busyGames: [],
  record: { played: 0, missed: 0 },
  lastGameAt: null,
  ledger: [],
  ...o,
});

describe("dmGameReach: may he be offered this game, at his own request", () => {
  it("within his own distance: own", () => {
    expect(dmGameReach(ctx, row(), NOW, true)).toBe("own");
  });
  it("beyond his limit but within 15 miles, with the near-miss switch on: further (Adam's case)", () => {
    expect(dmGameReach(ctx, row({ area: north(1.3) }), NOW, true)).toBe("further");
  });
  it("beyond his limit with the switch off: not offered (decision 4)", () => {
    expect(dmGameReach(ctx, row({ area: north(1.3) }), NOW, false)).toBeNull();
  });
  it("beyond the 15-mile hard limit: never", () => {
    expect(dmGameReach(ctx, row({ area: north(16) }), NOW, true)).toBeNull();
  });
  it("every other rule of a normal offer still holds: format, hours, block, already offered, on the match", () => {
    expect(dmGameReach(ctx, row({ sports: [{ sport: "football", formats: [11], level: null }] }), NOW, true)).toBeNull();
    expect(dmGameReach(ctx, row({ availability: [{ day: 3, fromMin: 0, toMin: 1440 }] }), NOW, true)).toBeNull();
    expect(dmGameReach(ctx, row({ blocked: true }), NOW, true)).toBeNull();
    expect(dmGameReach(ctx, row({ alreadyOffered: true }), NOW, true)).toBeNull();
    expect(dmGameReach(ctx, row({ onThisMatch: true }), NOW, true)).toBeNull();
  });
  it("a closed game (the match gate) is never offered", () => {
    expect(dmGameReach({ ...ctx, poolOpen: false }, row(), NOW, true)).toBeNull();
    expect(dmGameReach({ ...ctx, matchStatus: "CANCELLED" }, row(), NOW, true)).toBeNull();
  });
  it("he asked, so the day and week caps do not hold him back", () => {
    const today = { orgId: "other", at: new Date(NOW.getTime() - 3600_000), outcome: null, resolvedAt: null };
    const week = { orgId: "other2", at: new Date(NOW.getTime() - 2 * DAY), outcome: "accepted" as const, resolvedAt: null };
    expect(dmGameReach(ctx, row({ ledger: [today, week] }), NOW, true)).toBe("own");
  });
  it("but a club he said no to in the last 14 days is still not offered", () => {
    const declined = { orgId: "sutton", at: new Date(NOW.getTime() - 3 * DAY), outcome: "declined" as const, resolvedAt: new Date(NOW.getTime() - 3 * DAY) };
    expect(dmGameReach(ctx, row({ ledger: [declined] }), NOW, true)).toBeNull();
  });
});

describe("dmGameOpen: places open, before the club's cut-off", () => {
  const cutoff = new Date(KICKOFF.getTime() - 4 * 3600_000);
  it("open places before the cut-off", () => expect(dmGameOpen({ now: NOW, cutoff, placesOpen: 4 })).toBe(true));
  it("full", () => expect(dmGameOpen({ now: NOW, cutoff, placesOpen: 0 })).toBe(false));
  it("at or past the cut-off", () => expect(dmGameOpen({ now: cutoff, cutoff, placesOpen: 4 })).toBe(false));
});

const game = (id: string, o: Partial<DmGame> = {}): DmGame => ({ matchId: id, orgId: `org-${id}`, kickoff: KICKOFF, distanceMiles: 1, reach: "own", ...o });

describe("pickDmGames: his own distance first, else the nearest a little further, else nothing", () => {
  it("one game in range: that game", () => {
    expect(pickDmGames([game("a")])).toEqual({ kind: "in-range", games: [game("a")] });
  });
  it("in range wins over a nearer further one", () => {
    const r = pickDmGames([game("far", { reach: "further", distanceMiles: 1.3 }), game("a", { distanceMiles: 2.9 })]);
    expect(r).toEqual({ kind: "in-range", games: [game("a", { distanceMiles: 2.9 })] });
  });
  it(`in range, soonest first, at most ${POOL_DM_GAMES_LISTED}`, () => {
    const at = (h: number) => new Date(KICKOFF.getTime() + h * 3600_000);
    const r = pickDmGames([game("d", { kickoff: at(30) }), game("b", { kickoff: at(5) }), game("a", { kickoff: at(1) }), game("c", { kickoff: at(10) })]);
    expect(r.kind).toBe("in-range");
    expect(r.kind === "in-range" && r.games.map((g) => g.matchId)).toEqual(["a", "b", "c"]);
  });
  it("nothing in range: the NEAREST further game, one only", () => {
    const r = pickDmGames([game("x", { reach: "further", distanceMiles: 4 }), game("y", { reach: "further", distanceMiles: 1.3 })]);
    expect(r).toEqual({ kind: "further", game: game("y", { reach: "further", distanceMiles: 1.3 }) });
  });
  it("nothing at all: none", () => expect(pickDmGames([])).toEqual({ kind: "none" }));
});

describe("dmOfferWave: a real offer's wave", () => {
  it("in range is the normal first wave; further is the further wave", () => {
    expect(dmOfferWave("own")).toBe(1);
    expect(dmOfferWave("further")).toBe(POOL_FURTHER_WAVE);
  });
});

describe("listedPick: his number from a numbered list", () => {
  const listed = ["o1", "o2", "o3"];
  it("1-based", () => {
    expect(listedPick(listed, 1)).toBe("o1");
    expect(listedPick(listed, 3)).toBe("o3");
  });
  it("no pick, out of range, or no list: null", () => {
    expect(listedPick(listed, 0)).toBeNull();
    expect(listedPick(listed, 4)).toBeNull();
    expect(listedPick([], 1)).toBeNull();
    expect(listedPick(listed, 1.5)).toBeNull();
  });
});

describe("dmReplySlotKeys: the SentNotification keys, per London day", () => {
  it("one key per allowed reply that day, the user and the kind in it", () => {
    const keys = dmReplySlotKeys("games", "adam", NOW);
    expect(keys.length).toBeGreaterThan(1);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^pool-dm:games:adam:2026-12-12:\d+$/);
  });
  it("the kinds have their own limits: one profile-off line a day", () => {
    expect(dmReplySlotKeys("profile-off", "adam", NOW)).toHaveLength(1);
    expect(dmReplySlotKeys("cant-help", "adam", NOW).length).toBeGreaterThanOrEqual(1);
  });
});

describe("planDmGames: offer where the club asked; else ask the club first (Kemal, 14 Dec 10:58)", () => {
  const asked = (id: string, o: Partial<DmGame> = {}) => ({ ...game(id, o), clubAsked: true, request: null });
  const quiet = (id: string, o: Partial<DmGame> = {}, request: "pending" | "declined" | "expired" | "approved" | null = null) => ({ ...game(id, o), clubAsked: false, request });
  const at = (h: number) => new Date(KICKOFF.getTime() + h * 3600_000);

  it("in range at clubs that asked: those offered straight away, soonest first", () => {
    const r = planDmGames([quiet("q", { kickoff: at(0) }), asked("b", { kickoff: at(5) }), asked("a", { kickoff: at(1) })]);
    expect(r.kind).toBe("offer");
    expect(r.kind === "offer" && r.games.map((g) => g.matchId)).toEqual(["a", "b"]);
  });
  it("only a further game at a club that asked: offered (as screen 1), before asking any club", () => {
    const r = planDmGames([quiet("q", { kickoff: at(0) }), asked("f", { reach: "further", distanceMiles: 2 })]);
    expect(r).toEqual({ kind: "offer", games: [asked("f", { reach: "further", distanceMiles: 2 })] });
  });
  it("no club asked: ask the club of ONE game, the soonest in his range", () => {
    const r = planDmGames([quiet("late", { kickoff: at(20) }), quiet("soon", { kickoff: at(2) }), quiet("f", { reach: "further", kickoff: at(0) })]);
    expect(r.kind === "request" && r.game.matchId).toBe("soon");
  });
  it("no club asked and nothing in range: ask the club of the nearest further game", () => {
    const r = planDmGames([quiet("x", { reach: "further", distanceMiles: 4 }), quiet("y", { reach: "further", distanceMiles: 1.3 })]);
    expect(r.kind === "request" && r.game.matchId).toBe("y");
  });
  it("already asked and waiting: says so again, no second ask", () => {
    const r = planDmGames([quiet("late", { kickoff: at(20) }), quiet("p", { kickoff: at(9) }, "pending")]);
    expect(r.kind === "pending" && r.game.matchId).toBe("p");
  });
  it("a club that said no, or did not answer, is not asked again for that game", () => {
    const r = planDmGames([quiet("no", { kickoff: at(0) }, "declined"), quiet("gone", { kickoff: at(1) }, "expired"), quiet("next", { kickoff: at(3) })]);
    expect(r.kind === "request" && r.game.matchId).toBe("next");
    expect(planDmGames([quiet("no", {}, "declined")])).toEqual({ kind: "none" });
  });
  it("nothing at all: none", () => expect(planDmGames([])).toEqual({ kind: "none" }));
});

describe("requestCutoffPassed", () => {
  it("at or after the club's cut-off", () => {
    expect(requestCutoffPassed({ now: KICKOFF, cutoff: KICKOFF })).toBe(true);
    expect(requestCutoffPassed({ now: new Date(KICKOFF.getTime() - 1), cutoff: KICKOFF })).toBe(false);
  });
});
