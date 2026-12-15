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
 * One claim per guest per change EVENT (`guestChangeKey`, its `changedAt`
 * fixed by the path that made the change), so a retried call of the same
 * change sends nothing twice, and 7 to 6, 6 to 7, 7 to 6 are three DMs.
 *
 * ONLY THE LATEST, AND ONLY WHILE TRUE (review of 2dd9f081, 3):
 *   - queuing a change withdraws his earlier change DMs for this game that
 *     have not gone yet, and the new one's "was" is what he was last told
 *     (the oldest withdrawn one's "before"); when that is what the game is
 *     again, nothing new goes;
 *   - at send time (`guestChangePlatformJobVerdicts` in the platform
 *     queue's claim, `guestChangeBotJobVerdicts` in the scheduler's BotJob
 *     block) a held DM is dropped when the game is cancelled, over or
 *     historical, he is no longer a live guest of it or no longer holds the
 *     place the DM names (an OUT meanwhile), or a newer change DM for him
 *     exists.
 * Never throws.
 */
import { db } from "./db";
import { loadClubQuietHours } from "./club-quiet-hours";
import { dmOutReachesGuestMatch } from "./guest-dm-out-route";
import {
  GUEST_CHANGE_KIND,
  guestChangeDue,
  guestChangeJobVerdict,
  guestChangeKey,
  guestChangeSendAfter,
  guestChangeVariant,
  guestMatchChangeText,
  guestVisibleChange,
  parseGuestChangeKey,
  type MatchShape,
  type ParsedGuestChangeKey,
} from "./guest-match-change-rules";
import { GUEST_MEMBER_WHERE, partnerHomeClubOf } from "./guest-membership";
import { normaliseLang } from "./i18n/lang";
import { DEFAULT_QUIET_HOURS } from "./message-hours";
import { cancelQueuedPlatformDms, queuePlatformDm } from "./platform-jobs";
import { poolLanguagesOf } from "./pool/languages";

export interface MatchBefore {
  kickoff: Date;
  /** The size before; absent: unchanged (a kickoff move). */
  maxPlayers?: number | null;
  /** Each player's status before the change, for a change that moves
   *  places (a format switch). Absent: no place moved (a kickoff move). */
  statuses?: ReadonlyMap<string, string>;
}

export interface GuestsTold {
  told: number;
  /** The guests this change's DM covers: told now, or already told of this
   *  same change. Anyone else (moved by the change, opted out, no number)
   *  is not covered, so a path that used to tell guests of a moved game
   *  another way still tells them (`switchMatchToActivity`). */
  covered: Set<string>;
}

export async function tellGuestsMatchChanged(p: {
  matchId: string;
  before: MatchBefore;
  /** The change's own moment, fixed once by the path that made it: one
   *  DM per guest per change event. Default `now`. */
  changedAt?: Date;
  now?: Date;
}): Promise<GuestsTold> {
  const now = p.now ?? new Date();
  const changeId = (p.changedAt ?? now).getTime();
  let told = 0;
  const covered = new Set<string>();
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
    if (!match || !guestChangeDue({ status: match.status, isHistorical: match.isHistorical, kickoff: match.date, now })) return { told, covered };
    const before: MatchShape = { kickoff: p.before.kickoff, maxPlayers: p.before.maxPlayers === undefined ? match.maxPlayers : p.before.maxPlayers };
    const after: MatchShape = { kickoff: match.date, maxPlayers: match.maxPlayers };
    if (!guestVisibleChange(before, after)) return { told, covered };

    const orgId = match.activity.orgId;
    const guests = await db.membership.findMany({
      where: { orgId, leftAt: null, guestMatchId: match.id },
      select: { userId: true, guestFromOrgId: true, subMatchInviteDm: true },
    });
    if (guests.length === 0) return { told, covered };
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
    if (!hold.send) return { told, covered };
    const statusOf = new Map(rows.map((r) => [r.userId, r.status as string]));
    // His earlier change DMs for this game, oldest first (the withdrawal below).
    const prior = (
      await db.sentNotification.findMany({ where: { matchId: match.id, kind: GUEST_CHANGE_KIND, targetUser: { in: ids } }, select: { key: true, targetUser: true } })
    )
      .map((r) => parseGuestChangeKey(r.key))
      .filter((k): k is ParsedGuestChangeKey => k !== null && k.matchId === match.id && k.changeId <= changeId)
      .sort((a, b) => a.changeId - b.changeId);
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
      // "was" is what he was last told: his newest change DM that has gone,
      // else the game before this change. Held ones not gone are withdrawn.
      const mine = prior.filter((k) => k.userId === g.userId && k.changeId < changeId);
      // This same change already claimed for him (a retried call): told.
      if (prior.some((k) => k.userId === g.userId && k.changeId === changeId)) {
        covered.add(g.userId);
        continue;
      }
      let toldBefore: MatchShape = before;
      for (let i = mine.length - 1; i >= 0; i--) {
        if (!(await withdrawUnsent(mine[i], home !== null))) break;
        toldBefore = mine[i].before;
      }
      if (!guestVisibleChange(toldBefore, after)) continue;
      const out = await dmOutReachesGuestMatch(g.userId, match.id, now).catch(() => false);
      const text = guestMatchChangeText(lang, { club, before: toldBefore, after, venue: match.activity.venue, variant, out });
      const key = guestChangeKey(match.id, g.userId, changeId, variant, toldBefore, after);
      const claim = { key, kind: GUEST_CHANGE_KIND, matchId: match.id, targetUser: g.userId };
      const digits = phone.replace(/^\+/, "");
      try {
        if (home !== null) {
          // His home club's number, as his "you're in": claim and DM together.
          await db.$transaction(async (tx) => {
            await tx.sentNotification.create({ data: claim });
            // `aboutKey`: the send-time check finds the change by it.
            await tx.botJob.create({ data: { orgId: home, kind: "dm", phone: digits, text, matchId: match.id, aboutKey: key, ...(hold.sendAfter ? { sendAfter: hold.sendAfter } : {}) } });
          });
          told++;
          covered.add(g.userId);
          continue;
        }
        try {
          await db.sentNotification.create({ data: claim });
        } catch {
          covered.add(g.userId);
          continue; // already claimed: told, or being told
        }
        try {
          await queuePlatformDm({ phone, purpose: "guest-match-change", refId: key, text, sendAfter: hold.sendAfter });
          told++;
          covered.add(g.userId);
        } catch (err) {
          // Not queued: the claim is taken back so a later try tells him.
          await db.sentNotification.deleteMany({ where: { key } });
          throw err;
        }
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === "P2002") covered.add(g.userId);
        else console.error(`[guest-match-change] ${match.id}: guest ${g.userId} not told:`, err instanceof Error ? err.message : "failed");
      }
    }
    console.log(`[guest-match-change] ${match.id}: ${told} guest(s) told the game changed`);
  } catch (err) {
    console.error(`[guest-match-change] ${p.matchId}: telling the guests failed:`, err instanceof Error ? err.message : "failed");
  }
  return { told, covered };
}

/**
 * Withdraw one earlier change DM that has not gone. True when it was
 * withdrawn (so he never saw it); false when it went, or may have (the Pi
 * claimed it). A partner guest's is an unclaimed BotJob, deleted; anyone
 * else's a queued PlatformJob, cancelled.
 */
async function withdrawUnsent(k: ParsedGuestChangeKey, partner: boolean): Promise<boolean> {
  const key = guestChangeKey(k.matchId, k.userId, k.changeId, k.variant, k.before, k.after);
  if (partner) {
    const job = await db.botJob.findFirst({ where: { aboutKey: key, sentAt: null }, select: { id: true } });
    if (!job) return false;
    if (await db.sentNotification.findUnique({ where: { key: `botjob-${job.id}` }, select: { key: true } })) return false;
    return (await db.botJob.deleteMany({ where: { id: job.id, sentAt: null } })).count === 1;
  }
  const r = await cancelQueuedPlatformDms({ purposes: ["guest-match-change"], refIds: [key], reason: "a newer change for this guest" });
  return r.cancelled === 1;
}

type Verdict = "send" | "drop" | "hold";

/** The send-time verdict of each change key (the rules: `guestChangeJobVerdict`). */
async function verdictsForKeys(keys: ParsedGuestChangeKey[], now: Date): Promise<Map<ParsedGuestChangeKey, "send" | "drop">> {
  const out = new Map<ParsedGuestChangeKey, "send" | "drop">();
  if (keys.length === 0) return out;
  const matchIds = [...new Set(keys.map((k) => k.matchId))];
  const userIds = [...new Set(keys.map((k) => k.userId))];
  const [matches, guests, rows, claims] = await Promise.all([
    db.match.findMany({ where: { id: { in: matchIds } }, select: { id: true, status: true, isHistorical: true, date: true } }),
    db.membership.findMany({ where: { userId: { in: userIds }, leftAt: null, ...GUEST_MEMBER_WHERE }, select: { userId: true, guestMatchId: true } }),
    db.attendance.findMany({ where: { matchId: { in: matchIds }, userId: { in: userIds } }, select: { matchId: true, userId: true, status: true } }),
    db.sentNotification.findMany({ where: { matchId: { in: matchIds }, kind: GUEST_CHANGE_KIND, targetUser: { in: userIds } }, select: { key: true, targetUser: true } }),
  ]);
  const matchOf = new Map(matches.map((m) => [m.id, m]));
  const live = new Set(guests.map((g) => `${g.guestMatchId}:${g.userId}`));
  const statusOf = new Map(rows.map((r) => [`${r.matchId}:${r.userId}`, r.status as string]));
  const newest = new Map<string, number>();
  for (const c of claims) {
    const k = parseGuestChangeKey(c.key);
    if (!k) continue;
    const at = `${k.matchId}:${k.userId}`;
    newest.set(at, Math.max(newest.get(at) ?? 0, k.changeId));
  }
  for (const k of keys) {
    const at = `${k.matchId}:${k.userId}`;
    out.set(
      k,
      guestChangeJobVerdict({
        match: matchOf.get(k.matchId) ?? null,
        now,
        liveGuest: live.has(at),
        attendanceStatus: statusOf.get(at),
        variant: k.variant,
        latest: k.changeId >= (newest.get(at) ?? 0),
      }),
    );
  }
  return out;
}

/**
 * The platform queue's send-time check: each `guest-match-change` job's
 * verdict, by its refId (the change key). The caller fails the dropped ones
 * (`claimDuePlatformJobs`). A failed read holds them all this poll.
 */
export async function guestChangePlatformJobVerdicts(jobs: ReadonlyArray<{ id: string; refId?: string | null }>, opts: { now: Date }): Promise<Map<string, Verdict>> {
  const out = new Map<string, Verdict>();
  const parsed = jobs.flatMap((j) => {
    const k = parseGuestChangeKey(j.refId);
    return k ? [{ id: j.id, k }] : [];
  });
  try {
    const v = await verdictsForKeys(parsed.map((x) => x.k), opts.now);
    for (const x of parsed) out.set(x.id, v.get(x.k) ?? "hold");
  } catch (err) {
    console.error("[guest-match-change] send-time check failed, holding:", err instanceof Error ? err.message : "failed");
    for (const x of parsed) out.set(x.id, "hold");
  }
  return out;
}

/**
 * The scheduler's BotJob send-time check (a partner guest's change DM, by
 * its `aboutKey`), as the welcome DM's (`welcomeJobVerdicts`): a dropped
 * job is deleted unsent; one the Pi already claimed, a preview poll, or a
 * failed check holds. Any other job gets no verdict.
 */
export async function guestChangeBotJobVerdicts(
  jobs: ReadonlyArray<{ id: string; aboutKey: string | null }>,
  opts: { now: Date; preview?: boolean },
): Promise<Map<string, Verdict>> {
  const out = new Map<string, Verdict>();
  const parsed = jobs.flatMap((j) => {
    const k = parseGuestChangeKey(j.aboutKey);
    return k ? [{ id: j.id, k }] : [];
  });
  if (parsed.length === 0) return out;
  try {
    const [v, claims] = await Promise.all([
      verdictsForKeys(parsed.map((x) => x.k), opts.now),
      db.sentNotification.findMany({ where: { key: { in: parsed.map((x) => `botjob-${x.id}`) } }, select: { key: true } }),
    ]);
    const claimed = new Set(claims.map((c) => c.key));
    const drops: string[] = [];
    for (const x of parsed) {
      if (claimed.has(`botjob-${x.id}`)) out.set(x.id, "hold");
      else if (v.get(x.k) === "send") out.set(x.id, "send");
      else if (opts.preview) out.set(x.id, "hold");
      else drops.push(x.id);
    }
    if (drops.length > 0) {
      await db.botJob.deleteMany({ where: { id: { in: drops }, sentAt: null } });
      for (const id of drops) out.set(id, "drop");
      console.log(`[guest-match-change] ${drops.length} held change DM(s) dropped at send time: no longer true`);
    }
  } catch (err) {
    console.error("[guest-match-change] send-time check failed, holding:", err instanceof Error ? err.message : "failed");
    for (const x of parsed) out.set(x.id, "hold");
  }
  return out;
}

/** Games a kickoff change moved (`GamesMoved.moved`): each one's guests,
 *  in turn. Never throws. */
export async function tellGuestsGamesMoved(moved: ReadonlyArray<{ matchId: string; from: Date }>, now?: Date): Promise<number> {
  let told = 0;
  for (const m of moved) told += (await tellGuestsMatchChanged({ matchId: m.matchId, before: { kickoff: m.from }, changedAt: now, now })).told;
  return told;
}
