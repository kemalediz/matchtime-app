/**
 * THE LINK PREVIEW CARD OF ONE GAME (2026-11-29). SERVER ONLY (the game
 * code is a hash), otherwise pure: no clock, no database.
 *
 * WHY. The Facebook and Nextdoor posts link to /play?src=fb1, and the card
 * under them read "Get offered local football games on WhatsApp", which
 * reads like a mailing list, not a game: posts seen, no sign-ups since 21
 * Nov. A post about one match now links to /play?src=fb1&g=<game code>
 * (`game-share-code.ts`), and the card names that match: "Tuesday 7-a-side
 * in Sutton, first game free", then "Tue 1 Dec, 9:30pm at Goals North
 * Cheam. 3 places open." A new URL per match is also a new card for
 * Facebook, which caches a card per URL.
 *
 * WHEN. Only while the code is the campaign club's next game exactly as
 * the page's own game line names it (`campaign-game-line-loader.ts`
 * `loadCampaignNextGame`: the live campaign, the club's next live match,
 * the pool switch, the cut-off), still live (not cancelled, not
 * completed), not kicked off, within the line's 8 days, with a place open
 * and a venue. Anything else is null and the caller shows the generic
 * card: never a stale or wrong game. The words are the line's own parts
 * (`campaignGameParts`), so card and page cannot disagree.
 *
 * WHAT. Club area, venue, day and time only, never a player. The places
 * open (`askPlacesOpen`, the honest count at the moment the card is read).
 * The fee only when the match has one set (`Match.feePerPlayer`). "First
 * game free" only for a club whose entry carries the offer (Sutton FC,
 * `campaign-game-line.ts`).
 */
import type { Lang } from "../i18n/lang";
import { poolGameCardCopy } from "../i18n/pool-game-card";
import type { PoolLinkPreviewCopy } from "../i18n/pool-link-preview";
import { gbp } from "../payments";
import { campaignGameParts, type CampaignGameClub, type CampaignGameMatch } from "./campaign-game-line";
import { gameShareCode } from "./game-share-code";
import { OPEN_MATCH_STATUSES } from "./matching-rules";

const LIVE: ReadonlySet<string> = new Set(OPEN_MATCH_STATUSES);

/** The campaign club's next game, as the loader found it. */
export interface CampaignNextGame extends CampaignGameMatch {
  id: string;
  status: string;
  /** The agreed fee per player (£), or null while none is set. */
  feePerPlayer?: number | null;
}

/** The card: the share metadata's words, plus what the picture draws. */
export interface CampaignGameCard extends PoolLinkPreviewCopy {
  /** The picture's headline: the game without the offer. */
  headline: string;
  /** The picture's lines under it: when, then where. */
  lines: string[];
}

export function campaignGameCard(a: {
  club: CampaignGameClub | null;
  gameCode: string | null;
  next: CampaignNextGame | null;
  now: Date;
  lang: Lang;
}): CampaignGameCard | null {
  const { club, next } = a;
  if (!a.gameCode || !club || !next) return null;
  if (gameShareCode(next.id) !== a.gameCode) return null;
  if (!LIVE.has(next.status)) return null;
  const parts = campaignGameParts({ club, match: next, now: a.now, lang: a.lang });
  if (!parts) return null;

  const copy = poolGameCardCopy(a.lang);
  const headline = copy.game(parts);
  const title = club.firstGameFree ? copy.gameWithOffer(headline) : headline;
  const when = copy.when(parts);
  const whenAndWhere = copy.whenAndWhere({ when, venue: parts.venue });
  const places = copy.places(next.placesOpen);
  const fee = next.feePerPlayer != null && next.feePerPlayer > 0 ? copy.fee(gbp(next.feePerPlayer)) : null;
  const description = [whenAndWhere, `${places}.`, fee, copy.join].filter(Boolean).join(" ");
  return {
    title,
    description,
    headline,
    lines: [when, parts.venue],
    imageBadge: club.firstGameFree ? copy.firstGameFreeBadge : places,
    imageAlt: copy.imageAlt({ title, whenAndWhere }),
  };
}
