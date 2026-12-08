/**
 * GAMES A LITTLE BEYOND A PLAYER'S OWN LIMIT (Kemal, 8 Dec 2026), ENGLISH.
 * The further wave's own words (`pool/near-miss.ts`): the line on top of
 * the offer DM, the match page's count, and the help and guide lines.
 * House rules (`__tests__/pool-near-miss-copy.test.ts`): no em or en
 * dash, no slash as a separator, "bench" never "waiting list". Miles
 * arrive already written (`offer-copy.ts` `milesLabel`).
 */
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const milesText = (p: { miles: string; one: boolean }) => `${p.miles} ${p.one ? "mile" : "miles"}`;

export const poolNearMissEn = {
  /** On top of a further offer: how far, his own limit, then the usual offer. */
  offer_further: (p: { miles: string; one: boolean; limit: string; limitOne: boolean }) =>
    `📏 This game is ${milesText(p)} away, further than your ${milesText({ miles: p.limit, one: p.limitOne })}. Want it anyway?`,
  /** The match page, once offers are out and some went a little further. */
  panel_asked_further: (p: { nearby: number; further: number; declined: number }) =>
    `Asked ${p.nearby > 0 ? `${p.nearby} nearby ${plural(p.nearby, "player", "players")} and ${p.further} a little further` : `${p.further} ${plural(p.further, "player", "players")} a little further away`}${
      p.declined > 0 ? `, ${p.declined} said no` : ""
    }.`,
  /** "help pool", a player's side. */
  help_player: (p: { max: number }) =>
    `Now and then a game a little further than your travel distance (up to ${p.max} miles away) is offered as a question: the message says how far it is, and you decide.`,
  /** "help pool", an organiser's side. */
  help_admin: (p: { max: number }) =>
    `If players within their own travel distance can't fill your places, MatchTime also asks players a little further away (up to ${p.max} miles), as a question.`,
};

export type PoolNearMissStrings = { readonly [K in keyof typeof poolNearMissEn]: (typeof poolNearMissEn)[K] };
