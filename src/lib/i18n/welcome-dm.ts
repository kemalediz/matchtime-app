/**
 * The new player welcome DM's words in the language asked for (10 Dec
 * 2026). Tables: `welcome-dm.en.ts`, `welcome-dm.tr.ts`; anything unknown
 * is English.
 */
import { normaliseLang, type Lang } from "./lang";
import { welcomeDmEn, type WelcomeDmStrings } from "./welcome-dm.en";
import { welcomeDmTr } from "./welcome-dm.tr";

export type { WelcomeDmStrings };

export const WELCOME_DM_TABLES: Readonly<Record<Lang, WelcomeDmStrings>> = { en: welcomeDmEn, tr: welcomeDmTr };

export function welcomeDmCopy(lang: Lang | string | null | undefined): WelcomeDmStrings {
  return WELCOME_DM_TABLES[normaliseLang(lang)];
}
