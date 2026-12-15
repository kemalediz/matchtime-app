/**
 * A GUEST'S GAME CHANGED, TURKISH (T620). Same keys as
 * `guest-match-change.en.ts` (the type proves it). The day label is
 * "15 Aralık Salı", followed by "maçı", so no suffix is needed on a date or
 * a time. "YOKUM" is the Turkish OUT, as the guest DMs say it.
 */
import type { GuestMatchChangeStrings } from "./guest-match-change.en";

const venueTr = (v: string | null): string => (v ? `, ${v}` : "");

export const guestMatchChangeTr: GuestMatchChangeStrings = {
  formatAndTime: (p) =>
    `🔁 *${p.club}* ile oynayacağın maçta değişiklik: ${p.day} maçı artık *${p.newFormat}*, başlama saati *${p.newTime}* (önceden ${p.oldFormat}, ${p.oldTime})${venueTr(p.venue)}.`,
  timeOnly: (p) =>
    `🔁 *${p.club}* ile oynayacağın maçta değişiklik: ${p.day} maçının yeni başlama saati *${p.newTime}* (önceden ${p.oldTime})${venueTr(p.venue)}.`,
  formatOnly: (p) =>
    `🔁 *${p.club}* ile oynayacağın maçta değişiklik: ${p.day} maçı artık *${p.newFormat}* (önceden ${p.oldFormat}), saat yine ${p.time}${venueTr(p.venue)}.`,
  stillIn: "Hâlâ kadrodasın ✅",
  stillBench: "Hâlâ yedektesin. Bir yer açılırsa sana yazacağım, lütfen 10 dakika erken gelmeye hazır ol.",
  outNewTime: "Yeni saatte gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
  outFormat: "Artık gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
};
