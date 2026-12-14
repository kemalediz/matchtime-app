/**
 * A PLAYER-LIST MEMBER'S OWN REQUEST FOR A GAME (Kemal, 14 Dec 2026, 10:58,
 * T606). Thin I/O around `dm-games-rules.ts`.
 *
 * He DMs MatchTime for a game (`dm-games.ts` finds the games near him):
 *
 *   - The game's club has an open pool ask for it: the place is offered at
 *     once (`offerGamesToPlayer`).
 *   - It has not: MatchTime does NOT offer the place yet. The club's
 *     organisers are asked first, through the one admin channel
 *     (`admin-channel.ts` `sendAdminNotice`: the HQ group, or each
 *     organiser by DM), with his first name, how far he is and his formats,
 *     never his number (`requestGameFromClub`). He hears "I've asked the
 *     organiser". The answer is a page (`/admin/pool/requests/[id]`), the
 *     signed admin link in the notice. Yes: his offer is made and he is
 *     told (`answerPlayerRequest`). No, or no answer by the club's cut-off
 *     (`expirePlayerRequests`, every sweep): he is told kindly, no names.
 *
 * Every offer made here is a REAL `PoolOffer` marked `viaDm`, so his YES
 * goes through `accept.ts` with every check it has. Where the club has an
 * open pool ask for the game, his offer goes ON that ask (its places, its
 * fill, its lock, its close), so the round's offers and his together never
 * place more players than the club asked for (review of 2087fa76). Only an
 * organiser's yes to his request, with no club ask open, makes a pool ask
 * of its own ("via" = 'player', one place, no waves); closing or cancelling
 * the club's ask closes those too (`round.ts` `closePoolAsk`). `viaDm`
 * offers are never one of a round's waves and never pause him.
 *
 * The DMs to him go as purpose "pool-reply" (he asked: no day or week cap
 * holds it back, `dispatch.ts` admits only "pool-offer" jobs), at any hour
 * (Kemal's decision 7). Several games in one DM share one platform job;
 * its `refId` lists the offers in the order shown, so "2" is the second
 * (`listedOffersOf`).
 */
import { db } from "../db";
import { sendAdminNotice } from "../admin-channel";
import { appUrl } from "../app-url";
import { firstNameOf } from "../cross-club-link-rules";
import { firstGameFreeUserIds } from "../first-game-free";
import { normaliseLang, type Lang } from "../i18n/lang";
import { queuePlatformDm } from "../platform-jobs";
import {
  poolDmAskedClubText,
  poolDmClubNoText,
  poolDmClubYesText,
  poolDmFurtherText,
  poolDmGamesText,
  poolOrganiserAskText,
  type DmGameFacts,
} from "./dm-games-copy";
import { dmGameReach, dmOfferWave, requestCutoffPassed, type PlannedDmGame } from "./dm-games-rules";
import { findPoolCandidates } from "./candidates";
import { isPoolOffersEnabled, poolOffersOpenForClub } from "./flags";
import { buildPoolManageLink } from "./links";
import { OPEN_MATCH_STATUSES } from "./matching-rules";
import { isPoolNearMissEnabled, POOL_FURTHER_WAVE } from "./near-miss";
import { loadMatchOfferFacts } from "./offer-facts";
import { poolOfferPath } from "./offer-token";
import { offerEndsAt } from "./waves";
import { offerNeverReachedHim } from "./round-rules";
import { placesOpenOf, poolAskCutoffOf } from "./round";
import { PLAYER_ASK_VIA } from "./vocab";

type Env = Record<string, string | undefined>;

/** The answer page for a request, under the club's admin pages. */
export const playerRequestPath = (id: string) => `/admin/pool/requests/${id}`;
/** A DM to him carrying several offers: `refId` = this prefix + the ids in order. */
export const DM_GAMES_REF_PREFIX = "dm-games:";

/** The offers of a numbered list, in the order shown, from its job's refId. */
export function listedOffersOf(refId: string | null | undefined): string[] {
  return refId?.startsWith(DM_GAMES_REF_PREFIX) ? refId.slice(DM_GAMES_REF_PREFIX.length).split(",").filter(Boolean) : [];
}

interface Player {
  userId: string;
  phone: string;
  lang: Lang;
  maxMiles: number;
  staffTest: boolean;
}

/** One game to offer him: where, how far, and who said yes to it. */
export interface GameToOffer {
  matchId: string;
  orgId: string;
  distanceMiles: number;
  reach: PlannedDmGame["reach"];
  approvedByUserId: string | null;
  /** The club's own open pool ask for the game: his offer goes on it. */
  clubAskId: string | null;
}

async function factsOf(g: GameToOffer, now: Date): Promise<(Omit<DmGameFacts, "tapLink"> & { kickoff: Date }) | null> {
  const [facts, places, free] = await Promise.all([
    loadMatchOfferFacts(g.matchId, now),
    placesOpenOf(g.matchId),
    db.match.findUnique({ where: { id: g.matchId }, select: { date: true } }),
  ]);
  if (!facts || !free) return null;
  return {
    club: facts.club,
    sport: facts.sport,
    format: facts.format,
    ...(facts.noFormat ? { noFormat: true } : {}),
    kickoff: facts.kickoff,
    venueName: facts.venueName,
    address: facts.address,
    distanceMiles: g.distanceMiles,
    places: Math.max(1, places),
    firstGameFree: false,
  };
}

/**
 * Offer him these games in ONE DM (screens 1 and 2): each a real offer on
 * a 'player' ask of its own. `head`: "club-yes" puts the organiser's yes
 * on top. Returns how many offers went, 0 when none could be made.
 */
export async function offerGamesToPlayer(p: Player, games: readonly GameToOffer[], now: Date, head: "club-yes" | null = null): Promise<number> {
  const prepared: Array<{ g: GameToOffer; facts: Omit<DmGameFacts, "tapLink"> }> = [];
  for (const g of games) {
    const facts = await factsOf(g, now);
    if (!facts) continue;
    const free = await firstGameFreeUserIds({ orgId: g.orgId, matchId: g.matchId, matchDate: facts.kickoff, userIds: [p.userId] }).catch(() => new Set<string>());
    prepared.push({ g, facts: { ...facts, firstGameFree: free.has(p.userId) } });
  }
  if (prepared.length === 0) return 0;
  const manageLink = await buildPoolManageLink(p.userId);

  return db.$transaction(
    async (tx) => {
      const made: Array<{ offerId: string; facts: DmGameFacts; further: boolean }> = [];
      for (const { g, facts } of prepared) {
        const wave = dmOfferWave(g.reach);
        const fields = {
          orgId: g.orgId,
          distanceMiles: g.distanceMiles,
          wave,
          expiresAt: offerEndsAt(facts.kickoff),
          createdAt: now,
          staffTest: p.staffTest,
          viaDm: true,
        };
        // One offer per match per person (the unique index): an earlier one
        // that never reached him is reset in place; any other blocks him.
        const earlier = await tx.poolOffer.findUnique({
          where: { matchId_userId: { matchId: g.matchId, userId: p.userId } },
          select: { id: true, sentAt: true, outcome: true, platformJobId: true },
        });
        if (earlier && !offerNeverReachedHim(earlier)) continue;
        if (earlier?.platformJobId) {
          const job = await tx.platformJob.findUnique({ where: { id: earlier.platformJobId }, select: { status: true } });
          if (job && job.status !== "failed") continue;
        }
        let ask: { id: string };
        if (g.clubAskId) {
          // The club's round: under its lock, and only while it is open.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pool-ask:${g.clubAskId}`}))`;
          const club = await tx.poolAsk.findUnique({ where: { id: g.clubAskId }, select: { status: true, matchId: true, orgId: true } });
          if (club?.status !== "open" || club.matchId !== g.matchId || club.orgId !== g.orgId) continue;
          ask = { id: g.clubAskId };
        } else {
          ask = await tx.poolAsk.create({
            data: { matchId: g.matchId, orgId: g.orgId, roundId: null, places: 1, via: PLAYER_ASK_VIA, approvedByUserId: g.approvedByUserId, createdAt: now },
            select: { id: true },
          });
        }
        let offerId: string;
        if (earlier) {
          const reset = await tx.poolOffer.updateMany({
            where: { id: earlier.id, sentAt: null, outcome: "cancelled" },
            data: { ...fields, poolAskId: ask.id, outcome: null, resolvedAt: null, sentAt: null, platformJobId: null, repliedVia: null },
          });
          if (reset.count !== 1) throw new Error("earlier offer changed under us");
          offerId = earlier.id;
        } else {
          offerId = (await tx.poolOffer.create({ data: { ...fields, poolAskId: ask.id, matchId: g.matchId, userId: p.userId }, select: { id: true } })).id;
        }
        made.push({ offerId, facts: { ...facts, tapLink: appUrl(poolOfferPath(offerId)) }, further: wave === POOL_FURTHER_WAVE });
      }
      if (made.length === 0) return 0;
      const one = made.length === 1 ? made[0] : null;
      const offerText = one?.further
        ? poolDmFurtherText(p.lang, { ...one.facts, limitMiles: p.maxMiles }, manageLink)
        : poolDmGamesText(p.lang, made.map((m) => m.facts), manageLink);
      const text = head === "club-yes" && one ? poolDmClubYesText(p.lang, { ...one.facts, limitMiles: one.further ? p.maxMiles : null }, manageLink) : offerText;
      const job = await queuePlatformDm({
        phone: p.phone,
        text,
        purpose: "pool-reply",
        refId: made.length === 1 ? made[0].offerId : `${DM_GAMES_REF_PREFIX}${made.map((m) => m.offerId).join(",")}`,
        sendAfter: null,
        client: tx as unknown as Parameters<typeof queuePlatformDm>[0]["client"],
      });
      await tx.poolOffer.updateMany({ where: { id: { in: made.map((m) => m.offerId) } }, data: { platformJobId: job.id } });
      console.log(`[pool] ${p.userId}: ${made.length} game(s) offered on his own DM${head ? " (organiser said yes)" : ""}`);
      return made.length;
    },
    { maxWait: 20_000, timeout: 30_000 },
  );
}

/**
 * The game's club has not asked the player list: ask its organisers, and
 * tell him so. One request per game per player (the unique index): a
 * second DM about the same game only repeats the line to him.
 */
export async function requestGameFromClub(p: Player, g: PlannedDmGame, now: Date): Promise<boolean> {
  const [facts, profile, org] = await Promise.all([
    factsOf({ ...g, approvedByUserId: null, clubAskId: null }, now),
    db.poolProfile.findUnique({ where: { userId: p.userId }, select: { displayName: true, sports: { select: { sport: true, formats: true } } } }),
    db.organisation.findUnique({ where: { id: g.orgId }, select: { language: true } }),
  ]);
  if (!facts || !profile || !org) return false;
  let requestId: string;
  try {
    requestId = (
      await db.poolPlayerRequest.create({
        data: { orgId: g.orgId, matchId: g.matchId, userId: p.userId, distanceMiles: g.distanceMiles, wave: dmOfferWave(g.reach), createdAt: now },
        select: { id: true },
      })
    ).id;
  } catch (err) {
    // Asked already (a second DM at the same moment): say it again, ask nobody twice.
    if ((err as { code?: string })?.code !== "P2002") throw err;
    await tellAskedClub(p, g, facts, now);
    return true;
  }
  const clubLang = normaliseLang(org.language);
  const name = firstNameOf(profile.displayName) ?? "";
  const formats = profile.sports.find((s) => s.sport === facts.sport)?.formats ?? [];
  await sendAdminNotice({
    orgId: g.orgId,
    now,
    nextPath: playerRequestPath(requestId),
    text: (link) => poolOrganiserAskText(clubLang, { name, kickoff: facts.kickoff, distanceMiles: g.distanceMiles, formats, link }),
  });
  await tellAskedClub(p, g, facts, now);
  console.log(`[pool] ${p.userId}: asked ${g.orgId}'s organisers for match ${g.matchId} (request ${requestId})`);
  return true;
}

async function tellAskedClub(p: Player, g: PlannedDmGame, facts: Omit<DmGameFacts, "tapLink">, now: Date): Promise<void> {
  void now;
  await queuePlatformDm({
    phone: p.phone,
    text: poolDmAskedClubText(p.lang, { ...facts, tapLink: "", limitMiles: g.reach === "further" ? p.maxMiles : null }, await buildPoolManageLink(p.userId)),
    purpose: "pool-reply",
    refId: `request:${g.matchId}`,
    sendAfter: null,
  });
}

/** Does he already have this game: a live offer for it, or a place (in or
 *  on the bench)? Then a "no" about his own request would be false. */
export async function holdsGame(userId: string, matchId: string): Promise<boolean> {
  const [offer, place] = await Promise.all([
    db.poolOffer.findFirst({ where: { userId, matchId, OR: [{ outcome: null, ask: { status: "open" } }, { outcome: "accepted" }] }, select: { id: true } }),
    db.attendance.findFirst({ where: { userId, matchId, status: { in: ["CONFIRMED", "BENCH"] } }, select: { status: true } }),
  ]);
  return !!offer || !!place;
}

/** He is told "no" (declined, or no answer by the cut-off), unless he has
 *  the game anyway (review of 2087fa76): then nothing is said. */
async function tellClubNo(userId: string, matchId: string, now: Date): Promise<void> {
  if (await holdsGame(userId, matchId)) return;
  const [profile, facts] = await Promise.all([
    db.poolProfile.findUnique({ where: { userId }, select: { language: true, user: { select: { phoneNumber: true } } } }),
    loadMatchOfferFacts(matchId, now),
  ]);
  const phone = profile?.user?.phoneNumber;
  if (!phone || !facts) return;
  await queuePlatformDm({
    phone,
    text: poolDmClubNoText(normaliseLang(profile.language), { club: facts.club, kickoff: facts.kickoff, manageLink: await buildPoolManageLink(userId) }),
    purpose: "pool-reply",
    refId: `request-no:${matchId}`,
    sendAfter: null,
  });
}

/** The answer page's view of a request. */
export interface PlayerRequestView {
  id: string;
  orgId: string;
  status: string;
  /** Still answerable: pending, the game live, before the cut-off. */
  open: boolean;
  name: string;
  club: string;
  kickoff: Date;
  distanceMiles: number;
  formats: number[];
  lang: Lang;
}

export async function loadPlayerRequest(id: string, now: Date = new Date()): Promise<PlayerRequestView | null> {
  const r = await db.poolPlayerRequest.findUnique({
    where: { id },
    select: {
      id: true,
      orgId: true,
      status: true,
      distanceMiles: true,
      org: { select: { name: true, language: true } },
      match: { select: { date: true, status: true, isHistorical: true } },
      matchId: true,
      user: { select: { poolProfile: { select: { displayName: true, sports: { select: { sport: true, formats: true } } } } } },
    },
  });
  if (!r) return null;
  // His formats for THIS game's sport.
  const sport = (await loadMatchOfferFacts(r.matchId, now))?.sport ?? null;
  const cutoff = await poolAskCutoffOf(r.orgId, r.match.date);
  const live = (OPEN_MATCH_STATUSES as readonly string[]).includes(r.match.status) && !r.match.isHistorical;
  return {
    id: r.id,
    orgId: r.orgId,
    status: r.status,
    open: r.status === "pending" && live && !requestCutoffPassed({ now, cutoff }),
    name: firstNameOf(r.user.poolProfile?.displayName) ?? "",
    club: r.org.name,
    kickoff: r.match.date,
    distanceMiles: r.distanceMiles,
    formats: r.user.poolProfile?.sports.find((x) => x.sport === sport)?.formats ?? [],
    lang: normaliseLang(r.org.language),
  };
}

/** "already": he has the game anyway (an offer or a place): nothing made, nothing said. */
export type PlayerRequestAnswer = "offered" | "declined" | "closed" | "not-offered" | "already";

/**
 * An organiser's answer. Compare-and-set on "pending", so two organisers
 * answering at once decide once. Yes: his offer is made now, if the game
 * still has a place and he can still be offered it (the profile active,
 * the pool switches on); if not, he is told kindly, as for a no.
 */
export async function answerPlayerRequest(
  id: string,
  decision: "yes" | "no",
  byUserId: string,
  now: Date = new Date(),
  env?: Env,
): Promise<PlayerRequestAnswer> {
  const view = await loadPlayerRequest(id, now);
  if (!view || !view.open) return "closed";
  const status = decision === "yes" ? "approved" : "declined";
  const claimed = await db.poolPlayerRequest.updateMany({ where: { id, status: "pending" }, data: { status, decidedAt: now, decidedByUserId: byUserId } });
  if (claimed.count === 0) return "closed";
  const r = (await db.poolPlayerRequest.findUnique({
    where: { id },
    select: { userId: true, matchId: true, orgId: true, distanceMiles: true, wave: true, org: { select: { featurePlayerPool: true, dormantAt: true } } },
  }))!;
  if (decision === "no") {
    // He has the game anyway (an offer or a place): the no changes nothing for him.
    if (await holdsGame(r.userId, r.matchId)) {
      console.log(`[pool] request ${id}: declined by the club, he already has the game`);
      return "already";
    }
    if (isPoolOffersEnabled(env)) await tellClubNo(r.userId, r.matchId, now);
    console.log(`[pool] request ${id}: declined by the club`);
    return "declined";
  }
  const profile = await db.poolProfile.findUnique({
    where: { userId: r.userId },
    select: { status: true, language: true, maxMiles: true, staffTest: true, user: { select: { phoneNumber: true } } },
  });
  // He has the game anyway: nothing to offer, nothing to say.
  if (await holdsGame(r.userId, r.matchId)) {
    console.log(`[pool] request ${id}: approved, he already has the game`);
    return "already";
  }
  const phone = profile?.user?.phoneNumber;
  const canOffer = !!phone && profile?.status === "active" && !r.org.dormantAt && poolOffersOpenForClub(r.org, env) && (await placesOpenOf(r.matchId)) > 0;
  // Every matching rule again, as of now (blocked, a member now, busy, a
  // cooldown, his travel): the yes is the club's, the rules are still ours.
  const reach = canOffer ? await reachNow(r.userId, r.matchId, now, env) : null;
  const clubAsk = reach
    ? await db.poolAsk.findFirst({ where: { matchId: r.matchId, orgId: r.orgId, status: "open", via: { not: PLAYER_ASK_VIA } }, select: { id: true } })
    : null;
  const offered = reach
    ? await offerGamesToPlayer(
        { userId: r.userId, phone: phone!, lang: normaliseLang(profile!.language), maxMiles: profile!.maxMiles, staffTest: profile!.staffTest === true },
        [{ matchId: r.matchId, orgId: r.orgId, distanceMiles: r.distanceMiles, reach, approvedByUserId: byUserId, clubAskId: clubAsk?.id ?? null }],
        now,
        "club-yes",
      ).catch((err) => {
        console.error(`[pool] request ${id}: offer not made:`, err instanceof Error ? err.message : "failed");
        return 0;
      })
    : 0;
  if (offered === 0) {
    // Yes, but the place cannot be offered now: he hears the kind no.
    if (phone && isPoolOffersEnabled(env)) await tellClubNo(r.userId, r.matchId, now);
    console.log(`[pool] request ${id}: approved, but no offer could be made`);
    return "not-offered";
  }
  const offer = await db.poolOffer.findUnique({ where: { matchId_userId: { matchId: r.matchId, userId: r.userId } }, select: { id: true } });
  await db.poolPlayerRequest.updateMany({ where: { id }, data: { offerId: offer?.id ?? null } });
  console.log(`[pool] request ${id}: approved, offer made`);
  return "offered";
}

/** His reach for the game now, through the rounds' own loader and rules; null: not offerable. */
async function reachNow(userId: string, matchId: string, now: Date, env?: Env): Promise<PlannedDmGame["reach"] | null> {
  const found = await findPoolCandidates(matchId, { now, env, userId });
  const row = found.rows?.find((x) => x.userId === userId);
  return found.ctx && row ? dmGameReach(found.ctx, row, now, isPoolNearMissEnabled(env)) : null;
}

/**
 * Every sweep: a request still pending at its club's cut-off, or whose
 * game is off, ends "expired", and he is told kindly. Never throws.
 */
const EXPIRY_PAGE = 200;
const EXPIRY_PAGES = 25;

export async function expirePlayerRequests(now: Date = new Date(), env?: Env): Promise<number> {
  let n = 0;
  try {
    // Soonest games first (their cut-offs come first), every page of them.
    const pending: Array<{ id: string; orgId: string; userId: string; matchId: string; match: { date: Date; status: string; isHistorical: boolean } }> = [];
    let cursor: string | null = null;
    for (let page = 0; page < EXPIRY_PAGES; page++) {
      const rows: typeof pending = await db.poolPlayerRequest.findMany({
        where: { status: "pending" },
        orderBy: [{ match: { date: "asc" } }, { id: "asc" }],
        select: { id: true, orgId: true, userId: true, matchId: true, match: { select: { date: true, status: true, isHistorical: true } } },
        take: EXPIRY_PAGE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      pending.push(...rows);
      if (rows.length < EXPIRY_PAGE) break;
      cursor = rows[rows.length - 1].id;
    }
    for (const r of pending) {
      try {
        const live = (OPEN_MATCH_STATUSES as readonly string[]).includes(r.match.status) && !r.match.isHistorical;
        const cutoff = await poolAskCutoffOf(r.orgId, r.match.date);
        if (live && !requestCutoffPassed({ now, cutoff })) continue;
        const done = await db.poolPlayerRequest.updateMany({ where: { id: r.id, status: "pending" }, data: { status: "expired", decidedAt: now } });
        if (done.count === 0) continue;
        n++;
        // No pool message of any kind while the master switch is off.
        if (isPoolOffersEnabled(env)) await tellClubNo(r.userId, r.matchId, now);
        console.log(`[pool] request ${r.id}: no answer by the cut-off`);
      } catch (err) {
        console.error(`[pool] request ${r.id}: expiry step failed:`, err instanceof Error ? err.message : "failed");
      }
    }
  } catch (err) {
    console.error("[pool] player requests not swept:", err instanceof Error ? err.message : "failed");
  }
  return n;
}
