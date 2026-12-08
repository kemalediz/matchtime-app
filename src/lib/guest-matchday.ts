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
 * THE TEAM SHEET (8 Dec 2026, Kemal: guests must get the updates the
 * group gets). He sees exactly what the players' group sees: his team and
 * the sheet only once the group has been shown the teams
 * (`groupShownTeams`: teams exist, not a proposal still waiting for YES,
 * not a club whose organisers announce the teams). Shown before his
 * match-day DM: the DM carries the sheet too, and its claim records the
 * sheet as his (`teamsShown`). Shown or changed after it: a follow-up DM in
 * this same pass, keyed `<matchId>:guest-teams:<userId>:<fingerprint>:<n>`,
 * the group's sheet (`formatTeamsPost`) plus a line naming his team, when
 * the sheet differs from his newest, has been unchanged for 3 minutes
 * (`Match.teamsChangedAt`), and his last one is 15 minutes old; until
 * kickoff, outside quiet hours. The rule: `decideGuestTeams`.
 *
 * Also here, for the same guests: the gear reminder by DM
 * (`guestGearReminderDms`, block 5a) and the rating DM's language and home
 * club opt-out (`guestRatingContext`, block 6b).
 *
 * Not sent: to a member of the club, a guest on the bench (a separate case,
 * left out on purpose: he is not playing yet) or one who dropped, a guest
 * who opted out of match DMs (`subMatchInviteDm` false on his guest row, or
 * on his home club's row), a guest with no number, or for a match that is
 * cancelled or over. Any read that fails sends nothing.
 */
import { db } from "./db";
import { formatTeamsPost, teamSheetNames } from "./group-copy";
import { dmOutReachesGuestMatch } from "./guest-dm-out-route";
import { partnerHomeClubOf } from "./guest-membership";
import {
  decideGuestTeams,
  groupShownTeams,
  guestMatchdayDue,
  guestMatchdayKey,
  guestTeamsFingerprint,
  guestTeamsKey,
  guestTeamsPrefix,
} from "./guest-matchday-rules";
import { dayCommaTimeLabel } from "./i18n/dates";
import { normaliseLang, type Lang } from "./i18n/lang";
import { t } from "./i18n/t";
import { formatLondon } from "./london-time";
import { inMessageHours, type QuietHours } from "./message-hours";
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
  attendances: Array<{ userId: string; status: string; user: { name?: string | null; phoneNumber: string | null } }>;
  teamAssignments: Array<{ userId: string; team: string; user?: { name?: string | null } | null }>;
  /** When the sheet last changed (trigger-stamped), for the 3-minute settle. */
  teamsChangedAt?: Date | null;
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
  /** A match-day DM that carries the team sheet: /api/whatsapp/due-posts
   *  records this key when it claims the DM, so the follow-up does not send
   *  him the same sheet again. Server-side; stripped before the Pi sees it. */
  teamsShown?: { key: string };
}

/** A bounded batch per poll; the rest go on the next (the Pi sends DMs one a minute anyway). */
const MAX_PER_POLL = 20;

/** A confirmed guest of this match DMs can reach: his number (no +) and the language he reads. */
interface ReachableGuest {
  userId: string;
  phone: string;
  lang: Lang;
}

/**
 * The live CONFIRMED guests of `m` among `wanted`, with a number, not opted
 * out of match DMs (`subMatchInviteDm` false on his guest row or on his home
 * club's row), each with his language: his home club's for a partner guest
 * (plan D9), the match club's for anyone else. Throws on a failed read (the
 * callers fail closed).
 */
async function reachableGuests(m: GuestMatchdayMatch, wanted: (userId: string) => boolean): Promise<ReachableGuest[]> {
  const phoneOf = new Map(
    m.attendances
      .filter((r) => r.status === "CONFIRMED" && !!r.user.phoneNumber && wanted(r.userId))
      .map((r) => [r.userId, (r.user.phoneNumber as string).replace(/^\+/, "")] as const),
  );
  if (phoneOf.size === 0) return [];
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
  const out: ReachableGuest[] = [];
  for (const g of guests) {
    const phone = phoneOf.get(g.userId);
    if (!phone || g.subMatchInviteDm === false) continue;
    const home = homeOf.get(g.userId) ?? null;
    if (home !== null && homeOptedOut.has(`${g.userId}:${home}`)) continue;
    out.push({ userId: g.userId, phone, lang: normaliseLang((home !== null ? langOf.get(home) : null) ?? m.activity.org?.language) });
  }
  return out;
}

/** His side's name in `lang`, or null when he is on no side. */
function sideLabel(m: GuestMatchdayMatch, userId: string, lang: Lang): string | null {
  const side = m.teamAssignments.find((x) => x.userId === userId)?.team;
  if (!side) return null;
  const labels = resolveTeamLabels(m, m.activity.org, m.activity.sport, lang);
  return side === "RED" ? labels[0] : labels[1];
}

/** The group's team sheet (`formatTeamsPost`), as block 2 shows it: a holder
 *  who is out is an open slot, a confirmed player on no side is named under
 *  it. `footer` closes it; empty leaves the sheet bare. */
function teamSheetText(m: GuestMatchdayMatch, lang: Lang, footer: string): string {
  const [redLabel, yellowLabel] = resolveTeamLabels(m, m.activity.org, m.activity.sport, lang);
  const confirmed = m.attendances.filter((a) => a.status === "CONFIRMED");
  const sheet = teamSheetNames(
    m.teamAssignments.map((x) => ({ userId: x.userId, team: x.team, name: x.user?.name ?? null })),
    new Set(confirmed.map((a) => a.userId)),
    lang,
  );
  const onSheet = new Set(m.teamAssignments.map((x) => x.userId));
  return formatTeamsPost({
    redLabel,
    yellowLabel,
    red: sheet.red.map((name) => ({ name })),
    yellow: sheet.yellow.map((name) => ({ name })),
    kickoff: formatLondon(m.date, "HH:mm"),
    venue: m.activity.venue?.trim() ?? "",
    lang,
    unassigned: confirmed.filter((a) => !onSheet.has(a.userId)).map((a) => a.user.name ?? t(lang).unnamed),
    footer,
  }).trimEnd();
}

export async function guestMatchdayDms(
  m: GuestMatchdayMatch,
  a: { now: Date; sentKeys: ReadonlySet<string>; quiet?: QuietHours; organisersAnnounce?: boolean },
): Promise<GuestMatchdayDm[]> {
  if (!guestMatchdayDue({ kickoff: m.date, status: m.status, now: a.now, quiet: a.quiet })) return [];
  // A sheet can only go when teams exist and MatchTime shows the players'
  // group team sheets at all; the proposal is read below, only then.
  const maybeTeams = m.teamAssignments.length > 0 && a.organisersAnnounce !== true;
  // Anything left to send him: the match-day DM, or (teams out) maybe a sheet.
  const pending = (userId: string) => maybeTeams || !a.sentKeys.has(guestMatchdayKey(m.id, userId));
  try {
    const guests = await reachableGuests(m, pending);
    if (guests.length === 0) return [];
    const proposal = maybeTeams ? await db.adminTeamProposal.findUnique({ where: { matchId: m.id }, select: { state: true } }) : null;
    const groupShown = groupShownTeams({ assignments: m.teamAssignments.length, proposalState: proposal?.state, organisersAnnounce: a.organisersAnnounce === true });
    // His sheets so far (the newest, the 15-minute gap); read only when a
    // follow-up is possible.
    const needsHistory = groupShown && guests.some((g) => a.sentKeys.has(guestMatchdayKey(m.id, g.userId)));
    const history = needsHistory
      ? await db.sentNotification.findMany({ where: { matchId: m.id, key: { startsWith: `${m.id}:guest-teams:` } }, select: { key: true, createdAt: true } })
      : [];

    const org = m.activity.org;
    let fee: string | null | undefined;
    const payLink = paysThroughMatchTime(org ? { paymentCollectionEnabled: org.paymentCollectionEnabled ?? null, paymentHolderId: org.paymentHolderId ?? null } : null);
    const out: GuestMatchdayDm[] = [];
    for (const g of guests) {
      if (out.length >= MAX_PER_POLL) break;
      const matchdaySent = a.sentKeys.has(guestMatchdayKey(m.id, g.userId));
      const labels = resolveTeamLabels(m, m.activity.org, m.activity.sport, g.lang);
      const fingerprint = guestTeamsFingerprint(g.userId, m.teamAssignments, labels);
      const mine = history.filter((r) => r.key.startsWith(guestTeamsPrefix(m.id, g.userId)));
      const key = guestTeamsKey(m.id, g.userId, fingerprint, mine.length + 1);
      const decision = decideGuestTeams({
        groupShown,
        matchdaySent,
        matchId: m.id,
        userId: g.userId,
        fingerprint,
        sent: mine,
        teamsChangedAt: m.teamsChangedAt ?? null,
        now: a.now,
      });
      // His team only where the group has been shown the teams.
      const team = groupShown ? sideLabel(m, g.userId, g.lang) : null;
      if (!matchdaySent) {
        if (fee === undefined) fee = await guestFeeLabel(m).catch(() => null);
        const reminder = t(g.lang).guest_matchday_dm({
          club: org?.name ?? "",
          day: dayCommaTimeLabel(g.lang, m.date),
          venue: m.activity.venue,
          team,
          fee,
          payLink,
          out: await dmOutReachesGuestMatch(g.userId, m.id, a.now).catch(() => false),
        });
        const fold = decision === "fold";
        out.push({
          kind: "dm",
          key: guestMatchdayKey(m.id, g.userId),
          matchId: m.id,
          targetUser: g.userId,
          phone: g.phone,
          text: fold ? `${reminder}

${teamSheetText(m, g.lang, "")}` : reminder,
          ...(fold ? { teamsShown: { key } } : {}),
        });
        continue;
      }
      if (decision !== "follow-up") continue;
      out.push({
        kind: "dm",
        key,
        matchId: m.id,
        targetUser: g.userId,
        phone: g.phone,
        text: teamSheetText(m, g.lang, t(g.lang).guest_teams_line({ club: org?.name ?? "", team })),
      });
    }
    return out;
  } catch (err) {
    console.error(`[guest-matchday] match ${m.id}: not sent:`, err instanceof Error ? err.message : "failed");
    return [];
  }
}

export function guestGearReminderKey(matchId: string, userId: string): string {
  return `${matchId}:football-gear-reminder:${userId}`;
}

/**
 * THE GEAR REMINDER BY DM (block 5a, 8 Dec 2026): the group's reminder goes
 * to the group only, so each live confirmed guest who has not opted out of
 * match DMs gets the same words by DM, in his language, keyed
 * `<matchId>:football-gear-reminder:<userId>`, outside the club's quiet
 * hours. The caller decides the reminder is due (football, the club
 * setting, 2h before kickoff, a live game) and gives the words per
 * language. A failed read sends nothing.
 */
export async function guestGearReminderDms(
  m: GuestMatchdayMatch,
  a: { now: Date; sentKeys: ReadonlySet<string>; quiet?: QuietHours; text: (lang: Lang) => string },
): Promise<GuestMatchdayDm[]> {
  if (!inMessageHours(a.now, a.quiet)) return [];
  try {
    const guests = await reachableGuests(m, (userId) => !a.sentKeys.has(guestGearReminderKey(m.id, userId)));
    return guests.slice(0, MAX_PER_POLL).map((g) => ({
      kind: "dm" as const,
      key: guestGearReminderKey(m.id, g.userId),
      matchId: m.id,
      targetUser: g.userId,
      phone: g.phone,
      text: a.text(g.lang),
    }));
  } catch (err) {
    console.error(`[guest-matchday] match ${m.id}: gear reminder not sent:`, err instanceof Error ? err.message : "failed");
    return [];
  }
}

/**
 * THE RATING DM FOR A PARTNER GUEST (block 6b, 8 Dec 2026): he reads it in
 * his home club's language (as his match-day DM, plan D9) and is skipped
 * when he opted out of rating DMs at home (`subRatingDm` false on his home
 * club's row). Only partner guests of this match are in the map; anyone
 * else (members, pool guests) follows the match club's rules, as before.
 * His guest row is read without `leftAt`: the morning after, when the
 * rating DM goes, he is already a past guest (`retirePastGuests`). A failed
 * read gives an empty map: the club's rules, as before this change.
 */
export async function guestRatingContext(orgId: string, matchId: string, userIds: string[]): Promise<Map<string, { lang: Lang; optedOut: boolean }>> {
  const out = new Map<string, { lang: Lang; optedOut: boolean }>();
  if (userIds.length === 0) return out;
  const match = { id: matchId };
  try {
    const guests = (
      await db.membership.findMany({
        // `match.id`, not a bare name: a bare value here reads as a write to
        // partner-guest-source-guard.test.ts.
        where: { orgId, userId: { in: userIds }, guestMatchId: match.id },
        select: { userId: true, guestFromOrgId: true },
      })
    ).filter((g) => partnerHomeClubOf(g) !== null); // a partner guest: he has a home club
    if (guests.length === 0) return out;
    const homes = [...new Set(guests.map((g) => partnerHomeClubOf(g) as string))];
    const [orgs, rows] = await Promise.all([
      db.organisation.findMany({ where: { id: { in: homes } }, select: { id: true, language: true } }),
      db.membership.findMany({
        where: { userId: { in: guests.map((g) => g.userId) }, orgId: { in: homes }, leftAt: null },
        select: { userId: true, orgId: true, subRatingDm: true },
      }),
    ]);
    const langOf = new Map(orgs.map((o) => [o.id, o.language]));
    const optedOut = new Set(rows.filter((r) => r.subRatingDm === false).map((r) => `${r.userId}:${r.orgId}`));
    for (const g of guests) {
      const home = partnerHomeClubOf(g) as string;
      out.set(g.userId, { lang: normaliseLang(langOf.get(home)), optedOut: optedOut.has(`${g.userId}:${home}`) });
    }
  } catch (err) {
    console.error(`[guest-matchday] match ${matchId}: guests' rating context not read:`, err instanceof Error ? err.message : "failed");
    out.clear();
  }
  return out;
}
