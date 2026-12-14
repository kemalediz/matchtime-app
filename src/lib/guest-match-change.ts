/**
 * A GUEST'S GAME CHANGED: TELL HIM BY DM (Kemal approved the wording,
 * 14 Dec 2026 22:11, T620). Thin I/O around `guest-match-change-rules.ts`.
 *
 * `tellGuestsMatchChanged` is the ONE hook, called after the change has
 * committed by every path that changes a game's format or kickoff before
 * it is played:
 *
 *   - another of the club's formats (`switchMatchToActivity`,
 *     activity-format-switch.ts: the switch page and "@Match Time switch
 *     to 5 a side");
 *   - another size of the same game (`resizeMatch`, format-resize.ts);
 *   - one game moved (`moveOneGame`, activity-kickoff-move.ts: "@Match
 *     Time move Monday's game to 8:15");
 *   - the weekly game's day or time, its games following
 *     (`changeActivityKickoff` and the activity edit form,
 *     `tellGuestsGamesMoved`).
 *
 * Who hears: each live guest of the match (a guest membership for it,
 * partner or pool, a friend link's or an organiser's guest; `guestMatchId`
 * is the one guest mark, guest-membership.ts) whose place the change did
 * not move: still CONFIRMED, or still on the BENCH. Not: club members (the
 * group's post is theirs), a guest the change moved, one who opted out of
 * match DMs (on his guest row, or a partner guest's home club row), one
 * with no number. Nothing for a game cancelled, over, historical or past
 * kickoff, or when nothing a guest sees changed.
 *
 * Route and language, as the game-off DM (match-cancel-guests.ts): a
 * partner guest from his home club's number in its language (a BotJob dm,
 * claim and DM in one transaction); anyone else on the platform channel
 * (`guest-match-change`, the club number) in his pool language, else the
 * club's (claimed, then queued; a failed queue takes the claim back).
 *
 * Held through the match club's quiet hours (`sendAfter`), as the guests'
 * match-day DMs; not sent when the hold would end at or after kickoff.
 * One claim per guest per change (`guestChangeKey`), so a retried request
 * sends nothing twice. Never throws.
 */
import { db } from "./db";
import { loadClubQuietHours } from "./club-quiet-hours";
import { dmOutReachesGuestMatch } from "./guest-dm-out-route";
import {
  GUEST_CHANGE_KIND,
  guestChangeDue,
  guestChangeKey,
  guestChangeSendAfter,
  guestChangeVariant,
  guestMatchChangeText,
  guestVisibleChange,
  type MatchShape,
} from "./guest-match-change-rules";
import { partnerHomeClubOf } from "./guest-membership";
import { normaliseLang } from "./i18n/lang";
import { DEFAULT_QUIET_HOURS } from "./message-hours";
import { queuePlatformDm } from "./platform-jobs";
import { poolLanguagesOf } from "./pool/languages";

export interface MatchBefore {
  kickoff: Date;
  /** The size before; absent: unchanged (a kickoff move). */
  maxPlayers?: number | null;
  /** Each player's status before the change, for a change that moves
   *  places (a format switch). Absent: no place moved (a kickoff move). */
  statuses?: ReadonlyMap<string, string>;
}

export async function tellGuestsMatchChanged(p: { matchId: string; before: MatchBefore; now?: Date }): Promise<{ told: number }> {
  const now = p.now ?? new Date();
  let told = 0;
  try {
    const match = await db.match.findUnique({
      where: { id: p.matchId },
      select: {
        id: true,
        date: true,
        status: true,
        isHistorical: true,
        maxPlayers: true,
        activity: { select: { orgId: true, venue: true, org: { select: { name: true, language: true } } } },
      },
    });
    if (!match || !guestChangeDue({ status: match.status, isHistorical: match.isHistorical, kickoff: match.date, now })) return { told };
    const before: MatchShape = { kickoff: p.before.kickoff, maxPlayers: p.before.maxPlayers === undefined ? match.maxPlayers : p.before.maxPlayers };
    const after: MatchShape = { kickoff: match.date, maxPlayers: match.maxPlayers };
    if (!guestVisibleChange(before, after)) return { told };

    const orgId = match.activity.orgId;
    const guests = await db.membership.findMany({
      where: { orgId, leftAt: null, guestMatchId: match.id },
      select: { userId: true, guestFromOrgId: true, subMatchInviteDm: true },
    });
    if (guests.length === 0) return { told };
    const ids = guests.map((g) => g.userId);
    const homes = [...new Set(guests.map((g) => partnerHomeClubOf(g)).filter((x): x is string => x !== null))];
    const [rows, users, homeOrgs, homeRows, poolLang, quiet] = await Promise.all([
      db.attendance.findMany({ where: { matchId: match.id, userId: { in: ids } }, select: { userId: true, status: true } }),
      db.user.findMany({ where: { id: { in: ids } }, select: { id: true, phoneNumber: true } }),
      homes.length ? db.organisation.findMany({ where: { id: { in: homes } }, select: { id: true, language: true } }) : Promise.resolve([]),
      homes.length
        ? db.membership.findMany({ where: { userId: { in: ids }, orgId: { in: homes }, leftAt: null }, select: { userId: true, orgId: true, subMatchInviteDm: true } })
        : Promise.resolve([]),
      poolLanguagesOf(ids),
      loadClubQuietHours(orgId).catch(() => DEFAULT_QUIET_HOURS),
    ]);
    const hold = guestChangeSendAfter(now, quiet, match.date);
    if (!hold.send) return { told };
    const statusOf = new Map(rows.map((r) => [r.userId, r.status as string]));
    const phoneOf = new Map(users.map((u) => [u.id, u.phoneNumber]));
    const homeLang = new Map(homeOrgs.map((o) => [o.id, o.language]));
    const homeOptedOut = new Set(homeRows.filter((r) => r.subMatchInviteDm === false).map((r) => `${r.userId}:${r.orgId}`));
    const club = match.activity.org?.name ?? "";

    for (const g of guests) {
      const nowStatus = statusOf.get(g.userId);
      const variant = guestChangeVariant(p.before.statuses ? p.before.statuses.get(g.userId) : nowStatus, nowStatus);
      const phone = phoneOf.get(g.userId);
      const home = partnerHomeClubOf(g);
      if (!variant || !phone || g.subMatchInviteDm === false) continue;
      if (home !== null && homeOptedOut.has(`${g.userId}:${home}`)) continue;
      const lang = normaliseLang(home !== null ? homeLang.get(home) : (poolLang.get(g.userId) ?? match.activity.org?.language));
      const out = await dmOutReachesGuestMatch(g.userId, match.id, now).catch(() => false);
      const text = guestMatchChangeText(lang, { club, before, after, venue: match.activity.venue, variant, out });
      const key = guestChangeKey(match.id, g.userId, before, after);
      const claim = { key, kind: GUEST_CHANGE_KIND, matchId: match.id, targetUser: g.userId };
      const digits = phone.replace(/^\+/, "");
      try {
        if (home !== null) {
          // His home club's number, as his "you're in": claim and DM together.
          await db.$transaction(async (tx) => {
            await tx.sentNotification.create({ data: claim });
            await tx.botJob.create({ data: { orgId: home, kind: "dm", phone: digits, text, matchId: match.id, ...(hold.sendAfter ? { sendAfter: hold.sendAfter } : {}) } });
          });
          told++;
          continue;
        }
        try {
          await db.sentNotification.create({ data: claim });
        } catch {
          continue; // already claimed: told, or being told
        }
        try {
          await queuePlatformDm({ phone, purpose: "guest-match-change", refId: key, text, sendAfter: hold.sendAfter });
          told++;
        } catch (err) {
          // Not queued: the claim is taken back so a later try tells him.
          await db.sentNotification.deleteMany({ where: { key } });
          throw err;
        }
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code !== "P2002") console.error(`[guest-match-change] ${match.id}: guest ${g.userId} not told:`, err instanceof Error ? err.message : "failed");
      }
    }
    console.log(`[guest-match-change] ${match.id}: ${told} guest(s) told the game changed`);
  } catch (err) {
    console.error(`[guest-match-change] ${p.matchId}: telling the guests failed:`, err instanceof Error ? err.message : "failed");
  }
  return { told };
}

/** Games a kickoff change moved (`GamesMoved.moved`): each one's guests,
 *  in turn. Never throws. */
export async function tellGuestsGamesMoved(moved: ReadonlyArray<{ matchId: string; from: Date }>, now?: Date): Promise<number> {
  let told = 0;
  for (const m of moved) told += (await tellGuestsMatchChanged({ matchId: m.matchId, before: { kickoff: m.from }, now })).told;
  return told;
}
