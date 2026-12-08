/**
 * Bringing a guest who played into the club's group, in the language asked
 * for (Kemal, 8 Dec 2026). The tables are `guest-group-invite.en.ts` and
 * `guest-group-invite.tr.ts`; anything unknown is English, as `t()` does.
 */
import { normaliseLang, type Lang } from "./lang";
import { guestGroupInviteEn, type GuestGroupInviteStrings } from "./guest-group-invite.en";
import { guestGroupInviteTr } from "./guest-group-invite.tr";

export type { GuestGroupInviteStrings };

export const GUEST_GROUP_INVITE_TABLES: Readonly<Record<Lang, GuestGroupInviteStrings>> = { en: guestGroupInviteEn, tr: guestGroupInviteTr };

export function guestGroupInviteCopy(lang: Lang | string | null | undefined): GuestGroupInviteStrings {
  return GUEST_GROUP_INVITE_TABLES[normaliseLang(lang)];
}
