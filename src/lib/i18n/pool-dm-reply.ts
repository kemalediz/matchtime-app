/**
 * A player-list member's own DM, answered (Kemal, 14 Dec 2026, T606), in
 * the language asked for. The tables are `pool-dm-reply.en.ts` and
 * `pool-dm-reply.tr.ts`; anything unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { poolDmReplyEn, type PoolDmReplyStrings } from "./pool-dm-reply.en";
import { poolDmReplyTr } from "./pool-dm-reply.tr";

export type { PoolDmReplyStrings };

export const POOL_DM_REPLY_TABLES: Readonly<Record<Lang, PoolDmReplyStrings>> = { en: poolDmReplyEn, tr: poolDmReplyTr };

export function poolDmReplyCopy(lang: Lang | string | null | undefined): PoolDmReplyStrings {
  return POOL_DM_REPLY_TABLES[normaliseLang(lang)];
}
