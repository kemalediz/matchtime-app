/**
 * THE GUEST'S MATCH-DAY DM (Kemal, 8 Dec 2026: "I don't want to fix this by
 * hand going forward"). Thin I/O around `guest-matchday-rules.ts`.
 *
 * A guest (a live guest membership for this match, `guestMatchId` = the
 * match and `leftAt` null: a partner guest, a pool guest, a friend link's
 * or an organiser's guest) is not in the club's WhatsApp group, so he never
 * sees the match-day posts or the team sheet. Each CONFIRMED guest of a live
 * match gets ONE scheduler DM, keyed `<matchId>:guest-matchday:<userId>`
 * (claimed in SentNotification by /api/whatsapp/due-posts, like every
 * scheduler DM), from the match club, at the moment the rules give (17:00
 * London on match day, the club's own match-day post).
 *
 * It says: the club, the day and time, the venue (left out when blank), his
 * team once the teams are published, the fee when known as the ask post
 * says it (`guestFeeLabel`) with the pay link only when the club collects
 * through MatchTime (`paysThroughMatchTime`), and the OUT line only where
 * his DM OUT reaches this match (`dmOutReachesGuestMatch`). A partner guest
 * reads it in his own club's language (plan D9); anyone else in the match
 * club's.
 *
 * Not sent: to a member of the club, a guest on the bench (a separate case,
 * left out on purpose: he is not playing yet) or one who dropped, a guest
 * who opted out of match DMs (`subMatchInviteDm` false on his guest row, or
 * on his home club's row), a guest with no number, or for a match that is
 * cancelled or over. Any read that fails sends nothing.
 */
import { db } from "./db";
import { dmOutReachesGuestMatch } from "./guest-dm-out-route";
import { partnerHomeClubOf } from "./guest-membership";
import { guestMatchdayDue, guestMatchdayKey } from "./guest-matchday-rules";
import { dayCommaTimeLabel } from "./i18n/dates";
import { normaliseLang } from "./i18n/lang";
import { t } from "./i18n/t";
import type { QuietHours } from "./message-hours";
import { guestFeeLabel } from "./monthly-week-asks";
import { paysThroughMatchTime } from "./monthly-week-asks-rules";
import { resolveTeamLabels } from "./team-labels";

type Labels = { teamLabels?: string[] | null } | null | undefined;

/** The slice of the scheduler's match row this reads. */
export interface GuestMatchdayMatch {
  id: string;
  date: Date;
  status: string;
  feePerPlayer: number | null;
  teamLabels?: string[] | null;
  attendances: Array<{ userId: string; status: string; user: { phoneNumber: string | null } }>;
  teamAssignments: Array<{ userId: string; team: string }>;
  activity: {
    orgId: string;
    venue: string | null;
    feePerPlayer: number | null;
    feeSplitTotal: boolean;
    sport?: Labels;
    org: ({ name?: string | null; language?: string | null; paymentCollectionEnabled?: boolean | null; paymentHolderId?: string | null } & NonNullable<Labels>) | null;
  };
}

export interface GuestMatchdayDm {
  kind: "dm";
  key: string;
  matchId: string;
  targetUser: string;
  phone: string;
  text: string;
}

/** A bounded batch per poll; the rest go on the next (the Pi sends DMs one a minute anyway). */
const MAX_PER_POLL = 20;

export async function guestMatchdayDms(m: GuestMatchdayMatch, a: { now: Date; sentKeys: ReadonlySet<string>; quiet?: QuietHours }): Promise<GuestMatchdayDm[]> {
  if (!guestMatchdayDue({ kickoff: m.date, status: m.status, now: a.now, quiet: a.quiet })) return [];
  const phoneOf = new Map(
    m.attendances
      .filter((r) => r.status === "CONFIRMED" && !!r.user.phoneNumber && !a.sentKeys.has(guestMatchdayKey(m.id, r.userId)))
      .map((r) => [r.userId, (r.user.phoneNumber as string).replace(/^\+/, "")] as const),
  );
  if (phoneOf.size === 0) return [];
  try {
    const guests = await db.membership.findMany({
      where: { orgId: m.activity.orgId, userId: { in: [...phoneOf.keys()] }, leftAt: null, guestMatchId: m.id },
      select: { userId: true, guestFromOrgId: true, subMatchInviteDm: true },
    });
    if (guests.length === 0) return [];
    const homeOf = new Map(guests.map((g) => [g.userId, partnerHomeClubOf(g)] as const));
    const homes = [...new Set([...homeOf.values()].filter((x): x is string => x !== null))];
    const [homeOrgs, homeRows] = homes.length
      ? await Promise.all([
          db.organisation.findMany({ where: { id: { in: homes } }, select: { id: true, language: true } }),
          db.membership.findMany({
            where: { userId: { in: guests.filter((g) => homeOf.get(g.userId) !== null).map((g) => g.userId) }, orgId: { in: homes }, leftAt: null },
            select: { userId: true, orgId: true, subMatchInviteDm: true },
          }),
        ])
      : [[], []];
    const langOf = new Map(homeOrgs.map((o) => [o.id, o.language]));
    const homeOptedOut = new Set(homeRows.filter((r) => r.subMatchInviteDm === false).map((r) => `${r.userId}:${r.orgId}`));

    const org = m.activity.org;
    const fee = await guestFeeLabel(m).catch(() => null);
    const payLink = paysThroughMatchTime(org ? { paymentCollectionEnabled: org.paymentCollectionEnabled ?? null, paymentHolderId: org.paymentHolderId ?? null } : null);
    const published = m.status === "TEAMS_PUBLISHED";
    const out: GuestMatchdayDm[] = [];
    for (const g of guests) {
      if (out.length >= MAX_PER_POLL) break;
      const phone = phoneOf.get(g.userId);
      if (!phone || g.subMatchInviteDm === false) continue;
      const home = homeOf.get(g.userId) ?? null;
      if (home !== null && homeOptedOut.has(`${g.userId}:${home}`)) continue;
      const lang = normaliseLang((home !== null ? langOf.get(home) : null) ?? org?.language);
      const side = published ? m.teamAssignments.find((x) => x.userId === g.userId)?.team : undefined;
      const labels = side ? resolveTeamLabels(m, org, m.activity.sport, lang) : null;
      out.push({
        kind: "dm",
        key: guestMatchdayKey(m.id, g.userId),
        matchId: m.id,
        targetUser: g.userId,
        phone,
        text: t(lang).guest_matchday_dm({
          club: org?.name ?? "",
          day: dayCommaTimeLabel(lang, m.date),
          venue: m.activity.venue,
          team: labels ? (side === "RED" ? labels[0] : labels[1]) : null,
          fee,
          payLink,
          out: await dmOutReachesGuestMatch(g.userId, m.id, a.now).catch(() => false),
        }),
      });
    }
    return out;
  } catch (err) {
    console.error(`[guest-matchday] match ${m.id}: not sent:`, err instanceof Error ? err.message : "failed");
    return [];
  }
}
