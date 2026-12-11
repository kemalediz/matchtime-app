/**
 * /admin/players?player=<userId>: the Players page showing ONE player's
 * row (T589, Kemal, 11 Dec 2026). The organisers' "new player joined"
 * notice links here so the name can be typed straight in.
 *
 * The filter is a user id, never a phone number. It only ever narrows the
 * rows the club's own /api/players returned: an id that is not among them
 * (unknown, or another club's player) shows the whole list, so nothing of
 * another club can be shown through it. Pure.
 */
export const PLAYER_FILTER_PARAM = "player";

/** The Players page filtered to one player. */
export function adminPlayerPath(userId: string): string {
  return `/admin/players?${PLAYER_FILTER_PARAM}=${encodeURIComponent(userId)}`;
}

/** The one player id in the query, or null (none, empty, or repeated). */
export function playerFilterId(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return id ? id : null;
}

export function filterPlayersTo<T extends { id: string }>(
  players: T[],
  id: string | null,
): { rows: T[]; filtered: boolean } {
  if (!id) return { rows: players, filtered: false };
  const one = players.filter((p) => p.id === id);
  return one.length > 0 ? { rows: one, filtered: true } : { rows: players, filtered: false };
}
