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
 * This block is every OTHER game still to come in which he has a place (in
 * the squad or on the bench), each labelled with its club, soonest first.
 * The answering club's games are not in it: its UPCOMING MATCH (and a
 * guest's own block) already say them. Facts only; nobody else of the other
 * club, so nothing leaks beyond what a member sees of his own game.
 *
 * The fee: a guest place keeps the guest's fee, as his welcome DM gave it.
 * A game at one of his own clubs shows NO fee: what he owes there depends
 * on him (a monthly regular paid up front, the collector, a waived place),
 * and the guest fee wording would be wrong for each. The answer's prompt is
 * unchanged: the context does the work.
 */
import { longDayTimeLabel } from "./i18n/dates";
import type { PoolFee } from "./pool/offer-copy";
import type { LiveGuestGame } from "./guest-card/guest-dm";

const MAX_GAMES = 6;

export interface AskerGame {
  club: string;
  kickoff: Date;
  format: string | null;
  venue: string | null;
  address: string | null;
  mapUrl: string | null;
  /** A guest place's fee; always null for his own club's game. */
  fee: PoolFee;
  monthly: boolean;
  status: "CONFIRMED" | "BENCH";
  /** He plays there as a guest (any kind), not as a member. */
  guest: boolean;
}

/** PURE. The block, soonest first as given; null with no game (nothing to add). */
export function formatAskerGamesBlock(games: readonly AskerGame[]): string | null {
  if (games.length === 0) return null;
  const lines = [
    "THE ASKER'S GAMES: every game still to come at another club in which he has a place (his other clubs, and any club he plays for as a guest), soonest first:",
  ];
  for (const g of games) {
    const venue = [g.venue?.trim() || null, g.address?.trim() && g.address.trim() !== g.venue?.trim() ? g.address.trim() : null].filter(Boolean).join(", ");
    const fee = !g.guest ? null : g.fee?.kind === "amount" ? `fee ${g.fee.amount}${g.monthly ? ", pay as you go" : " a player"}` : g.fee?.kind === "free" ? "no fee" : null;
    const parts = [
      `${longDayTimeLabel("en", g.kickoff)} (London)`,
      g.format?.trim() || null,
      `at ${venue || "a venue not set"}`,
      g.mapUrl ? `map ${g.mapUrl}` : null,
      fee,
      `his place: ${g.status === "CONFIRMED" ? "in the squad" : "on the bench"}`,
    ].filter((p): p is string => !!p);
    lines.push(`- ${g.club} (${g.guest ? "he plays there as a guest" : "his own club"}): ${parts.join(", ")}`);
  }
  return lines.join("\n");
}

/**
 * His places in games still to come at clubs OTHER than the answering one:
 * his own clubs' games he is IN or on the bench for (live clubs that keep
 * a squad, the filters `pickQaOrgAndQuote` and `loadComingGames` use), and
 * his live guest places (`guestGames`, the caller's `liveGuestGames` read).
 * Never the answering club's current match, nor any game of his own at the
 * answering club. One read for all his own clubs' games.
 */
export async function loadAskerGames(args: {
  userId: string;
  now: Date;
  answeringOrgId: string;
  answeringMatchId: string | null;
  guestGames: readonly LiveGuestGame[];
}): Promise<AskerGame[]> {
  const { userId, now, answeringOrgId, answeringMatchId } = args;
  const { db } = await import("./db");
  const { ORDINARY_MEMBER_WHERE } = await import("./guest-membership");
  const { IN_LIVE_STAGE_CLUB_WHERE } = await import("./club-setup-rules");
  const { LIVE_GAME_STATUSES, GAME_UNTIL_OVER_MS } = await import("./guest-card/guest-dm");
  const { getOrgFeatures } = await import("./org-features");
  const { loadGuestMatchFacts, mapSearchUrl } = await import("./guest-card/facts");
  const { matchFormatTitle } = await import("./match-format-title");
  const { venueMapUrl } = await import("./venue-location-rules");

  const out: AskerGame[] = [];

  // His own clubs, but the answering one, live and keeping a squad.
  const mems = await db.membership.findMany({ where: { userId, leftAt: null, ...ORDINARY_MEMBER_WHERE, ...IN_LIVE_STAGE_CLUB_WHERE }, select: { orgId: true } });
  const own: string[] = [];
  for (const id of new Set(mems.map((m) => m.orgId))) {
    if (id === answeringOrgId) continue;
    if ((await getOrgFeatures(id)).attendance) own.push(id);
  }
  if (own.length) {
    const rows = await db.attendance.findMany({
      where: {
        userId,
        status: { in: ["CONFIRMED", "BENCH"] },
        match: { isHistorical: false, status: { in: [...LIVE_GAME_STATUSES] }, date: { gte: new Date(now.getTime() - GAME_UNTIL_OVER_MS) }, activity: { orgId: { in: own } } },
      },
      orderBy: { match: { date: "asc" } },
      take: MAX_GAMES,
      select: {
        matchId: true,
        status: true,
        match: {
          select: {
            date: true,
            maxPlayers: true,
            activity: {
              select: {
                name: true,
                venue: true,
                venueRef: { select: { name: true, formattedAddress: true, placeId: true, lat: true, lng: true } },
                org: { select: { name: true, openSquad: true } },
              },
            },
          },
        },
      },
    });
    for (const r of rows) {
      if (r.matchId === answeringMatchId) continue;
      const a = r.match.activity;
      const ref = a.venueRef;
      const venue = ref?.name ?? a.venue ?? null;
      const address = ref?.formattedAddress ?? null;
      out.push({
        club: a.org.name,
        kickoff: r.match.date,
        format: matchFormatTitle(a.name, r.match.maxPlayers, { openSquad: a.org.openSquad === true }).trim() || null,
        venue,
        address,
        mapUrl: (ref ? venueMapUrl({ placeId: ref.placeId ?? null, lat: ref.lat ?? null, lng: ref.lng ?? null }) : null) ?? mapSearchUrl(address ?? venue),
        fee: null,
        monthly: false,
        status: r.status === "BENCH" ? "BENCH" : "CONFIRMED",
        guest: false,
      });
    }
  }

  // His guest places elsewhere, with the guest's own facts and fee.
  for (const g of args.guestGames) {
    if (g.orgId === answeringOrgId || g.matchId === answeringMatchId) continue;
    const f = await loadGuestMatchFacts(g.matchId);
    if (!f) continue;
    out.push({ club: f.club, kickoff: f.kickoff, format: f.format, venue: f.venue, address: f.address, mapUrl: f.mapUrl, fee: f.fee, monthly: f.monthly, status: g.status, guest: true });
  }

  return out.sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime()).slice(0, MAX_GAMES);
}
