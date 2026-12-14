/**
 * A STRANGER'S DM, WELCOMED (Kemal, 14 Dec 2026, T606 part B), ENGLISH.
 * Someone in no club and not on the player list writes to MatchTime
 * privately: one short welcome, at most once a week (`pool/stranger-welcome.ts`).
 * Facts only, the same for everybody: what the free player list is, how it
 * works, and the join link. Never a price, never "first game free" (a
 * Sutton-only fact), no name, no number.
 *
 * House rules (`pool/__tests__/stranger-welcome-copy.test.ts`): no em or en
 * dash, "bench" never "waiting list", no time-of-day greeting, one emoji at
 * most, Turkish never equal to English. WhatsApp bold is *one star*.
 */
export const poolStrangerEn = {
  hello: "👋 Hi, this is MatchTime.",
  what: "MatchTime keeps a free player list for people who want a game.",
  how: "How it works: tell us your area and the days you play. When a game near you needs a player, MatchTime messages you.",
  join: (p: { link: string }) => `Join the list here: ${p.link}`,
};

export type PoolStrangerStrings = { readonly [K in keyof typeof poolStrangerEn]: (typeof poolStrangerEn)[K] };
