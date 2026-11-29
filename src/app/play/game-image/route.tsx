/**
 * ONE GAME's picture under a post's /play?src=fb1&g=<game code> link
 * (2026-11-29), 1200x630: "Tuesday 7-a-side in Sutton", when, where, and a
 * pill ("First game free" for a club that gives it, else the places open).
 * /play's metadata points og:image and twitter:image here only while it
 * has a card for the game (`page.tsx` gameCardFor); this route checks again
 * itself, by the same loader, so a picture fetched later (Facebook
 * re-scrapes) never draws a game that has gone: past, cancelled, full or
 * unknown, it draws the generic /play picture.
 *
 * Public (`public-paths.ts`): link preview fetchers have no session. Read
 * from the database per request, so a short shared cache only, never the
 * year-long one ImageResponse sets by default.
 */
import { loadCampaignGameCard } from "@/lib/pool/campaign-game-line-loader";
import { campaignGameClub } from "@/lib/pool/campaign-game-line";
import { poolLinkPreviewCopy } from "@/lib/i18n/pool-link-preview";
import { poolSignupPausedForPage } from "@/lib/pool/flags-page";
import { readGameShareCode } from "@/lib/pool/game-share-code";
import { readSignupSource } from "@/lib/pool/profile-fields";
import { poolEnvForRequest } from "@/lib/pool/switch-env";
import { renderSharePicture, type SharePictureWords } from "../share-picture";

export const dynamic = "force-dynamic";

/** Five minutes: long enough for a burst of fetchers, short enough to follow the game. */
const GAME_IMAGE_CACHE_CONTROL = "public, max-age=300, s-maxage=300";

export async function GET(request: Request): Promise<Response> {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const words = (await gameWords(readSignupSource(params).campaignCode, readGameShareCode(params))) ?? genericWords();
  return renderSharePicture(words, { headers: { "cache-control": GAME_IMAGE_CACHE_CONTROL } });
}

async function gameWords(campaignCode: string | null, gameCode: string | null): Promise<SharePictureWords | null> {
  if (!gameCode || !campaignGameClub(campaignCode)) return null;
  try {
    const [paused, env] = await Promise.all([poolSignupPausedForPage(), poolEnvForRequest()]);
    if (paused) return null;
    const card = await loadCampaignGameCard(campaignCode, gameCode, { env });
    return card ? { headline: card.headline, lines: card.lines, badge: card.imageBadge } : null;
  } catch {
    return null;
  }
}

function genericWords(): SharePictureWords {
  const copy = poolLinkPreviewCopy("en");
  return { headline: copy.title, badge: copy.imageBadge };
}
