/**
 * BRINGING A GUEST WHO PLAYED INTO THE CLUB'S GROUP: THE QUESTION TO HIM
 * (Kemal, 8 Dec 2026). Thin I/O around `guest-group-invite-rules.ts`.
 *
 * On every platform poll (`platform-sweeps.ts`), with
 * GUEST_GROUP_INVITE_ENABLED on: every guest (a guest membership for the
 * match, `guestMatchId` set: partner, pool, friend or organiser's guest)
 * who PLAYED a game of a club with a WhatsApp group (`invitationResult`:
 * a confirmed place on a completed game, not waiting for the 24-hour
 * no-show window)
 * gets ONE question, the morning after, 10:00 to 21:00 London (and outside
 * the club's own quiet hours, when it set later ones): would he
 * like to join the club's group? Written as one `ClubInvitation` (origin
 * `guest-after-game`) and its DM (purpose `club-invite-ask`, the pool
 * question's purpose) in one transaction, so a question exists exactly when
 * its DM was queued. The partial unique index (one open invitation per club
 * and person) stops two pollers asking twice.
 *
 * Never asked: a club that is dormant or that MatchTime does not serve
 * (`isClubOperational`), anyone in the club's WhatsApp group (`inClubGroup`;
 * a member never seen in it is asked), a guest who switched off match DMs
 * (`subMatchInviteDm` false on his guest row or his home club's row), one
 * with a stopped or deleted pool profile or blocked by the club, one with
 * no number, a guest of a club with no WhatsApp group, and anyone this club
 * asked before (any invitation, any origin, whatever he answered: "never
 * re-ask"; except his own "not now", Kemal 8 Dec 2026: asked again after
 * the next game he plays after saying it, at most three asks per club,
 * `guestAskBlocked`), and a partner guest who got the partner pool invite (one ask
 * per person, review of 2c0fab5a, 8). A pool club's pool guests are asked
 * by the pool an hour after the game (`club-invitation.ts`), which this
 * then counts as asked before.
 *
 * His answer is the pool's My invitations page, Join or No thanks
 * (`answerAsPlayer`), linked signed from the DM, or since 8 Dec 2026 a
 * plain reply in words ("yes please", "no thanks"), read by a small yes/no
 * reader and acted on through the same `answerAsPlayer`
 * (`guest-invite-reply.ts`).
 */
import { db } from "../db";
import { isClubOperational } from "../club-approval-state";
import { dayLabel } from "../i18n/dates";
import { guestGroupInviteCopy } from "../i18n/guest-group-invite";
import { GUEST_MEMBER_WHERE, partnerHomeClubOf } from "../guest-membership";
import { isGuestGroupInviteEnabled } from "../guest-group-invite-flag";
import { notPlayedKey } from "../match-cancel-keys";
import { inMessageHours, quietHoursOf, QUIET_HOURS_SELECT } from "../message-hours";
import { queuePlatformDm, type PlatformDmClient } from "../platform-jobs";
import {
  GUEST_INVITE_LATER_PREFIX,
  GUEST_INVITE_ORIGIN,
  guestAskBlocked,
  guestInviteAskDue,
  guestInviteAskWindow,
  guestInviteKickoffRange,
  guestInviteLaterKey,
  isGuestInviteOrigin,
  type PastGuestInvitation,
} from "./guest-group-invite-rules";
import { guestLanguageFor } from "./guest-group-invite-notify";
import { loadGuestFacts } from "./guest-report-loader";
import { invitationResult } from "./guest-report";
import { buildPoolInvitationsLink } from "./links";
import { partnerInviteKey } from "./partner-invite-rules";

type Env = Record<string, string | undefined>;

/** A bounded batch per poll; the rest go on the next. */
const MAX_PER_POLL = 20;

export async function askGuestsToJoinGroups(now: Date, env: Env = process.env): Promise<number> {
  if (!isGuestGroupInviteEnabled(env)) return 0;
  const range = guestInviteKickoffRange(now);
  const t = now.getTime();
  const recent = (
    await db.match.findMany({
      where: { date: { gte: range.from, lte: range.to }, status: { not: "CANCELLED" } },
      select: { id: true, date: true, status: true, activity: { select: { orgId: true, matchDurationMins: true } } },
      take: 300,
    })
  ).filter((m) => {
    // The window first: outside it nothing more is read.
    const w = guestInviteAskWindow(m.date);
    return t >= w.from.getTime() && t < w.until.getTime();
  });
  if (recent.length === 0) return 0;
  const matchOf = new Map(recent.map((m) => [m.id, m]));

  // The clubs of those games' guest rows, then the rows for those games
  // (a read keyed by club: the guest columns are only ever WRITTEN by
  // partner-guest.ts, `partner-guest-source-guard.test.ts`).
  const gameClubs = [...new Set(recent.map((m) => m.activity.orgId))];
  const guests = (
    await db.membership.findMany({
      where: { ...GUEST_MEMBER_WHERE, orgId: { in: gameClubs } },
      select: { userId: true, orgId: true, guestMatchId: true, guestFromOrgId: true, subMatchInviteDm: true },
    })
  ).filter((g) => matchOf.get(g.guestMatchId as string)?.activity.orgId === g.orgId);
  if (guests.length === 0) return 0;

  const orgIds = [...new Set(guests.map((g) => g.orgId))];
  const withHome = guests.filter((g) => partnerHomeClubOf(g) !== null);
  const [existing, orgs, homeRows, partnerInvited] = await Promise.all([
    db.clubInvitation.findMany({
      where: { OR: guests.map((g) => ({ orgId: g.orgId, userId: g.userId })) },
      select: { id: true, orgId: true, userId: true, status: true, origin: true, matchId: true, declinedBy: true, closedAt: true },
    }),
    db.organisation.findMany({
      where: { id: { in: orgIds } },
      select: { id: true, name: true, whatsappGroupId: true, whatsappBotEnabled: true, approvalStatus: true, dormantAt: true, billingStatus: true, ...QUIET_HOURS_SELECT },
    }),
    withHome.length
      ? db.membership.findMany({
          where: { OR: withHome.map((g) => ({ userId: g.userId, orgId: partnerHomeClubOf(g) as string })), leftAt: null },
          select: { userId: true, orgId: true, subMatchInviteDm: true },
        })
      : Promise.resolve([] as Array<{ userId: string; orgId: string; subMatchInviteDm: boolean }>),
    // The partner pool invite (`partner-invite.ts`): once ever, one marker.
    db.sentNotification.findMany({ where: { key: { in: [...new Set(guests.map((g) => partnerInviteKey(g.userId)))] } }, select: { key: true } }),
  ]);
  // Withdrawn because the game was marked as not played (review of #437, 6):
  // not "asked before", as for the pool's question.
  const withdrawnFor = [...new Set(existing.filter((i) => i.status === "withdrawn" && i.matchId).map((i) => i.matchId as string))];
  const notPlayed = new Set(
    withdrawnFor.length
      ? (await db.sentNotification.findMany({ where: { key: { in: withdrawnFor.map(notPlayedKey) } }, select: { matchId: true } })).map((r) => r.matchId as string)
      : [],
  );
  // His "not now" answers (Kemal, 8 Dec 2026): a guest's own decline with
  // the marker may be asked again after a later game.
  const maybeLater = existing.filter((i) => i.status === "declined" && i.declinedBy === "player" && isGuestInviteOrigin(i.origin));
  const laterIds = new Set(
    maybeLater.length
      ? (await db.sentNotification.findMany({ where: { key: { in: maybeLater.map((i) => guestInviteLaterKey(i.id)) } }, select: { key: true } })).map((r) =>
          r.key.slice(GUEST_INVITE_LATER_PREFIX.length),
        )
      : [],
  );
  const pastOf = new Map<string, PastGuestInvitation[]>();
  for (const i of existing) {
    const k = `${i.orgId}:${i.userId}`;
    pastOf.set(k, [...(pastOf.get(k) ?? []), { ...i, later: laterIds.has(i.id) }]);
  }
  // Every invitation counts as asked before, but a "not now" only for games
  // up to when he said it, and never past three asks (`guestAskBlocked`).
  const askedBefore = (g: { orgId: string; userId: string; guestMatchId: string | null }) =>
    guestAskBlocked(pastOf.get(`${g.orgId}:${g.userId}`) ?? [], notPlayed, matchOf.get(g.guestMatchId as string)!.date);
  const asked = new Set<string>();
  const gotPartnerInvite = new Set(partnerInvited.map((r) => r.key));
  const homeOptedOut = new Set(homeRows.filter((r) => r.subMatchInviteDm === false).map((r) => `${r.userId}:${r.orgId}`));
  const orgOf = new Map(orgs.map((o) => [o.id, o]));

  let n = 0;
  for (const orgId of orgIds) {
    const org = orgOf.get(orgId);
    // Dormant, not approved, billing-paused: MatchTime does not act for it.
    if (!org || !isClubOperational(org)) continue;
    // The club's own quiet hours, inside the 10:00 to 21:00 window.
    if (!inMessageHours(now, quietHoursOf(org))) continue;
    const list = guests.filter((g) => g.orgId === orgId && !asked.has(`${orgId}:${g.userId}`) && !askedBefore(g) && !gotPartnerInvite.has(partnerInviteKey(g.userId)));
    if (list.length === 0) continue;
    const facts = await loadGuestFacts(orgId, { userIds: list.map((l) => l.userId), now });
    const people = new Map(facts.people.map((p) => [p.userId, p]));
    for (const g of list) {
      if (n >= MAX_PER_POLL) return n;
      const m = matchOf.get(g.guestMatchId as string)!;
      const game = facts.games.find((x) => x.userId === g.userId && x.match.matchId === m.id && x.orgId === orgId);
      const person = people.get(g.userId);
      const phone = (await db.user.findUnique({ where: { id: g.userId }, select: { phoneNumber: true } }))?.phoneNumber ?? null;
      const due = guestInviteAskDue({
        match: { kickoff: m.date, durationMins: m.activity.matchDurationMins, status: m.status },
        result: game ? invitationResult(game, now) : null,
        inGroup: person ? (person.inGroup ?? person.member) : false,
        pool: person?.pool ?? "none",
        hasPhone: !!phone,
        askedBefore: asked.has(`${orgId}:${g.userId}`) || askedBefore(g),
        blocked: person?.clubBlocked === true,
        optedOut: g.subMatchInviteDm === false || homeOptedOut.has(`${g.userId}:${partnerHomeClubOf(g)}`),
        hasGroup: !!orgOf.get(orgId)?.whatsappGroupId && orgOf.get(orgId)?.whatsappBotEnabled === true,
        now,
      });
      if (!due.due || !phone) continue;
      if (await askOne({ orgId, club: orgOf.get(orgId)!.name, userId: g.userId, matchId: m.id, kickoff: m.date, phone, now })) {
        asked.add(`${orgId}:${g.userId}`);
        n++;
      }
    }
  }
  return n;
}

async function askOne(a: { orgId: string; club: string; userId: string; matchId: string; kickoff: Date; phone: string; now: Date }): Promise<boolean> {
  const lang = await guestLanguageFor(a.userId, a.orgId);
  const link = await buildPoolInvitationsLink(a.userId);
  try {
    await db.$transaction(async (tx) => {
      const inv = await tx.clubInvitation.create({
        data: { orgId: a.orgId, userId: a.userId, matchId: a.matchId, origin: GUEST_INVITE_ORIGIN, createdAt: a.now },
        select: { id: true },
      });
      await queuePlatformDm({
        phone: a.phone,
        purpose: "club-invite-ask",
        refId: inv.id,
        text: guestGroupInviteCopy(lang).ask_dm({ club: a.club, day: dayLabel(lang, a.kickoff), link }),
        sendAfter: null,
        client: tx as unknown as PlatformDmClient,
      });
    });
    console.log(`[guest-group-invite] org ${a.orgId}: asked guest ${a.userId} after match ${a.matchId}`);
    return true;
  } catch (err) {
    // The partial unique index: another poller asked a moment ago.
    if ((err as { code?: string })?.code !== "P2002") console.error(`[guest-group-invite] asking ${a.userId} failed:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}
