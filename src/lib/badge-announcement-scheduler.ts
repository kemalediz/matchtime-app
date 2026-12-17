/**
 * The scheduler half of BADGE ANNOUNCEMENTS: loads a club's history and
 * ledger, and emits the `<matchId>:badges` group post when one is due.
 * The rules, and why, are in `badge-announcements.ts` (pure).
 *
 * Called from `computeDuePosts` only when the club has the feature on.
 * READ-ONLY: it writes nothing. The ledger rows ride on the instruction
 * (`badgeLedger`) and are written by /api/whatsapp/due-posts in the SAME
 * transaction that claims the post (`claimBadgePost` below), so a preview
 * poll, a lost claim race or a failed claim records nothing, and a
 * claimed post always records its badges.
 *
 * COST: nothing at all outside a due window (18:00 to 20:59 London on the
 * evenings `badgesPostDue` allows) for a match whose post has not gone
 * out. Inside one, four reads per poll: the club's completed matches
 * with their ratings, votes, team sheets and confirmed players, and who
 * each credits as Man of the Match (`loadMomDecisions`); its members; its
 * ledger; its lifecycle. A club with the player pool on
 * adds one more (its members' friends who have played, slice G4), and a
 * few only when one has.
 */
import { db } from "./db";
import { ORDINARY_MEMBER_WHERE } from "@/lib/guest-membership";
import { isClubOperational } from "./club-approval-state";
import { claimTextOf, type Claimable } from "./dispatch-claim";
import type { Lang } from "./i18n/lang";
import { loadClubReferralAwards } from "./pool/referrals";
import { loadMomDecisions } from "./mom-records";
import {
  announcedKey,
  badgeMatchFinalised,
  badgesPostDue,
  badgesPostKey,
  buildBadgeAnnouncementPost,
  entriesFor,
  pickBadgeAwards,
  replayBadges,
  toReplayMatches,
  type RawBadgeMatch,
  type ReferralPostEntry,
} from "./badge-announcements";

/** One `BadgeAnnouncement` row to write with the post. A club badge
 *  carries the match it was earned at; a referral badge (slice G4) belongs
 *  to the person, not a match, so its `matchId` is null. */
export interface BadgeLedgerRow {
  userId: string;
  badgeKey: string;
  matchId: string | null;
}

export interface BadgePostInstruction {
  kind: "group-message";
  key: string;
  matchId: string;
  text: string;
  /** Ledger rows to write when (and only when) this post is claimed. */
  badgeLedger: BadgeLedgerRow[];
}

/** The scheduler's view of a match: what deciding "due" needs. */
export interface SchedulerMatchLike {
  id: string;
  date: Date;
  status: string;
  postMatchEndFlow: boolean | null;
}

/** Load a club's completed matches in the shape the replay reads, each
 *  with whom it credits as Man of the Match by the shared decision
 *  (`loadMomDecisions`, review of #608). */
export async function loadRawBadgeMatches(orgId: string, now: Date = new Date()): Promise<(RawBadgeMatch & { date: Date })[]> {
  const decisions = await loadMomDecisions(orgId, now);
  const rows = await db.match.findMany({
    where: { activity: { orgId }, status: "COMPLETED", isHistorical: false },
    orderBy: { date: "asc" },
    select: {
      id: true,
      date: true,
      ratings: { select: { playerId: true, score: true } },
      momVotes: { select: { playerId: true } },
      teamAssignments: { select: { userId: true } },
      attendances: { where: { status: "CONFIRMED" }, select: { userId: true } },
    },
  });
  return rows.map((m) => ({
    id: m.id,
    date: m.date,
    confirmed: m.attendances.map((a) => a.userId),
    teamUserIds: m.teamAssignments.map((t) => t.userId),
    ratings: m.ratings,
    momVotes: m.momVotes,
    momCredit: (decisions.get(m.id)?.credit ?? []).map((w) => w.userId),
  }));
}

export async function computeBadgeAnnouncements(args: {
  orgId: string;
  lang: Lang;
  matches: SchedulerMatchLike[];
  sentKeys: ReadonlySet<string>;
  now: Date;
}): Promise<BadgePostInstruction[]> {
  const { orgId, lang, sentKeys, now } = args;

  const due = args.matches
    .filter(
      (m) =>
        m.status === "COMPLETED" &&
        m.postMatchEndFlow !== false &&
        !sentKeys.has(badgesPostKey(m.id)) &&
        badgesPostDue(now, m.date),
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  if (due.length === 0) return [];

  // A dormant (or unapproved) club hears nothing on MatchTime's own
  // initiative, even with the bot switched on.
  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { approvalStatus: true, dormantAt: true, billingStatus: true, featurePlayerPool: true },
  });
  if (!org || !isClubOperational(org)) return [];

  const [raw, members, ledger] = await Promise.all([
    loadRawBadgeMatches(orgId, now),
    db.membership.findMany({
      // Not a partner club's guest (cross-club ask, S4).
      where: { orgId, leftAt: null, ...ORDINARY_MEMBER_WHERE },
      select: { user: { select: { id: true, name: true } } },
    }),
    db.badgeAnnouncement.findMany({ where: { orgId }, select: { userId: true, badgeKey: true } }),
  ]);

  const nameById = new Map<string, string>();
  for (const m of members) {
    const name = m.user.name?.trim();
    if (name) nameById.set(m.user.id, name);
  }
  const eligible = new Set(nameById.keys());
  const announced = new Set(ledger.map((r) => announcedKey(r.userId, r.badgeKey)));
  const isFinal = (m: { id: string; date: Date }) => badgeMatchFinalised(m, sentKeys, now);
  // Each badge line can name the match it came from (2026-12-17).
  const matchDateById = new Map(raw.map((r) => [r.id, r.date]));

  // Referral badges (player pool, slice G4): only in a club with the pool
  // switched on (decision #2), and only in the referrer's home club. They
  // belong to no match, so they ride on the FIRST post that goes out.
  let referral = org.featurePlayerPool ? await loadClubReferralAwards(orgId, eligible) : { awards: [], silent: [] };

  const out: BadgePostInstruction[] = [];
  for (const m of due) {
    const upTo = raw.findIndex((r) => r.id === m.id);
    if (upTo < 0) continue;
    const replay = replayBadges(toReplayMatches(raw.slice(0, upTo + 1), isFinal));
    const { awards, baseline } = pickBadgeAwards({
      replay,
      matchId: m.id,
      announced,
      // No ledger rows at all, and nothing recorded earlier in this poll.
      bootstrap: announced.size === 0,
      eligibleUserIds: eligible,
    });
    const referralEntries: ReferralPostEntry[] = referral.awards.map((a) => ({ name: nameById.get(a.userId)!, key: a.badgeKey }));
    const text = buildBadgeAnnouncementPost(entriesFor(awards, nameById, { postMatchId: m.id, matchDateById }), lang, referralEntries);
    if (!text) continue;
    const badgeLedger: BadgeLedgerRow[] = [
      ...awards,
      ...baseline,
      ...[...referral.awards, ...referral.silent].map((a) => ({ userId: a.userId, badgeKey: a.badgeKey, matchId: null })),
    ];
    referral = { awards: [], silent: [] };
    // A second match due in the same poll must not repeat these.
    for (const r of badgeLedger) announced.add(announcedKey(r.userId, r.badgeKey));
    out.push({ kind: "group-message", key: badgesPostKey(m.id), matchId: m.id, text, badgeLedger });
  }
  return out;
}

/** The ledger rows an instruction carries, if it is a badges post. */
export function badgeLedgerOf(instr: unknown): BadgeLedgerRow[] | null {
  const rows = (instr as { badgeLedger?: unknown }).badgeLedger;
  return Array.isArray(rows) && rows.length > 0 ? (rows as BadgeLedgerRow[]) : null;
}

/**
 * Server-side bookkeeping never reaches the Pi: the badges ledger, the
 * roster-shown and week-list markers, and a Man of the Match post's stored
 * result (`momResult`, 2026-11-16) and a guest DM's team-sheet marker
 * (`teamsShown`, 2026-12-08), whatever the instruction's kind. (From 2026-10-14
 * to 2026-10-16 a club whose organisers announce got its badges post in
 * the admin group or by DM, carrying the ledger; since then every club's
 * badges post goes in the players' group, but any kind is still handled.)
 */
export function withoutServerBookkeeping<T extends object>(instr: T): T {
  if (!("badgeLedger" in instr || "rosterShown" in instr || "weekListShown" in instr || "momResult" in instr || "teamsShown" in instr)) return instr;
  const rest = { ...instr } as T & { badgeLedger?: unknown; rosterShown?: unknown; weekListShown?: unknown; momResult?: unknown; teamsShown?: unknown };
  delete rest.teamsShown;
  delete rest.badgeLedger;
  delete rest.rosterShown;
  delete rest.weekListShown;
  delete rest.momResult;
  return rest;
}

/**
 * Claim a badges post: the SentNotification row and the ledger rows in
 * one transaction. A lost race (P2002 on the notification key) rolls the
 * ledger back with it, so only the winner records anything. A badges DM
 * to an admin (organisers announce) records its recipient, as every DM
 * claim does.
 */
export async function claimBadgePost(
  orgId: string,
  instr: Claimable,
  rows: BadgeLedgerRow[],
): Promise<void> {
  await db.$transaction([
    db.sentNotification.create({
      data: {
        key: instr.key,
        kind: instr.kind,
        matchId: instr.matchId,
        ...(instr.targetUser ? { targetUser: instr.targetUser } : {}),
        // Its words, as every claim keeps them (quoted-reply context, S0).
        text: claimTextOf(instr),
      },
    }),
    db.badgeAnnouncement.createMany({
      data: rows.map((r) => ({ orgId, userId: r.userId, badgeKey: r.badgeKey, matchId: r.matchId })),
      skipDuplicates: true,
    }),
  ]);
}
