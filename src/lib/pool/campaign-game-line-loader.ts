/**
 * Loads /play's game line, and the club's offer under it, for a campaign
 * code (2026-11-11; offer 2026-11-13), and a post's link preview card of
 * one game (`loadCampaignGameCard`, 2026-11-29). SERVER ONLY. The rule and the map
 * of codes to clubs are `campaign-game-line.ts`.
 *
 * The code must be a LIVE campaign: a `PoolCampaign` row with that code,
 * switched on. That is the campaign half of how /play's visits and sign-ups
 * are attributed (`visits.ts` pageStepBucket, `signup.ts` resolveSource),
 * which there comes after a friend's share code; a code switched off, or
 * with no row, counts as direct there, so here it names no game and no
 * offer (review, 2026-11-15).
 *
 * The match is the club's next LIVE one that has not kicked off: upcoming,
 * or with its teams made or published (`OPEN_MATCH_STATUSES`; UPCOMING
 * alone jumped to next week's game on the day teams were made,
 * 2026-11-15). A co-timed ghost from a format switch loses to the lower id.
 * Only that match, and only while the bot would treat it as the next game
 * and a new player could still be asked for it:
 *   - `isNextUpcomingForPosting` with the clock, the bot's own gate: an
 *     earlier game of the fixture still live (tonight's, kicked off but
 *     not yet completed) holds it, and so does a game of the fixture
 *     cancelled whose London day is not over (rule 3), so a cancelled
 *     Tuesday does not put next Tuesday's game on the page that same day;
 *   - before the club's pool cut-off (`poolAskCutoffOf`, the instant from
 *     which the ask round refuses a new ask), since past it nobody who
 *     signs up now can be offered the game.
 * Its open places are `askPlacesOpen`, the count every ask uses (a running
 * month's week counts its own way). When the match is full or past its
 * cut-off the line is gone; the week after is not offered.
 *
 * THE POOL SWITCH (2026-11-16): nor is anything named while no ask could go
 * out for the club at all: the platform switch (as the caller resolved it
 * for this request, `poolEnvForRequest`) and the club's own pool flag,
 * `poolOffersOpenForClub`, the one rule `requestPoolAsk` and `sweepPool`
 * refuse by ("pool-closed"). A switch the request could not read reads
 * closed, as it does for sending.
 *
 * The candidate matches are the org's from two days back, as the partner
 * ask's own next-match check reads them (`partner-ask.ts` isNextMatch), of
 * a club that is not dormant. The campaign and the matches are read at
 * once, then the cut-off and the open places, so a slow database delays the
 * page by two round trips, not four. Any failure rejects; the page catches
 * it and shows no line.
 */
import { db } from "../db";
import { normaliseLang, type Lang } from "../i18n/lang";
import { askPlacesOpen } from "../monthly-week-asks";
import { isNextUpcomingForPosting } from "../next-upcoming-match";
import { campaignGameCard, type CampaignGameCard, type CampaignNextGame } from "./campaign-game-card";
import { campaignGameClub, campaignGameForClub, type CampaignGame, type CampaignGameClub } from "./campaign-game-line";
import { poolOffersOpenForClub } from "./flags";
import { OPEN_MATCH_STATUSES } from "./matching-rules";
import { poolAskCutoffOf } from "./round";
import { gameShareCode } from "./game-share-code";

const LOOKBACK_MS = 2 * 24 * 3600_000;
const LIVE: ReadonlySet<string> = new Set(OPEN_MATCH_STATUSES);

export async function loadCampaignGame(
  code: string | null,
  lang: Lang,
  opts: { env: Record<string, string | undefined>; now?: Date },
): Promise<CampaignGame | null> {
  const now = opts.now ?? new Date();
  const found = await loadCampaignNextGame(code, { env: opts.env, now });
  if (!found) return null;
  return campaignGameForClub({ club: found.club, match: found.next, now, lang });
}

/**
 * The link preview card of one game (`campaign-game-card.ts`), for a post's
 * /play?src=<code>&g=<game code>: the same next game the page's line names,
 * and only when `g` is that game's code. In the club's own language
 * (`Organisation.language`). Null for anything else: the caller shows the
 * generic card.
 */
export async function loadCampaignGameCard(
  code: string | null,
  gameCode: string | null,
  opts: { env: Record<string, string | undefined>; now?: Date },
): Promise<CampaignGameCard | null> {
  if (!gameCode || !campaignGameClub(code)) return null;
  const now = opts.now ?? new Date();
  // `expectCode`: a wrong or stale `g` stops before the cut-off and places
  // reads (review of #642: crawlers guessing codes stay cheap).
  const found = await loadCampaignNextGame(code, { env: opts.env, now, expectCode: gameCode });
  if (!found) return null;
  return campaignGameCard({ club: found.club, gameCode, next: found.next, now, lang: normaliseLang(found.language) });
}

/** The campaign club's next game, through every gate above but the line's
 *  own (window, places, venue), or null. */
export async function loadCampaignNextGame(
  code: string | null,
  opts: { env: Record<string, string | undefined>; now: Date; expectCode?: string },
): Promise<{ club: CampaignGameClub; next: CampaignNextGame; language: string | null } | null> {
  const { now } = opts;
  const club = campaignGameClub(code);
  if (!club || !code) return null;
  const [campaign, candidates] = await Promise.all([
    db.poolCampaign.findFirst({ where: { code, active: true }, select: { code: true } }),
    db.match.findMany({
      where: { activity: { orgId: club.orgId, org: { dormantAt: null } }, isHistorical: false, date: { gte: new Date(now.getTime() - LOOKBACK_MS) } },
      select: {
        id: true,
        date: true,
        status: true,
        activityId: true,
        isHistorical: true,
        maxPlayers: true,
        feePerPlayer: true,
        activity: { select: { orgId: true, venue: true, dayOfWeek: true, org: { select: { featurePlayerPool: true, openSquad: true, language: true } } } },
      },
    }),
  ]);
  if (!campaign) return null;
  const match = candidates
    .filter((m) => LIVE.has(m.status) && m.date.getTime() > now.getTime())
    .sort((a, b) => a.date.getTime() - b.date.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  if (!match || !poolOffersOpenForClub(match.activity.org, opts.env)) return null;
  if (!isNextUpcomingForPosting(candidates, match, now)) return null;
  if (opts.expectCode !== undefined && gameShareCode(match.id) !== opts.expectCode) return null;
  const [cutoff, placesOpen] = await Promise.all([poolAskCutoffOf(club.orgId, match.date), askPlacesOpen(match.id)]);
  if (now.getTime() >= cutoff.getTime()) return null;
  return {
    club,
    language: match.activity.org?.language ?? null,
    next: {
      id: match.id,
      status: match.status,
      date: match.date,
      maxPlayers: match.maxPlayers,
      venue: match.activity.venue,
      placesOpen,
      openSquad: match.activity.org?.openSquad === true,
      feePerPlayer: match.feePerPlayer ?? null,
    },
  };
}
