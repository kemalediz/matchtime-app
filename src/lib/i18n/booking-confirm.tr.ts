/**
 * THE CLEAR BOOKING CONFIRMATION, TURKISH (T613). Same keys as
 * `booking-confirm.en.ts` (the type proves it). The day label is
 * "15 Aralık Salı 21:30", so the sentence puts it after a colon and needs
 * no suffix. "YOKUM" is the Turkish OUT, as the guest DMs say it.
 */
import type { BookingConfirmStrings } from "./booking-confirm.en";

export const bookingConfirmTr: BookingConfirmStrings = {
  head: "✅ Yerin kesinleşti!",
  playing: (p) => `${p.club} ile oynuyorsun: ${p.day}${p.where ? `, ${p.where}` : ""}.${p.map ? ` Harita: ${p.map}` : ""}`,
  arrive: "Takım seni bekliyor, lütfen 10 dakika erken gel.",
  give_back_link: (p) => `Gelemeyecek misin? Yerini buradan geri bırakabilirsin: ${p.link}`,
  give_back_out: "Gelemeyecek misin? Buraya *YOKUM* yazabilirsin.",
  still_in: (p) => `👍 Maçtasın: ${p.club}, ${p.day}. Görüşmek üzere!`,
  still_bench: (p) => `👍 Yedektesin: ${p.club}, ${p.day}. Bir yer açılırsa sana yazarım.`,
  guest_fee: (p) => `Maç başı ${p.fee}${p.payLink ? ", ödeme bağlantısı maçtan sonra gelecek" : ""}.`,
};
