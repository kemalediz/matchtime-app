/**
 * A PLAYER-LIST MEMBER'S OWN DM ASKING FOR A GAME (Kemal, 14 Dec 2026,
 * T606). Thin I/O around `dm-games-rules.ts`; called by `reply.ts` when the
 * pool reader says "play" for someone in no club with no live offer.
 *
 *   1. Rate limit: `POOL_DM_REPLIES_PER_DAY.games` answers a London day.
 *   2. The live games of the next `POOL_DM_HORIZON_DAYS` whose venue is
 *      within reach of his area (the further limit when the near-miss
 *      switch is on), at clubs whose pool switch is on. For each, his own
 *      row through the SAME loader the rounds use (`findPoolCandidates`,
 *      only him), judged by `dmGameReach`, then still open
 *      (`dmGameOpen`: places, before the club's cut-off).
 *   3. `planDmGames`: offer at once where the club asked the player list;
 *      otherwise ask ONE club's organisers first (`player-request.ts`), or
 *      say again that it is asked; otherwise screen 3, his settings.
 */
import { db } from "../db";
import { boundingBox } from "../club-discovery-rules";
import type { Lang } from "../i18n/lang";
import { queuePlatformDm } from "../platform-jobs";
import { findPoolCandidates } from "./candidates";
import { poolDmNothingText } from "./dm-games-copy";
import { dmGameOpen, dmGameReach, dmReplySlotKeys, planDmGames, POOL_CLUB_NO_MEMORY_DAYS, POOL_DM_HORIZON_DAYS, type PlannedDmGame } from "./dm-games-rules";
import { detailsFieldsOf } from "./details";
import { detailsSummary } from "./details-rules";
import { poolOffersOpenForClub } from "./flags";
import { buildPoolManageLink } from "./links";
import { distanceToVenue, OPEN_MATCH_STATUSES } from "./matching-rules";
import { isPoolNearMissEnabled, POOL_NEAR_MISS_MAX_MILES } from "./near-miss";
import { offerGamesToPlayer, requestGameFromClub } from "./player-request";
import { placesOpenOf, poolAskCutoffOf } from "./round";
import { PLAYER_ASK_VIA, isOneOf, POOL_PLAYER_REQUEST_STATUSES } from "./vocab";

type Env = Record<string, string | undefined>;
const DAY_MS = 24 * 3600_000;
/** At most this many games are looked at closely for one answer. */
const DM_GAMES_LOOKED_AT = 25;

export type DmGamesAnswer = "pool-dm-games" | "pool-dm-asked-club" | "pool-dm-nothing" | null;

/** Claim the first free slot of a kind of reply today; false when all are used. */
export async function claimDmReplySlot(kind: Parameters<typeof dmReplySlotKeys>[0], userId: string, now: Date): Promise<boolean> {
  for (const key of dmReplySlotKeys(kind, userId, now)) {
    try {
      await db.sentNotification.create({ data: { key, kind: "pool-reply" } });
      return true;
    } catch {
      // Taken: the next slot.
    }
  }
  return false;
}

export async function answerDmGames(a: { userId: string; phone: string; lang: Lang; now: Date; env?: Env }): Promise<DmGamesAnswer> {
  if (!(await claimDmReplySlot("games", a.userId, a.now))) return null;
  const profile = await db.poolProfile.findUnique({
    where: { userId: a.userId },
    select: {
      areaLat: true,
      areaLng: true,
      areaDistrict: true,
      town: true,
      maxMiles: true,
      staffTest: true,
      availability: { select: { day: true, fromMin: true, toMin: true } },
      sports: { select: { sport: true, otherName: true, formats: true, level: true, levelText: true }, orderBy: { id: "asc" } },
    },
  });
  if (!profile) return null;
  const player = { userId: a.userId, phone: a.phone, lang: a.lang, maxMiles: profile.maxMiles, staffTest: profile.staffTest === true };
  const games = await gamesNear(a.userId, profile, a.now, a.env);
  const plan = planDmGames(games);
  console.log(`[pool] ${a.userId}: his own DM for a game: ${games.length} open game(s) near him, ${plan.kind}`);

  if (plan.kind === "offer") {
    const n = await offerGamesToPlayer(
      player,
      // Only games whose club asked the player list are offered, each ON
      // that club's ask (its places, fill and lock cap his offer too).
      plan.games.map((g) => ({ matchId: g.matchId, orgId: g.orgId, distanceMiles: g.distanceMiles, reach: g.reach, approvedByUserId: null, clubAskId: g.clubAskId ?? null })),
      a.now,
    );
    if (n > 0) return "pool-dm-games";
  }
  if (plan.kind === "request" || plan.kind === "pending") {
    if (await requestGameFromClub(player, plan.game, a.now)) return "pool-dm-asked-club";
  }
  // Screen 3: nothing open near him, his settings and his link.
  const fields = detailsFieldsOf({ availability: profile.availability ?? [], sports: profile.sports ?? [], maxMiles: profile.maxMiles });
  await queuePlatformDm({
    phone: a.phone,
    text: poolDmNothingText(a.lang, { area: profile.areaDistrict ?? profile.town ?? null, summary: detailsSummary(fields), manageLink: await buildPoolManageLink(a.userId) }),
    purpose: "pool-reply",
    refId: null,
    sendAfter: null,
  });
  return "pool-dm-nothing";
}

/** The open games he could be offered, each with what its club has said. */
async function gamesNear(
  userId: string,
  profile: { areaLat: number | null; areaLng: number | null; maxMiles: number },
  now: Date,
  env: Env | undefined,
): Promise<PlannedDmGame[]> {
  if (profile.areaLat == null || profile.areaLng == null) return [];
  const area = { lat: profile.areaLat, lng: profile.areaLng };
  const nearMissOn = isPoolNearMissEnabled(env);
  const radius = nearMissOn ? Math.max(POOL_NEAR_MISS_MAX_MILES, profile.maxMiles) : profile.maxMiles;
  const box = boundingBox(area, radius, radius);
  const matches = await db.match.findMany({
    where: {
      date: { gt: now, lte: new Date(now.getTime() + POOL_DM_HORIZON_DAYS * DAY_MS) },
      status: { in: [...OPEN_MATCH_STATUSES] },
      isHistorical: false,
      activity: {
        org: { featurePlayerPool: true, dormantAt: null },
        venueRef: { lat: { gte: box.minLat, lte: box.maxLat }, lng: { gte: box.minLng, lte: box.maxLng } },
      },
    },
    orderBy: { date: "asc" },
    take: DM_GAMES_LOOKED_AT,
    select: { id: true, date: true, activity: { select: { orgId: true, org: { select: { featurePlayerPool: true } } } } },
  });
  const out: PlannedDmGame[] = [];
  // A club that said no to him lately is not asked again for another game.
  const saidNo = new Map<string, Promise<boolean>>();
  const clubSaidNo = (orgId: string) => {
    if (!saidNo.has(orgId)) {
      saidNo.set(
        orgId,
        db.poolPlayerRequest
          .findFirst({ where: { userId, orgId, status: "declined", decidedAt: { gte: new Date(now.getTime() - POOL_CLUB_NO_MEMORY_DAYS * DAY_MS) } }, select: { id: true } })
          .then((r) => !!r),
      );
    }
    return saidNo.get(orgId)!;
  };
  for (const m of matches) {
    try {
      if (!poolOffersOpenForClub(m.activity.org, env)) continue;
      const found = await findPoolCandidates(m.id, { now, env, userId });
      const row = found.rows?.find((r) => r.userId === userId);
      if (!found.ctx || !found.ctx.venue || !row) continue;
      const reach = dmGameReach(found.ctx, row, now, nearMissOn);
      if (!reach) continue;
      const [cutoff, placesOpen] = await Promise.all([poolAskCutoffOf(m.activity.orgId, m.date), placesOpenOf(m.id)]);
      if (!dmGameOpen({ now, cutoff, placesOpen })) continue;
      const [clubAsk, request] = await Promise.all([
        db.poolAsk.findFirst({ where: { matchId: m.id, orgId: m.activity.orgId, status: "open", via: { not: PLAYER_ASK_VIA } }, select: { id: true } }),
        db.poolPlayerRequest.findUnique({ where: { matchId_userId: { matchId: m.id, userId } }, select: { status: true } }),
      ]);
      const own = request && isOneOf(POOL_PLAYER_REQUEST_STATUSES, request.status) ? request.status : null;
      out.push({
        matchId: m.id,
        orgId: m.activity.orgId,
        kickoff: m.date,
        distanceMiles: distanceToVenue(found.ctx.venue, area) ?? 0,
        reach,
        clubAsked: !!clubAsk,
        clubAskId: clubAsk?.id ?? null,
        request: own ?? (!clubAsk && (await clubSaidNo(m.activity.orgId)) ? "declined" : null),
      });
    } catch (err) {
      console.error(`[pool] ${userId}: game ${m.id} not looked at:`, err instanceof Error ? err.message : "failed");
    }
  }
  return out;
}
