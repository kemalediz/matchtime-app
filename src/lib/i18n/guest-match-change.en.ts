/**
 * A GUEST'S GAME CHANGED, ENGLISH (Kemal approved the wording, 14 Dec 2026
 * 22:11, T620). The DM a guest outside the club's group gets when his
 * game's format or kickoff changes before kickoff. Assembled by
 * `src/lib/guest-match-change-rules.ts` (`guestMatchChangeText`); pinned in
 * `__tests__/guest-match-change-rules.test.ts`.
 *
 * Three lines: what changed, where he stands (the arrive line is the
 * booking confirmation's, `booking-confirm.en.ts`), and how to give the
 * place back. `day` is "Tue 15 Dec"; `newTime`/`oldTime` "21:15"; formats
 * "5-a-side". `at` is the venue or null (then its part is left out).
 *
 * House rules: no em or en dash, "bench" never "waiting list", no phone
 * number.
 */
const venueEn = (v: string | null): string => (v ? `, at ${v}` : "");

export const guestMatchChangeEn = {
  formatAndTime: (p: { club: string; day: string; newFormat: string; newTime: string; oldFormat: string; oldTime: string; venue: string | null }) =>
    `🔁 Change to your game with *${p.club}*: ${p.day} is now *${p.newFormat}*, kickoff *${p.newTime}* (was ${p.oldFormat} at ${p.oldTime})${venueEn(p.venue)}.`,
  timeOnly: (p: { club: string; day: string; newTime: string; oldTime: string; venue: string | null }) =>
    `🔁 Change to your game with *${p.club}*: ${p.day} now kicks off at *${p.newTime}* (was ${p.oldTime})${venueEn(p.venue)}.`,
  formatOnly: (p: { club: string; day: string; newFormat: string; oldFormat: string; time: string; venue: string | null }) =>
    `🔁 Change to your game with *${p.club}*: ${p.day} is now *${p.newFormat}* (was ${p.oldFormat}), still at ${p.time}${p.venue ? ` at ${p.venue}` : ""}.`,
  /** Followed by the booking confirmation's arrive line. */
  stillIn: "You're still in ✅",
  stillBench: "You're still on the bench. If a place opens up I'll message you, so please be ready to arrive 10 minutes early.",
  outNewTime: "Can't make the new time? Please reply *OUT* here so someone else can play.",
  outFormat: "Can't make it now? Please reply *OUT* here so someone else can play.",
};

export type GuestMatchChangeStrings = { readonly [K in keyof typeof guestMatchChangeEn]: (typeof guestMatchChangeEn)[K] };
