/**
 * A stranger's DM, welcomed (Kemal, 14 Dec 2026, T606 part B), in the
 * language asked for. The tables are `pool-stranger.en.ts` and
 * `pool-stranger.tr.ts`; anything unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { poolStrangerEn, type PoolStrangerStrings } from "./pool-stranger.en";
import { poolStrangerTr } from "./pool-stranger.tr";

export type { PoolStrangerStrings };

export const POOL_STRANGER_TABLES: Readonly<Record<Lang, PoolStrangerStrings>> = { en: poolStrangerEn, tr: poolStrangerTr };

export function poolStrangerCopy(lang: Lang | string | null | undefined): PoolStrangerStrings {
  return POOL_STRANGER_TABLES[normaliseLang(lang)];
}
