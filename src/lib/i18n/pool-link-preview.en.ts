/** A shared /play link's preview in English (2026-11-03; reworded 2026-11-29). See `pool-link-preview.ts`.
 *  The title used to be "Get offered local football games on WhatsApp", and
 *  the description opened "A free list": it read like a mailing list, not
 *  a game. It now leads with the games. A post about one game gets that
 *  game's card instead (`pool/campaign-game-card.ts`). */
import type { PoolLinkPreviewCopy } from "./pool-link-preview";

export const POOL_LINK_PREVIEW_EN: PoolLinkPreviewCopy = {
  title: "Local football games near you, on WhatsApp",
  description:
    "Free to join: say your area and the days you can play, get a WhatsApp message when a game near you is a player short, and you choose whether to play.",
  imageAlt: "MatchTime: local football games near you, on WhatsApp. Free to join.",
  imageBadge: "Free to join",
};
