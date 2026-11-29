/**
 * The words of ONE GAME's link preview card (2026-11-29): what Facebook,
 * Nextdoor, WhatsApp and X show under a /play?src=fb1&g=<code> link, and
 * what the picture (`src/app/play/game-image/route.tsx`) draws. CLIENT-SAFE.
 * The rules for when a card shows at all are `pool/campaign-game-card.ts`.
 *
 * Club, venue, day and time only: never a player's name or number. A price
 * only when the match fee is set; "first game free" only for a club that
 * gives it. House rules (unit tested in `pool/__tests__/campaign-game-card.test.ts`):
 * no em or en dashes, "bench" never "waiting list", WhatsApp never "bot".
 */
import { normaliseLang, type Lang } from "./lang";
import { POOL_GAME_CARD_EN } from "./pool-game-card.en";
import { POOL_GAME_CARD_TR } from "./pool-game-card.tr";

export interface PoolGameCardCopy {
  /** The game: "Tuesday 7-a-side in Sutton". */
  game: (p: { weekday: string; format: string; area: string }) => string;
  /** The game with the club's offer: "Tuesday 7-a-side in Sutton, first game free". */
  gameWithOffer: (game: string) => string;
  /** "Tue 1 Dec, 9:30pm". */
  when: (p: { day: string; time: string }) => string;
  /** "Tue 1 Dec, 9:30pm at Goals North Cheam." */
  whenAndWhere: (p: { when: string; venue: string }) => string;
  /** "3 places open" (no full stop). */
  places: (n: number) => string;
  /** "£6 a game." */
  fee: (amount: string) => string;
  /** What signing up does, one sentence. */
  join: string;
  /** The picture's pill for a club that gives the first game free. */
  firstGameFreeBadge: string;
  /** The picture's alt text. */
  imageAlt: (p: { title: string; whenAndWhere: string }) => string;
}

const BY_LANG: Record<Lang, PoolGameCardCopy> = { en: POOL_GAME_CARD_EN, tr: POOL_GAME_CARD_TR };

export function poolGameCardCopy(lang: Lang | string | null | undefined): PoolGameCardCopy {
  return BY_LANG[normaliseLang(lang)];
}
