/**
 * The further wave's words (Kemal, 8 Dec 2026) in the language asked for.
 * The tables are `pool-near-miss.en.ts` and `pool-near-miss.tr.ts`;
 * anything unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { poolCopy } from "./pool-offer";
import { poolNearMissEn, type PoolNearMissStrings } from "./pool-near-miss.en";
import { poolNearMissTr } from "./pool-near-miss.tr";

export type { PoolNearMissStrings };

export const POOL_NEAR_MISS_TABLES: Readonly<Record<Lang, PoolNearMissStrings>> = { en: poolNearMissEn, tr: poolNearMissTr };

export function nearMissCopy(lang: Lang | string | null | undefined): PoolNearMissStrings {
  return POOL_NEAR_MISS_TABLES[normaliseLang(lang)];
}

/** The match page's line once offers are out: the usual count, or nearby
 *  and further apart when some went a little further. */
export function panelAskedLine(lang: Lang | string | null | undefined, a: { asked: number; askedFurther?: number; declined: number }): string {
  const further = a.askedFurther ?? 0;
  if (further <= 0) return poolCopy(lang).panel_asked({ asked: a.asked, declined: a.declined });
  return nearMissCopy(lang).panel_asked_further({ nearby: Math.max(0, a.asked - further), further, declined: a.declined });
}
