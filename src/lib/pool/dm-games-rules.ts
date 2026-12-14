/**
 * A PLAYER-LIST MEMBER'S OWN DM: WHICH GAMES HE IS TOLD ABOUT (Kemal,
 * 14 Dec 2026, T606). PURE: no database, no clock of its own.
 *
 * Why: Adam (on the player list, 1-mile limit, in no club) forwarded a
 * newsletter about Sutton's Tuesday 7-a-side and asked "Can you sign me up
 * for this?". MatchTime said nothing: the private reply path only ran for
 * someone holding an offer, and DM help needs a club. Now the pool's own
 * DM reader (`reply-reader.ts`) says "play" ("sign me up", "when's the
 * next game?") or "question", and `dm-games.ts` answers from his profile
 * and the open games near him. The four screens of the approved mock-ups:
 *
 *   1  nothing in his range, the nearest open game a little beyond it
 *      (within `POOL_NEAR_MISS_MAX_MILES`, only with POOL_NEAR_MISS_ENABLED
 *      on, Kemal's decision 4): one game, said as "further than your X
 *      mile", stored as a FURTHER offer (wave 3).
 *   2  open games within his own distance: the soonest, up to
 *      `POOL_DM_GAMES_LISTED`, each a normal offer (wave 1).
 *   3  nothing open: his settings, and the link to change them.
 *   4  a question his profile and the open games don't answer.
 *
 * Every offer is a REAL `PoolOffer`, so his YES goes through `accept.ts`
 * with every check it has. Which games: every rule a normal offer has
 * (`matching-rules.ts` `candidateExclusion` and the match gate), the
 * game's places open and before its club's cut-off, a club whose pool
 * switch is on. A club that has NOT asked the player list for that game is
 * asked first (Kemal, 14 Dec 10:58, replacing decision 2): `planDmGames`
 * says which, and `player-request.ts` asks its organisers. He ASKED, so the day and week caps (which stop MatchTime
 * writing to him unasked too often) do not hold this answer back; a club
 * he said no to in the last 14 days stays out (`caps.ts`
 * `inDeclineCooldown`).
 */
import { inDeclineCooldown, londonDayKey } from "./caps";
import { candidateExclusion, matchGate, type PoolCandidateRow, type PoolMatchContext, type PoolReach } from "./matching-rules";
import { POOL_FURTHER_WAVE } from "./near-miss";

/** At most this many games in one reply (screen 2). */
export const POOL_DM_GAMES_LISTED = 3;
/** Games this far ahead are looked at. */
export const POOL_DM_HORIZON_DAYS = 14;

/** How many replies of each kind he can get in one London day, each one a
 *  `SentNotification` key (as `reply.ts` limits its own lines). */
export const POOL_DM_REPLIES_PER_DAY = Object.freeze({ games: 4, "cant-help": 2, "profile-off": 1 });
export type PoolDmReplyKind = keyof typeof POOL_DM_REPLIES_PER_DAY;

/** Every rule a normal offer has, but the day and week caps. Null: not
 *  this game. "further": beyond his own limit, within the hard limit,
 *  only with the near-miss switch on. */
export function dmGameReach(ctx: PoolMatchContext, row: PoolCandidateRow, now: Date, nearMissOn: boolean): PoolReach | null {
  if (matchGate(ctx, now)) return null;
  const asked = { ...row, ledger: [] };
  const own = candidateExclusion(ctx, asked, now, "own");
  const reach: PoolReach | null = own === null ? "own" : own === "too-far" && nearMissOn && candidateExclusion(ctx, asked, now, "further") === null ? "further" : null;
  if (!reach) return null;
  return inDeclineCooldown(row.ledger, ctx.orgId, now) ? null : reach;
}

/** A game still open to someone new: places open, before the club's cut-off. */
export function dmGameOpen(a: { now: Date; cutoff: Date; placesOpen: number }): boolean {
  return a.placesOpen > 0 && a.now.getTime() < a.cutoff.getTime();
}

export interface DmGame {
  matchId: string;
  orgId: string;
  kickoff: Date;
  distanceMiles: number;
  reach: PoolReach;
}

export type DmGamesChoice = { kind: "in-range"; games: DmGame[] } | { kind: "further"; game: DmGame } | { kind: "none" };

const byId = (a: DmGame, b: DmGame) => (a.matchId < b.matchId ? -1 : a.matchId > b.matchId ? 1 : 0);

/** His own distance first, the soonest; else the nearest a little further; else none. */
export function pickDmGames(games: readonly DmGame[]): DmGamesChoice {
  const own = games
    .filter((g) => g.reach === "own")
    .sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime() || a.distanceMiles - b.distanceMiles || byId(a, b));
  if (own.length > 0) return { kind: "in-range", games: own.slice(0, POOL_DM_GAMES_LISTED) };
  const further = games
    .filter((g) => g.reach === "further")
    .sort((a, b) => a.distanceMiles - b.distanceMiles || a.kickoff.getTime() - b.kickoff.getTime() || byId(a, b));
  return further.length > 0 ? { kind: "further", game: further[0] } : { kind: "none" };
}

/** The wave a real offer is stored with: a normal one, or the further wave. */
export function dmOfferWave(reach: PoolReach): 1 | typeof POOL_FURTHER_WAVE {
  return reach === "further" ? POOL_FURTHER_WAVE : 1;
}

/** "2" from a numbered list (1-based), or null. */
export function listedPick(listed: readonly string[], pick: number): string | null {
  if (!Number.isInteger(pick) || pick < 1 || pick > listed.length) return null;
  return listed[pick - 1];
}

/** The rate-limit keys for one kind of reply on `now`'s London day. */
/** A club's "no" to him is remembered this long: no asking it again each
 *  week for another game (review of 2087fa76). */
export const POOL_CLUB_NO_MEMORY_DAYS = 14;

export function dmReplySlotKeys(kind: PoolDmReplyKind, userId: string, now: Date): string[] {
  const day = londonDayKey(now);
  return Array.from({ length: POOL_DM_REPLIES_PER_DAY[kind] }, (_, i) => `pool-dm:${kind}:${userId}:${day}:${i + 1}`);
}

/** A game with what its club has said: an open pool ask for it, and his
 *  own request to that club, if any (`PoolPlayerRequest.status`). */
export interface PlannedDmGame extends DmGame {
  clubAsked: boolean;
  /** That open club ask: an offer goes ON it (review of 2087fa76). */
  clubAskId?: string | null;
  request: "pending" | "approved" | "declined" | "expired" | null;
}

export type DmGamesPlan =
  /** Offer now: games whose club asked the player list (screens 1 and 2). */
  | { kind: "offer"; games: PlannedDmGame[] }
  /** Ask this game's organisers first (Kemal, 14 Dec 10:58). */
  | { kind: "request"; game: PlannedDmGame }
  /** Already asked, still waiting: tell him so again, no second ask. */
  | { kind: "pending"; game: PlannedDmGame }
  | { kind: "none" };

/**
 * Which answer (Kemal, 14 Dec 10:58). A game whose club asked the player
 * list is offered at once: his own distance first, else the nearest a
 * little further (`pickDmGames`). Otherwise ONE club is asked first, for
 * the game `pickDmGames` would pick among the rest; one already asked and
 * waiting is said again. A club that said no or did not answer is not
 * asked again for that game; an approved one already holds his offer.
 */
export function planDmGames(games: readonly PlannedDmGame[]): DmGamesPlan {
  const byId = new Map(games.map((g) => [g.matchId, g]));
  const back = (g: DmGame) => byId.get(g.matchId) as PlannedDmGame;
  const now = pickDmGames(games.filter((g) => g.clubAsked));
  if (now.kind === "in-range") return { kind: "offer", games: now.games.map(back) };
  if (now.kind === "further") return { kind: "offer", games: [back(now.game)] };
  const pending = pickDmGames(games.filter((g) => !g.clubAsked && g.request === "pending"));
  const open = pickDmGames(games.filter((g) => !g.clubAsked && g.request === null));
  const first = (c: DmGamesChoice) => (c.kind === "in-range" ? c.games[0] : c.kind === "further" ? c.game : null);
  const p = first(pending);
  if (p) return { kind: "pending", game: back(p) };
  const r = first(open);
  return r ? { kind: "request", game: back(r) } : { kind: "none" };
}

/** A request not answered by the club's cut-off ends "expired". */
export function requestCutoffPassed(a: { now: Date; cutoff: Date }): boolean {
  return a.now.getTime() >= a.cutoff.getTime();
}
