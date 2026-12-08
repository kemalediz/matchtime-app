/**
 * MatchTime's synthetic email addresses: the one definition (2026-12-08).
 *
 * Every record MatchTime makes for a player it has not met carries an
 * address nobody can receive mail at:
 *   - `wa-<digits>@placeholder.matchtime`
 *   - `wa-sync+<id>@matchtime.local`, `phone+<id>@matchtime.local`,
 *     `merged-<id>-<ts>@matchtime.local`
 *   - `<slug>@matchday.local`: the legacy seed domain of the first Sutton
 *     regulars (scripts/rebuild-sutton.ts, scripts/migrate-to-sports.ts).
 *     Missing here until 2026-12-08, which made those 30 records look like
 *     people who had given us a real address (Eren merge, Sutton FC).
 *
 * Anything else came from the person. The account guard, the cross-club
 * link, the merge and the admin labels all read this one test.
 */
export const PLACEHOLDER_EMAIL = /@placeholder\.matchtime$|@matchtime\.local$|@matchday\.local$/i;

export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return !email || PLACEHOLDER_EMAIL.test(email);
}
