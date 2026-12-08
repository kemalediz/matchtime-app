/**
 * Games a little beyond a player's own limit (Kemal, 8 Dec 2026, option
 * 3): the switch, the hard limit, who is a "further" candidate (every rule
 * of the normal offer, only the distance changed), when the further wave
 * goes (after the in-range players' chance), and how a round's offers are
 * counted by reach.
 */
import { afterEach, describe, expect, it } from "vitest";
import { KM_PER_MILE } from "../../club-discovery-rules";
import { londonDateTimeToUtc } from "../../london-time";
import { candidateExclusion, selectCandidates, type PoolCandidateRow, type PoolMatchContext } from "../matching-rules";
import {
  POOL_FURTHER_WAVE,
  POOL_NEAR_MISS_ENV,
  POOL_NEAR_MISS_MAX_MILES,
  isFurtherOffer,
  isPoolNearMissEnabled,
  offerCountsByReach,
} from "../near-miss";
import { POOL_ROUND } from "../rules";
import { furtherWave } from "../waves";
import { POOL_OFFER_WAVES } from "../vocab";

const VENUE = { lat: 51.3618, lng: -0.1945 };
const north = (miles: number) => ({ lat: VENUE.lat + (miles * KM_PER_MILE) / ((6371 * Math.PI) / 180), lng: VENUE.lng });
const KICKOFF = londonDateTimeToUtc("2026-12-08", "19:00"); // Tuesday
const NOW = londonDateTimeToUtc("2026-12-08", "10:00");
const MIN = 60_000;

const ctx: PoolMatchContext = {
  matchId: "m1",
  orgId: "club",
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
  userId: "u1",
  status: "active",
  consentAt: new Date("2026-10-01T00:00:00Z"),
  hasPhone: true,
  maxMiles: 3,
  area: north(1),
  sports: [{ sport: "football", formats: [5, 7], level: null }],
  availability: [{ day: 2, fromMin: 18 * 60, toMin: 22 * 60 }],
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

describe("the switch: POOL_NEAR_MISS_ENABLED, off unless explicitly on", () => {
  const saved = process.env[POOL_NEAR_MISS_ENV];
  afterEach(() => {
    if (saved === undefined) delete process.env[POOL_NEAR_MISS_ENV];
    else process.env[POOL_NEAR_MISS_ENV] = saved;
  });
  it.each([
    [undefined, false],
    ["", false],
    ["0", false],
    ["off", false],
    ["1", true],
    ["true", true],
    ["ON", true],
    [" yes ", true],
  ])("%s -> %s", (v, want) => {
    delete process.env[POOL_NEAR_MISS_ENV];
    expect(isPoolNearMissEnabled(v === undefined ? {} : { [POOL_NEAR_MISS_ENV]: v })).toBe(want);
  });
  it("a passed env without the key reads the process env", () => {
    process.env[POOL_NEAR_MISS_ENV] = "1";
    expect(isPoolNearMissEnabled({})).toBe(true);
  });
});

describe("the hard limit and the wave number", () => {
  it("15 miles, one named constant", () => expect(POOL_NEAR_MISS_MAX_MILES).toBe(15));
  it("wave 3, and the stored waves allow it", () => {
    expect(POOL_FURTHER_WAVE).toBe(3);
    expect(POOL_OFFER_WAVES).toContain(3);
    expect(isFurtherOffer({ wave: 3 })).toBe(true);
    expect(isFurtherOffer({ wave: 2 })).toBe(false);
  });
});

describe("who is a further candidate: every normal rule, only the distance changed", () => {
  it("the 7 Dec case: 11.7 miles with a limit of 3 is further, not eligible", () => {
    const r = row({ userId: "far", area: north(11.7) });
    expect(candidateExclusion(ctx, r, NOW)).toBe("too-far");
    expect(candidateExclusion(ctx, r, NOW, "further")).toBeNull();
    const s = selectCandidates(ctx, [r], NOW, NOW, { further: true });
    expect(s.eligible).toEqual([]);
    expect(s.further?.map((c) => c.userId)).toEqual(["far"]);
    expect(s.further?.[0].distanceMiles).toBeCloseTo(11.7, 1);
  });

  it("within his own limit he is a normal candidate, never a further one", () => {
    const r = row({ area: north(2) });
    expect(candidateExclusion(ctx, r, NOW, "further")).toBe("too-far");
    const s = selectCandidates(ctx, [r], NOW, NOW, { further: true });
    expect(s.eligible.map((c) => c.userId)).toEqual(["u1"]);
    expect(s.further).toEqual([]);
  });

  it("beyond the hard limit: nobody", () => {
    const r = row({ area: north(POOL_NEAR_MISS_MAX_MILES + 0.5) });
    expect(candidateExclusion(ctx, r, NOW, "further")).toBe("too-far");
    expect(selectCandidates(ctx, [r], NOW, NOW, { further: true }).further).toEqual([]);
  });

  it("exactly at the hard limit counts", () => {
    expect(candidateExclusion(ctx, row({ maxMiles: 10, area: north(POOL_NEAR_MISS_MAX_MILES) }), NOW, "further")).toBeNull();
  });

  it("no area: nobody", () => expect(candidateExclusion(ctx, row({ area: null }), NOW, "further")).toBe("too-far"));

  const others: Array<[string, Partial<PoolCandidateRow>, string]> = [
    ["paused or stopped", { status: "paused" }, "not-active"],
    ["no consent", { consentAt: null }, "no-consent"],
    ["no phone", { hasPhone: false }, "no-phone"],
    ["another sport", { sports: [{ sport: "padel", formats: [], level: null }] }, "sport"],
    ["another format", { sports: [{ sport: "football", formats: [11], level: null }] }, "format"],
    ["not free that day", { availability: [{ day: 3, fromMin: 0, toMin: 24 * 60 }] }, "not-available"],
    ["already a member", { isClubMember: true }, "club-member"],
    ["already on the match", { onThisMatch: true }, "on-match"],
    ["blocked", { blocked: true }, "blocked"],
    ["already offered this game", { alreadyOffered: true }, "already-offered"],
    ["another game then", { busyGames: [{ kickoff: KICKOFF, durationMins: 60 }] }, "busy"],
  ];
  it.each(others)("%s still rules him out", (_n, o, want) => {
    const r = row({ area: north(11.7), ...o });
    expect(candidateExclusion(ctx, r, NOW, "further")).toBe(want);
    expect(selectCandidates(ctx, [r], NOW, NOW, { further: true }).further).toEqual([]);
  });

  it("his caps still rule him out", () => {
    const ledger = [0, 1, 2, 3, 4, 5].map((i) => ({ orgId: `c${i}`, at: new Date(NOW.getTime() - (i + 1) * 3600_000), outcome: "declined" as const, resolvedAt: null }));
    const r = row({ area: north(11.7), ledger });
    expect(candidateExclusion(ctx, r, NOW, "further")).not.toBeNull();
  });

  it("switched off: no further list at all, and the eligible list is unchanged", () => {
    const rows = [row({ userId: "near", area: north(1) }), row({ userId: "far", area: north(11.7) })];
    const off = selectCandidates(ctx, rows, NOW);
    expect(off.further).toBeUndefined();
    expect(off.eligible.map((c) => c.userId)).toEqual(["near"]);
    expect(off.excluded).toEqual({ "too-far": 1 });
    const on = selectCandidates(ctx, rows, NOW, NOW, { further: true });
    expect(on.eligible).toEqual(off.eligible);
    expect(on.excluded).toEqual(off.excluded);
  });

  it("the match gate closes the further list too", () => {
    const s = selectCandidates({ ...ctx, poolOpen: false }, [row({ area: north(11.7) })], NOW, NOW, { further: true });
    expect(s.gate).toBe("pool-closed");
    expect(s.further ?? []).toEqual([]);
  });
});

describe("furtherWave: only after the in-range players have had their chance", () => {
  const wave1At = londonDateTimeToUtc("2026-12-08", "10:00");
  const cutoff = londonDateTimeToUtc("2026-12-08", "15:00");
  const base = {
    on: true,
    sent: false,
    placesOpen: 4,
    further: 5,
    offersSoFar: 2,
    inRangeOffered: 2,
    inRangeFirstSentAt: wave1At as Date | null,
    inRangeOpen: 2,
    inRangeLeft: 0,
    cutoff,
    now: new Date(wave1At.getTime() + MIN),
  };
  const later = new Date(wave1At.getTime() + 2 * POOL_ROUND.secondWaveAfterMins * MIN);

  it("the 7 Dec case: 2 in range for 4 places, wave 1 delivered: the in-range players cannot fill, so it goes now", () => {
    expect(furtherWave(base)).toEqual({ kind: "send", size: 4 });
  });

  it("nobody in range at all: it goes now (there is nobody to go first)", () => {
    expect(furtherWave({ ...base, offersSoFar: 0, inRangeOffered: 0, inRangeFirstSentAt: null, inRangeOpen: 0 })).toEqual({ kind: "send", size: 4 });
  });

  it("in-range players still to be asked in wave 1: they go first", () => {
    expect(furtherWave({ ...base, offersSoFar: 0, inRangeOffered: 0, inRangeFirstSentAt: null, inRangeOpen: 0, inRangeLeft: 3 })).toEqual({ kind: "none", reason: "in-range-first" });
  });

  it("wave 1 queued but not delivered yet: wait for it", () => {
    expect(furtherWave({ ...base, inRangeFirstSentAt: null })).toEqual({ kind: "none", reason: "in-range-first" });
  });

  it("the in-range players could fill: wait one wave interval after the second wave's time", () => {
    const r = furtherWave({ ...base, placesOpen: 2, inRangeOpen: 2 });
    expect(r).toEqual({ kind: "wait", at: later });
  });

  it("then it goes, sized like a first wave for the places still open", () => {
    expect(furtherWave({ ...base, placesOpen: 2, inRangeOpen: 2, now: later })).toEqual({ kind: "send", size: POOL_ROUND.firstWave });
  });

  it("in-range players still unasked count toward filling", () => {
    expect(furtherWave({ ...base, inRangeOpen: 2, inRangeLeft: 2 }).kind).toBe("wait");
  });

  it("never past the round's eight offers", () => {
    expect(furtherWave({ ...base, offersSoFar: 6 })).toEqual({ kind: "send", size: 2 });
    expect(furtherWave({ ...base, offersSoFar: POOL_ROUND.maxOffers })).toEqual({ kind: "none", reason: "round-full" });
  });

  it("never more than the further players there are", () => {
    expect(furtherWave({ ...base, further: 1 })).toEqual({ kind: "send", size: 1 });
  });

  const nones: Array<[string, Partial<typeof base>, string]> = [
    ["switched off", { on: false }, "off"],
    ["once per round", { sent: true }, "sent"],
    ["no place open", { placesOpen: 0 }, "filled"],
    ["nobody further", { further: 0 }, "nobody"],
    ["at the cut-off", { now: cutoff }, "too-late"],
  ];
  it.each(nones)("%s: nothing", (_n, o, reason) => expect(furtherWave({ ...base, ...o })).toEqual({ kind: "none", reason }));

  it("a later wave due past the cut-off: nothing", () => {
    expect(furtherWave({ ...base, placesOpen: 2, cutoff: new Date(later.getTime() - MIN) })).toEqual({ kind: "none", reason: "too-late" });
  });
});

describe("offerCountsByReach: the match page's counts", () => {
  it("only offers that reached people, nearby and further apart", () => {
    const sent = new Date();
    expect(
      offerCountsByReach([
        { wave: 1, sentAt: sent },
        { wave: 2, sentAt: sent },
        { wave: 1, sentAt: null },
        { wave: 3, sentAt: sent },
        { wave: 3, sentAt: sent },
        { wave: 3, sentAt: null },
      ]),
    ).toEqual({ nearby: 2, further: 2 });
  });
});
