/**
 * THE CLEAR BOOKING CONFIRMATION, ENGLISH (Kemal, 14 Dec 2026, T613). The
 * one DM a player outside the club's group gets when his place is
 * confirmed: a player-list offer taken (by link or in words), a friend
 * link, a partner club's guest (first come or picked). Assembled by
 * `src/lib/booking-confirm.ts`; pinned in `__tests__/booking-confirm.test.ts`.
 *
 * House rules: no em or en dash, "bench" never "waiting list", no phone
 * number. `where` is the venue with its address in brackets, or whichever
 * of the two is known, or null; `map` a link or null.
 */
export const bookingConfirmEn = {
  head: "✅ Your place is confirmed!",
  playing: (p: { club: string; day: string; where: string | null; map: string | null }) =>
    `You're playing with ${p.club} on ${p.day}${p.where ? `, at ${p.where}` : ""}.${p.map ? ` Map: ${p.map}` : ""}`,
  arrive: "The team is expecting you, so please arrive 10 minutes early.",
  give_back_link: (p: { link: string }) => `Can't make it? You can give your place back here: ${p.link}`,
  give_back_out: "Can't make it? You can reply *OUT* here.",
  /** His DM read as neither yes nor no while he holds the place (Kemal,
   *  15 Dec 2026, T624): a plain reassurance, no links. `day` is the
   *  confirmation's own day and time label. */
  still_in: (p: { club: string; day: string }) => `👍 You're in for ${p.day} with ${p.club}. See you there!`,
  still_bench: (p: { club: string; day: string }) => `👍 You're on the bench for ${p.day} with ${p.club}. I'll message you if a place opens up.`,
  /** A partner club's guest's fee, as the ask post told it (plan 3.7). */
  guest_fee: (p: { fee: string; payLink: boolean }) => `${p.fee} a game${p.payLink ? ", pay link after the game" : ""}.`,
};

export type BookingConfirmStrings = { readonly [K in keyof typeof bookingConfirmEn]: (typeof bookingConfirmEn)[K] };
