/**
 * AN ORGANISER'S OWN REQUEST TO FIND PLAYERS, FOR AN OPEN SQUAD (Vets,
 * 28 Nov 2026). "Monday night vets" had 12 or 13 in against a minimum of
 * 12 and asked MatchTime to find more; every partner club was "not asked,
 * you already have enough players" and the pool "every place in this game
 * is taken". An open squad has no squad limit (open-squad.ts), so an
 * organiser's explicit request is always asked. The automatic asks keep
 * the minimum as their rule (`placesToFill`, `askPlacesOpen`).
 */
import { describe, expect, it } from "vitest";
import { OPEN_SQUAD_EXTRA_ASK, OPEN_SQUAD_PICKER_MAX, placesToFill, requestPicker, requestedAskPlaces } from "../open-squad";
import { poolRoundToJoin, poolSweepPlacesOpen } from "../pool/round-rules";
import { canAsk } from "../partner-ask-rules";

describe("requestedAskPlaces (pure)", () => {
  const vets = (confirmed: number) => placesToFill({ openSquad: true, confirmed, maxPlayers: 14, minimum: 12 });

  it("an open squad above its minimum: room without limit, asks for a few more", () => {
    expect(requestedAskPlaces({ openSquad: true, toFill: vets(13) })).toEqual({ room: Number.POSITIVE_INFINITY, ask: OPEN_SQUAD_EXTRA_ASK });
    expect(OPEN_SQUAD_EXTRA_ASK).toBeGreaterThan(0);
  });

  it("an open squad at or far past the match's own maxPlayers: still asked (no squad limit)", () => {
    expect(requestedAskPlaces({ openSquad: true, toFill: vets(14) }).room).toBe(Number.POSITIVE_INFINITY);
    expect(requestedAskPlaces({ openSquad: true, toFill: vets(30) }).ask).toBe(OPEN_SQUAD_EXTRA_ASK);
  });

  it("an open squad short of its minimum: asks for the whole shortfall", () => {
    expect(requestedAskPlaces({ openSquad: true, toFill: vets(6) })).toEqual({ room: Number.POSITIVE_INFINITY, ask: 6 });
  });

  it("a fixed squad: exactly the places open, as today", () => {
    const toFill = placesToFill({ openSquad: false, confirmed: 12, maxPlayers: 14, minimum: 12 });
    expect(requestedAskPlaces({ openSquad: false, toFill })).toEqual({ room: 2, ask: 2 });
    expect(requestedAskPlaces({ openSquad: false, toFill: 0 })).toEqual({ room: 0, ask: 0 });
  });

  it("the automatic rule is unchanged: nothing above an open squad's minimum", () => {
    expect(vets(13)).toBe(0);
  });
});

describe("canAsk with the request's numbers", () => {
  const base = {
    partnershipStatus: "active",
    via: "hq" as const,
    requesterRole: "OWNER" as const,
    isNextMatch: true,
    matchStatus: "UPCOMING",
    matchHistorical: false,
    now: new Date("2026-11-28T10:00:00Z"),
    postBy: new Date("2026-11-30T16:00:00Z"),
    openAskForPair: false,
    partnerAsksToday: 0,
  };
  it("an open squad above its minimum: allowed", () => {
    const r = requestedAskPlaces({ openSquad: true, toFill: 0 });
    expect(canAsk({ ...base, placesOpen: r.room, places: r.ask }).ok).toBe(true);
  });
  it("a full fixed squad: still no-places", () => {
    const r = requestedAskPlaces({ openSquad: false, toFill: 0 });
    expect(canAsk({ ...base, placesOpen: r.room, places: r.ask })).toEqual({ ok: false, refusal: "no-places" });
  });
});

describe("poolRoundToJoin with the request's own number", () => {
  it("no open round: the request's number, never an unbounded room", () => {
    expect(poolRoundToJoin({ openRound: null, placesOpen: Number.POSITIVE_INFINITY, ask: 2 })).toEqual({ roundId: null, places: 2 });
  });
  it("an open round: its number, within the room", () => {
    expect(poolRoundToJoin({ openRound: { roundId: "r", places: 3 }, placesOpen: Number.POSITIVE_INFINITY, ask: 2 })).toEqual({ roundId: "r", places: 3 });
  });
  it("without an ask number: as before", () => {
    expect(poolRoundToJoin({ openRound: null, placesOpen: 4 })).toEqual({ roundId: null, places: 4 });
  });
});

describe("the match page's picker (review of #639, item 4)", () => {
  it("an open squad: up to a real ceiling, starting at the request's number", () => {
    expect(OPEN_SQUAD_PICKER_MAX).toBeGreaterThanOrEqual(10);
    expect(requestPicker({ openSquad: true, room: Number.POSITIVE_INFINITY, ask: 2 })).toEqual({ max: OPEN_SQUAD_PICKER_MAX, start: 2 });
    // A shortfall bigger than the ceiling is still offered whole.
    expect(requestPicker({ openSquad: true, room: Number.POSITIVE_INFINITY, ask: 14 })).toEqual({ max: 14, start: 14 });
  });
  it("a fixed squad: 1 up to the places open, as before", () => {
    expect(requestPicker({ openSquad: false, room: 4, ask: 4 })).toEqual({ max: 4, start: 1 });
    expect(requestPicker({ openSquad: false, room: 0, ask: 0 })).toEqual({ max: 0, start: 1 });
  });
});

describe("the pool sweep's places for a second wave (review of #639, item 2)", () => {
  it("an organiser's open-squad round: its own number less those placed, whatever the automatic count", () => {
    expect(poolSweepPlacesOpen({ openSquad: true, via: "words", automatic: 0, roundWanted: 2, roundPlaced: 0 })).toBe(2);
    expect(poolSweepPlacesOpen({ openSquad: true, via: "page", automatic: 0, roundWanted: 2, roundPlaced: 1 })).toBe(1);
    expect(poolSweepPlacesOpen({ openSquad: true, via: "words", automatic: 0, roundWanted: 2, roundPlaced: 2 })).toBe(0);
  });
  it("a fixed squad, or an old automatic round: the automatic count, as before", () => {
    expect(poolSweepPlacesOpen({ openSquad: false, via: "words", automatic: 3, roundWanted: 2, roundPlaced: 0 })).toBe(3);
    expect(poolSweepPlacesOpen({ openSquad: true, via: "auto", automatic: 0, roundWanted: 2, roundPlaced: 0 })).toBe(0);
  });
});
