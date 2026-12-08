/**
 * A POOL ROUND'S WAVES AND SEND TIMES (slice L4, 2026-10-24). PURE.
 *
 * Approved spec, "Limits": a round asks up to 8 pool players, about 4
 * first, the rest only if places are still open. The numbers are rules.ts
 * `POOL_ROUND`. No night hold (Kemal, 2026-10-29): a wave goes when it is
 * due, at any hour.
 *
 *   firstWaveSize  about 4 (`POOL_ROUND.firstWave`), never fewer than the
 *                  places asked for, never more than `maxOffers`
 *                  (decision L4.4).
 *   secondWave     the rest (`maxOffers` minus the first wave), sent
 *                  `secondWaveAfterMins` after the first, only while places
 *                  are open and before the club's cut-off. Its players are
 *                  chosen THEN, by the same filters and caps, not reserved
 *                  at the first wave: a person may have been offered
 *                  another game meanwhile.
 *   offerEndsAt    when a sent offer stops being open: KICKOFF (Kemal,
 *                  2026-11-09: "it shouldn't expire until the match start
 *                  time"). There is no clock of its own and the club's
 *                  cut-off does not end it: the cut-off only stops anything
 *                  NEW going out (a first or second wave, a new ask). The
 *                  round ending first (filled, called off, cancelled, the
 *                  pool switched off) ends it earlier, `round-rules.ts`
 *                  `poolAskCloseReason`.
 *
 *   furtherWave    the FURTHER wave (`near-miss.ts`, Kemal 8 Dec 2026):
 *                  players the venue is a little beyond the limit of, once
 *                  the in-range players have had their chance. Once per
 *                  round. Not before wave 1 has reached people (unless
 *                  nobody is in range at all); then AT ONCE when the
 *                  in-range players cannot fill the places (those still
 *                  answering plus those still to be asked are fewer than
 *                  the places open), otherwise one wave interval after the
 *                  second wave's time (wave 1 + 2 x `secondWaveAfterMins`).
 *                  Sized like a first wave for the places still open,
 *                  within the round's `maxOffers`. Its players are chosen
 *                  THEN, by the same filters and caps.
 *
 * The cut-off is the partner ask's (`askWindows(kickoff, cutoffHours).postBy`
 * in partner-ask-rules.ts); the caller passes it.
 */
import { POOL_ROUND } from "./rules";

const MIN_MS = 60_000;

/** How many to offer in the first wave, from `candidates` eligible players. */
export function firstWaveSize(candidates: number, places: number): number {
  if (places <= 0 || candidates <= 0) return 0;
  return Math.min(candidates, POOL_ROUND.maxOffers, Math.max(POOL_ROUND.firstWave, places));
}

export type SecondWave =
  | { kind: "send"; size: number }
  | { kind: "wait"; at: Date }
  | { kind: "none"; reason: "filled" | "round-full" | "too-late" };

/** The second wave's state at `now`. */
export function secondWave(a: { wave1SentAt: Date; wave1Count: number; placesOpen: number; cutoff: Date; now: Date }): SecondWave {
  if (a.placesOpen <= 0) return { kind: "none", reason: "filled" };
  const size = POOL_ROUND.maxOffers - a.wave1Count;
  if (size <= 0) return { kind: "none", reason: "round-full" };
  const due = new Date(a.wave1SentAt.getTime() + POOL_ROUND.secondWaveAfterMins * MIN_MS);
  if (due.getTime() >= a.cutoff.getTime()) return { kind: "none", reason: "too-late" };
  if (a.now.getTime() < due.getTime()) return { kind: "wait", at: due };
  return { kind: "send", size };
}

export type FurtherWave =
  | { kind: "send"; size: number }
  | { kind: "wait"; at: Date }
  | { kind: "none"; reason: "off" | "sent" | "filled" | "nobody" | "round-full" | "too-late" | "in-range-first" };

/** The further wave's state at `now` (see the header). */
export function furtherWave(a: {
  /** POOL_NEAR_MISS_ENABLED. */
  on: boolean;
  /** This round already has its further wave. */
  sent: boolean;
  placesOpen: number;
  /** Further candidates who pass every rule now. */
  further: number;
  /** Every offer of the round so far, any wave. */
  offersSoFar: number;
  /** The round's in-range offers (waves 1 and 2). */
  inRangeOffered: number;
  /** When the first in-range offer reached someone; null: none yet. */
  inRangeFirstSentAt: Date | null;
  /** In-range offers still unanswered (sent or not). */
  inRangeOpen: number;
  /** In-range candidates who pass every rule now and were not asked yet. */
  inRangeLeft: number;
  cutoff: Date;
  now: Date;
}): FurtherWave {
  if (!a.on) return { kind: "none", reason: "off" };
  if (a.sent) return { kind: "none", reason: "sent" };
  if (a.placesOpen <= 0) return { kind: "none", reason: "filled" };
  if (a.further <= 0) return { kind: "none", reason: "nobody" };
  const room = POOL_ROUND.maxOffers - a.offersSoFar;
  if (room <= 0) return { kind: "none", reason: "round-full" };
  if (a.now.getTime() >= a.cutoff.getTime()) return { kind: "none", reason: "too-late" };
  const send: FurtherWave = { kind: "send", size: Math.min(room, firstWaveSize(a.further, a.placesOpen)) };
  if (a.inRangeOffered === 0) return a.inRangeLeft > 0 ? { kind: "none", reason: "in-range-first" } : send;
  if (!a.inRangeFirstSentAt) return { kind: "none", reason: "in-range-first" };
  if (a.inRangeOpen + a.inRangeLeft < a.placesOpen) return send;
  const due = new Date(a.inRangeFirstSentAt.getTime() + 2 * POOL_ROUND.secondWaveAfterMins * MIN_MS);
  if (due.getTime() >= a.cutoff.getTime()) return { kind: "none", reason: "too-late" };
  if (a.now.getTime() < due.getTime()) return { kind: "wait", at: due };
  return send;
}

/** When an offer for the game at `kickoff` stops being open, unless its
 *  round ends first: the kickoff itself. The one definition: every rule
 *  that asks "is his offer still open?" reads it from here. */
export function offerEndsAt(kickoff: Date): Date {
  return new Date(kickoff.getTime());
}
