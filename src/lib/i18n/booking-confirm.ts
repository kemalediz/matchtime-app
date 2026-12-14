/**
 * The clear booking confirmation (T613), in the language asked for. The
 * tables are `booking-confirm.en.ts` and `booking-confirm.tr.ts`; anything
 * unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { bookingConfirmEn, type BookingConfirmStrings } from "./booking-confirm.en";
import { bookingConfirmTr } from "./booking-confirm.tr";

export type { BookingConfirmStrings };

export const BOOKING_CONFIRM_TABLES: Readonly<Record<Lang, BookingConfirmStrings>> = { en: bookingConfirmEn, tr: bookingConfirmTr };

export function bookingConfirmCopy(lang: Lang | string | null | undefined): BookingConfirmStrings {
  return BOOKING_CONFIRM_TABLES[normaliseLang(lang)];
}
