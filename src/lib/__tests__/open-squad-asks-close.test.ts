/**
 * PARTNER AND POOL ASKS FOR AN OPEN SQUAD.
 *
 * #623 (2026-11-17): an open squad's ask never closed as "filled", so the
 * next volunteer never heard the place had gone. The review of #639
 * (2026-11-29) changed that: with no upper bound, "2 places" posted to a
 * partner group could confirm 6 paying guests. An open squad's ask is now
 * bounded by the number it asked for, like a fixed squad's: it closes as
 * filled once the ROUND has its number, above the minimum and below it.
 *
 * What #623 also protected is kept: an open squad's `placesOpen` is only
 * the automatic count (the shortfall below the minimum, 0 at or above
 * it), so it never closes an open squad's ask. Only the round's own
 * number does.
 */
import { describe, expect, it } from "vitest";
import { canAsk, closeReason } from "../partner-ask-rules";
import { poolAskCloseReason, poolAskRefusal } from "../pool/round-rules";
import { requestedAskPlaces } from "../open-squad";

const NOW = new Date("2026-11-20T12:00:00Z");
const KICKOFF = new Date("2026-11-23T20:15:00Z");

describe("a partner ask", () => {
  const base = {
    status: "posted",
    now: NOW,
    postBy: KICKOFF,
    closesAt: KICKOFF,
    matchDate: KICKOFF,
    matchStatus: "UPCOMING",
    partnershipStatus: "active",
    placesOpen: 0,
    roundPlaced: 2,
    roundWanted: 2,
  } as Parameters<typeof closeReason>[0];

  it("open squad: the round's number reached is 'filled'", () => {
    expect(closeReason({ ...base, openSquad: true })).toBe("filled");
  });
  it("open squad below its minimum: an ask for the shortfall is 'filled' once the shortfall is met", () => {
    expect(closeReason({ ...base, openSquad: true, placesOpen: 0, roundPlaced: 3, roundWanted: 3 })).toBe("filled");
  });
  it("open squad: at or above the minimum (no automatic place open) is NOT filled while the round is short", () => {
    expect(closeReason({ ...base, openSquad: true, placesOpen: 0, roundPlaced: 1, roundWanted: 2 })).toBeNull();
  });
  it("open squad: still closes at kickoff and for a cancelled game", () => {
    expect(closeReason({ ...base, openSquad: true, roundPlaced: 0, now: KICKOFF })).toBe("kickoff");
    expect(closeReason({ ...base, openSquad: true, matchStatus: "CANCELLED" })).toBe("match-cancelled");
  });
  it("off: 'filled', as before (the round's number, or no place open)", () => {
    expect(closeReason(base)).toBe("filled");
    expect(closeReason({ ...base, roundPlaced: 0 })).toBe("filled");
  });
});

describe("a pool ask", () => {
  const base = { now: NOW, kickoff: KICKOFF, matchLive: true, poolOpen: true, roundPlaced: 2, roundWanted: 2, placesOpen: 0 };
  it("open squad: 'filled' at the round's number, never for the automatic count alone", () => {
    expect(poolAskCloseReason({ ...base, openSquad: true })).toBe("filled");
    expect(poolAskCloseReason({ ...base, openSquad: true, roundPlaced: 1 })).toBeNull();
  });
  it("off: as before", () => {
    expect(poolAskCloseReason(base)).toBe("filled");
    expect(poolAskCloseReason({ ...base, roundPlaced: 0 })).toBe("filled");
  });
  it("open squad: the pool switched off still closes it", () => {
    expect(poolAskCloseReason({ ...base, openSquad: true, poolOpen: false })).toBe("switched-off");
  });
});

/**
 * Item 3 of the review of #639: a FILLED open-squad ask is closed, so a
 * second request is not blocked by "already-open" (partner) or
 * "round-open" (pool). The caps themselves are unchanged.
 */
describe("a second request once an open-squad ask has filled", () => {
  const req = requestedAskPlaces({ openSquad: true, toFill: 0 });

  it("partner: the filled ask no longer counts as open for the pair", () => {
    const filled = closeReason({
      status: "posted",
      now: NOW,
      postBy: KICKOFF,
      closesAt: KICKOFF,
      matchDate: KICKOFF,
      matchStatus: "UPCOMING",
      partnershipStatus: "active",
      placesOpen: 0,
      roundPlaced: 2,
      roundWanted: 2,
      openSquad: true,
    });
    expect(filled).toBe("filled");
    const base = {
      partnershipStatus: "active",
      via: "hq" as const,
      requesterRole: "OWNER" as const,
      isNextMatch: true,
      matchStatus: "UPCOMING",
      matchHistorical: false,
      now: NOW,
      postBy: KICKOFF,
      partnerAsksToday: 1,
      placesOpen: req.room,
      places: req.ask,
    };
    // Closed: nothing open for the pair, so it is asked again.
    expect(canAsk({ ...base, openAskForPair: false })).toEqual({ ok: true });
    // While it was still open the second request was "already-open", as before.
    expect(canAsk({ ...base, openAskForPair: true })).toEqual({ ok: false, refusal: "already-open" });
  });

  it("pool: a filled ask is not 'round-open'; the weekly cap still counts it", () => {
    const base = {
      poolOpen: true,
      organiser: true,
      gate: null,
      now: NOW,
      cutoff: KICKOFF,
      placesOpen: req.room,
      places: req.ask,
      matchId: "m1",
      eligible: 5,
    };
    expect(poolAskRefusal({ ...base, clubAsks: [{ matchId: "m1", status: "filled", createdAt: NOW }] })).toBeNull();
    expect(poolAskRefusal({ ...base, clubAsks: [{ matchId: "m1", status: "open", createdAt: NOW }] })).toBe("round-open");
  });
});
