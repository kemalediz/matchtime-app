/**
 * A guest's game changed (T620), in the language asked for. The tables are
 * `guest-match-change.en.ts` and `guest-match-change.tr.ts`; anything
 * unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { guestMatchChangeEn, type GuestMatchChangeStrings } from "./guest-match-change.en";
import { guestMatchChangeTr } from "./guest-match-change.tr";

export type { GuestMatchChangeStrings };

export const GUEST_MATCH_CHANGE_TABLES: Readonly<Record<Lang, GuestMatchChangeStrings>> = { en: guestMatchChangeEn, tr: guestMatchChangeTr };

export function guestMatchChangeCopy(lang: Lang | string | null | undefined): GuestMatchChangeStrings {
  return GUEST_MATCH_CHANGE_TABLES[normaliseLang(lang)];
}
