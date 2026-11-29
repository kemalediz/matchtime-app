/** One game's link preview card in Turkish (2026-11-29). See `pool-game-card.ts`. */
import type { PoolGameCardCopy } from "./pool-game-card";

export const POOL_GAME_CARD_TR: PoolGameCardCopy = {
  game: (p) => `${p.area}, ${p.weekday} ${p.format} maçı`,
  gameWithOffer: (game) => `${game}: ilk maç ücretsiz`,
  when: (p) => `${p.day}, ${p.time}`,
  whenAndWhere: (p) => `${p.when}, ${p.venue}.`,
  places: (n) => `${n} yer boş`,
  fee: (amount) => `Maç başı ${amount}.`,
  join: "Ücretsiz kaydol, MatchTime bu maçta sana WhatsApp'tan yer teklif edebilir.",
  firstGameFreeBadge: "İlk maç ücretsiz",
  imageAlt: (p) => `MatchTime: ${p.title}. ${p.whenAndWhere}`,
};
