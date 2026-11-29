/** One game's link preview card in English (2026-11-29). See `pool-game-card.ts`. */
import type { PoolGameCardCopy } from "./pool-game-card";

export const POOL_GAME_CARD_EN: PoolGameCardCopy = {
  game: (p) => `${p.weekday} ${p.format} in ${p.area}`,
  gameWithOffer: (game) => `${game}, first game free`,
  when: (p) => `${p.day}, ${p.time}`,
  whenAndWhere: (p) => `${p.when} at ${p.venue}.`,
  places: (n) => (n === 1 ? "1 place open" : `${n} places open`),
  fee: (amount) => `${amount} a game.`,
  join: "Sign up free and MatchTime can offer you a place on WhatsApp.",
  firstGameFreeBadge: "First game free",
  imageAlt: (p) => `MatchTime: ${p.title}. ${p.whenAndWhere}`,
};
