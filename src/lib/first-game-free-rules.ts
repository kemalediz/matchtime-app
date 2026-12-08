/**
 * A NEWCOMER'S FIRST GAME IS FREE (Kemal, 8 Dec 2026 23:21: "the system
 * should recognise the 1st match of local players and never send any
 * payment link to them, i don't need to mark them as free"). Pure rules:
 * no database, no clock. The reads are in first-game-free.ts.
 *
 * WHICH CLUBS: only a club that promises it publicly. Sutton FC made it
 * permanent on 2026-11-12 and the /play line, the link preview card and
 * the game picture say "First game free" for Sutton alone
 * (`pool/campaign-game-line.ts` reads this list). Another club never gets
 * it by accident: its organisers would be paying for it.
 *
 * WHO: a player whose place on this match is his first CONFIRMED place at
 * the club, i.e. he has no CONFIRMED attendance at an earlier, non-cancelled
 * match of the same club, not counting one his guest record says he never
 * played (no-show, late-cancel, withdrawn: pool/no-shows.ts). Anyone can be
 * new: a pool player, a friend-link joiner, a newcomer in the group. Not the collector, not a monthly regular, not
 * someone already paid or free. Not a partner club's guest on this match:
 * he is not a local newcomer (Kemal, 8 Dec 2026).
 *
 * WHAT: at release, no pay link and a free place stamped with reason
 * `first-game-free` (fee-waiver-rules.ts), so the chase, /collect and the
 * pay page treat him as free. At send time a queued link to a first game is
 * dropped (pay-link-job-rules.ts).
 */

/** Sutton Football Club (production org id). */
export const SUTTON_FC_ORG_ID = "cmnnwhdx30000zfr85q18lyy9";

/** The clubs that give a newcomer's first game free. */
export const FIRST_GAME_FREE_ORG_IDS: ReadonlySet<string> = new Set([SUTTON_FC_ORG_ID]);

export function clubGivesFirstGameFree(orgId: string | null | undefined): boolean {
  return !!orgId && FIRST_GAME_FREE_ORG_IDS.has(orgId);
}

/** `GuestPlace.result` values for an earlier game he did not play: it does
 *  not count as played (pool/vocab.ts GUEST_RESULTS). */
export const UNPLAYED_GUEST_RESULTS = ["no-show", "late-cancel", "withdrawn"] as const;
