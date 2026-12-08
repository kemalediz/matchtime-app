/**
 * GAMES A LITTLE BEYOND A PLAYER'S OWN LIMIT (Kemal, 8 Dec 2026, "option
 * 3"). PURE: no database, no clock of its own.
 *
 * Why: a pool ask only reached players within their own travel distance
 * (`PoolProfile.maxMiles`), and most people leave the default of 3 miles.
 * On 7 Dec a 4-place ask reached 2 people while an active pool member 11.7
 * miles away got nothing. Now, once the in-range players have had their
 * chance, the round has ONE MORE WAVE, the "further" wave
 * (`POOL_FURTHER_WAVE`): players whose own limit the venue is beyond, but
 * no further than `POOL_NEAR_MISS_MAX_MILES` from it, get the offer as a
 * question ("This game is 11.7 miles away, further than your 3 miles. Want
 * it anyway?").
 *
 *   Who        every rule the normal offer has (`matching-rules.ts`
 *              `candidateExclusion`), with only the distance rule changed:
 *              beyond his own limit AND within the hard limit. One offer
 *              per game per person (the same unique index).
 *   When       `waves.ts` `furtherWave`: after the in-range players' first
 *              wave has gone, either at once when they cannot fill the
 *              places, or one wave interval after the second wave's time.
 *              Never past the club's cut-off; never past the round's
 *              eight offers.
 *   The DM     the usual offer, with one line on top saying how far the
 *              game is and what his own limit is (`offer-copy.ts`
 *              `poolOfferText`, words in `i18n/pool-near-miss.*`). His
 *              answer goes through the usual reply path.
 *   Reporting  the match page counts these apart ("2 nearby players and 3
 *              a little further").
 *
 * THE SWITCH: POOL_NEAR_MISS_ENABLED, OFF unless explicitly on (1, true,
 * on or yes), like every new pool flow (`guest-group-invite-flag.ts`).
 * Apply `prisma/migrations/20261208150000_pool_further_wave` first: it
 * lets "PoolOffer"."wave" be 3. With the switch off nothing here runs and
 * no wider area is read.
 */

/** The farthest a "further" offer may be from the venue, in miles. */
export const POOL_NEAR_MISS_MAX_MILES = 15;

/** The wave number a "further" offer is stored with ("PoolOffer"."wave"). */
export const POOL_FURTHER_WAVE = 3 as const;

export const POOL_NEAR_MISS_ENV = "POOL_NEAR_MISS_ENABLED";

type Env = Record<string, string | undefined>;

/** Read per call. A key the passed env does not carry is read from the
 *  process env, so a caller that passes `{}` still reads the real flag. */
export function isPoolNearMissEnabled(env: Env = process.env): boolean {
  const v = env[POOL_NEAR_MISS_ENV] ?? process.env[POOL_NEAR_MISS_ENV];
  return /^(1|true|on|yes)$/i.test((v ?? "").trim());
}

/** Miles as an offer shows them: to a tenth, at least 0.1 (`offer-copy.ts`
 *  `milesLabel` writes this number). "Beyond his limit" is judged on it, so
 *  a DM never says "3 miles away, further than your 3 miles" (review 4). */
export function displayMiles(miles: number): number {
  return Math.max(0.1, Math.round(miles * 10) / 10);
}

/** His limit to show on a further offer (the DM, the offer page, the facts
 *  reply), or null: a normal offer, no distance known (an unproved page),
 *  or he has since raised his own limit to cover it. */
export function furtherLimitOf(o: { wave: number; distanceMiles: number | null; maxMiles: number | null | undefined }): number | null {
  if (o.wave !== POOL_FURTHER_WAVE || o.distanceMiles == null || o.maxMiles == null) return null;
  return displayMiles(o.distanceMiles) > o.maxMiles ? o.maxMiles : null;
}

/**
 * After a full look found nobody further, how long before the round looks
 * again (review 3: no candidate read on every poll until the cut-off).
 * The mark is the open ask's own `updatedAt`, which nothing else writes
 * while the ask is open (it only changes again when it closes): a later
 * `updatedAt` than its creation means "nobody further, at that time".
 */
export const NEAR_MISS_RECHECK_MINS = 30;
/** Creation writes `createdAt` and `updatedAt` a moment apart. */
const MARK_SLACK_MS = 2_000;

export function furtherRecheckDue(a: { createdAt: Date; updatedAt: Date; now: Date }): boolean {
  const marked = a.updatedAt.getTime() - a.createdAt.getTime() > MARK_SLACK_MS;
  return !marked || a.now.getTime() - a.updatedAt.getTime() >= NEAR_MISS_RECHECK_MINS * 60_000;
}

/** Is this offer a "further" one (beyond his own limit)? */
export function isFurtherOffer(o: { wave: number }): boolean {
  return o.wave === POOL_FURTHER_WAVE;
}

/** The match page's counts of a round's offers that reached people. */
export function offerCountsByReach(offers: ReadonlyArray<{ wave: number; sentAt: Date | null }>): { nearby: number; further: number } {
  const sent = offers.filter((o) => o.sentAt);
  const further = sent.filter(isFurtherOffer).length;
  return { nearby: sent.length - further, further };
}
