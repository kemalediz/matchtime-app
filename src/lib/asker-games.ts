/**
 * THE ASKER'S GAMES, for a DM question (incident 8 Dec 2026).
 *
 * A DM question is answered for one club (`dm-qa.ts` `pickQaOrgAndQuote`),
 * and its context was that club's alone. A player with a place at another
 * club (a partner guest, a pool or friend-link guest, a guest an organiser
 * added, or a member of a second club) asked "is tonight's game on?" from
 * his own club's DM and was told there was no game: his own club had none,
 * and his guest game was only read for the club being answered for
 * (`guest-card/guest-dm.ts` `guestGameBlock`).
 *
 * This block is every game still to come in which he has a place (in the
 * squad or on the bench), at every club, each labelled with its club, soonest
 * first. Facts only, the ones his welcome DM gives a guest (when, format,
 * venue, map, fee, his place); nobody else of the other club, so nothing
 * leaks beyond what a member sees of his own game. The answer's prompt is
 * unchanged: the context does the work.
 */
import { longDayTimeLabel } from "./i18n/dates";
import type { GuestGameFacts } from "./guest-card/copy";

const LIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] as const;
/** A game stays his until it is over (a question on the night), as `liveGuestGames`. */
const UNTIL_OVER_MS = 3 * 3600_000;
const MAX_GAMES = 6;

export interface AskerGame {
  facts: GuestGameFacts;
  status: "CONFIRMED" | "BENCH";
  /** He plays there as a guest (any kind), not as a member. */
  guest: boolean;
}

/** PURE. The block, soonest first as given. */
export function formatAskerGamesBlock(games: readonly AskerGame[]): string {
  if (games.length === 0) return "THE ASKER'S GAMES: he has no place in any game still to come, at any club.";
  const lines = [
    "THE ASKER'S GAMES: every game still to come in which he has a place, at every club he plays for (his own clubs, and any club he plays for as a guest), soonest first:",
  ];
  for (const { facts: f, status, guest } of games) {
    const venue = [f.venue?.trim() || null, f.address?.trim() && f.address.trim() !== f.venue?.trim() ? f.address.trim() : null].filter(Boolean).join(", ");
    const fee = f.fee?.kind === "amount" ? `fee ${f.fee.amount}${f.monthly ? ", pay as you go" : " a player"}` : f.fee?.kind === "free" ? "no fee" : null;
    const parts = [
      `${longDayTimeLabel("en", f.kickoff)} (London)`,
      f.format?.trim() || null,
      `at ${venue || "a venue not set"}`,
      f.mapUrl ? `map ${f.mapUrl}` : null,
      fee,
      `his place: ${status === "CONFIRMED" ? "in the squad" : "on the bench"}`,
    ].filter((p): p is string => !!p);
    lines.push(`- ${f.club} (${guest ? "he plays there as a guest" : "his own club"}): ${parts.join(", ")}`);
  }
  return lines.join("\n");
}

/**
 * His places in games still to come, at every club: his own clubs' games
 * he is IN or on the bench for, and his live guest places (any kind, the
 * one reader `liveGuestGames`). `skipGuestAt`: a club whose guest game the
 * context already shows (`guestGameBlock`), so it is not given twice.
 */
export async function loadAskerGames(userId: string, now: Date, opts: { skipGuestAt?: string | null } = {}): Promise<AskerGame[]> {
  const { db } = await import("./db");
  const { ORDINARY_MEMBER_WHERE } = await import("./guest-membership");
  const { liveGuestGames } = await import("./guest-card/guest-dm");
  const { loadGuestMatchFacts } = await import("./guest-card/facts");

  const own = (await db.membership.findMany({ where: { userId, leftAt: null, ...ORDINARY_MEMBER_WHERE }, select: { orgId: true } })).map((m) => m.orgId);
  const places: Array<{ matchId: string; status: "CONFIRMED" | "BENCH"; guest: boolean }> = [];
  if (own.length) {
    const rows = await db.attendance.findMany({
      where: {
        userId,
        status: { in: ["CONFIRMED", "BENCH"] },
        match: { isHistorical: false, status: { in: [...LIVE] }, date: { gte: new Date(now.getTime() - UNTIL_OVER_MS) }, activity: { orgId: { in: own } } },
      },
      orderBy: { match: { date: "asc" } },
      take: MAX_GAMES,
      select: { matchId: true, status: true },
    });
    for (const r of rows) places.push({ matchId: r.matchId, status: r.status === "BENCH" ? "BENCH" : "CONFIRMED", guest: false });
  }
  for (const g of await liveGuestGames(userId, now)) {
    if (opts.skipGuestAt && g.orgId === opts.skipGuestAt) continue;
    if (places.some((p) => p.matchId === g.matchId)) continue;
    const row = await db.attendance.findUnique({ where: { matchId_userId: { matchId: g.matchId, userId } }, select: { status: true } });
    places.push({ matchId: g.matchId, status: row?.status === "BENCH" ? "BENCH" : "CONFIRMED", guest: true });
  }

  const out: AskerGame[] = [];
  for (const p of places) {
    const facts = await loadGuestMatchFacts(p.matchId);
    if (facts) out.push({ facts, status: p.status, guest: p.guest });
  }
  return out.sort((a, b) => a.facts.kickoff.getTime() - b.facts.kickoff.getTime()).slice(0, MAX_GAMES);
}

export async function loadAskerGamesBlock(userId: string, now: Date, opts: { skipGuestAt?: string | null } = {}): Promise<string> {
  return formatAskerGamesBlock(await loadAskerGames(userId, now, opts));
}
