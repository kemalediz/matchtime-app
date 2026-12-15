/**
 * A PARTNER CLUB'S PLAYER VOLUNTEERS FOR ITS ASK (cross-club ask, slice
 * S3, 2026-10-16). Plan: MDs/cross-club-player-ask-plan-2026-10-16.md,
 * sections 3.6 and 3.7.
 *
 * THE ONLY PLACE A PERSON IS WRITTEN ONTO ANOTHER CLUB'S MATCH (a guard
 * test keeps it so). The engine said which ask a reply is about, by the
 * post it quotes (`partner_volunteer`); this reads the facts on the
 * database and decides with `decideVolunteer`:
 *
 *   register   a guest membership in the asking club (or an ordinary IN
 *              for someone already its member), `registerAttendance` on
 *              the ASKING club's match with cause "partner-ask", the
 *              volunteer recorded on the ask, the asking club told
 *              (`tellAskingClub`), and a DM to him;
 *   withdraw   his row on the asking club's match dropped, same cause;
 *   refuse     one plain reply (closed, unknown, an overlapping game of
 *              his own, not on the list) and nothing written.
 *
 * Whether he plays is the asking club's own rule: an organiser-pick club
 * puts every IN on the bench for its organisers to pick, a first-come
 * club confirms while there is room (`registerAttendance` decides, as for
 * any player) AND while the ask's round is below the number its organiser
 * chose (partner discovery P4, 2026-10-22: checked and written under one
 * lock per match). Replies are in HIS club's language (D9); the notice to the
 * asking club in its own. Logs carry ids only.
 *
 * EVERY ANSWER TO HIM IS A DM (Kemal, 2026-10-21): volunteering adds no
 * noise to the partner club's group, whichever way he volunteered (the
 * post's tap-to-DM link, or a swipe-reply in the group). The DM goes out
 * as a reply-priority BotJob of HIS club, to the number he messaged from
 * or the one on file. With no number at all nothing is sent anywhere and
 * the caller is told (`dmQueued: false`).
 *
 * THE POOL (local player pool L5a, 2026-10-24): the same writer gains a
 * pool entry point, `placePoolGuest` (and `withdrawPoolGuest`), so a pool
 * player who taps yes is written exactly as a partner volunteer is: a
 * guest membership in the club (`guestVia = 'pool'`, no home club), a
 * `registerAttendance` on the match with cause "pool-ask", the club's own
 * rule deciding (first-come confirms while the ROUND is below its number,
 * under the SAME per-match lock, `underRoundLock`; organiser-pick benches),
 * plus his `GuestPlace` row. What he and the organisers are told is the
 * pool's (`pool/accept.ts`).
 */
import { db } from "./db";
import { REPLY_PRIORITY } from "./dm-reply-priority";
import { registerAttendance, cancelAttendance } from "./attendance";
import { tellClubAboutGuest } from "./guest-notice";
import { partnerGuestGroupNotice, type PartnerGuestNoticeKind } from "./partner-guest-notice-copy";
import { guestNoticeTexts, joinerVerdict } from "./unassigned-joiner";
import { fillVacatedSlots, type SlotFillTx } from "./team-slot-fill";
import { shortDisplayName } from "./pool/offer-copy";
import { dayCommaTimeLabel, timeLabel } from "./i18n/dates";
import { t } from "./i18n/t";
import { normaliseLang } from "./i18n/lang";
import { guestBookingConfirmText } from "./booking-confirm";
import { guestPlaceOf } from "./guest-place";
import { askWindows, gamesOverlap } from "./partner-ask-rules";
import { loadPartnerAskSettings } from "./club-partnership";
import { PARTNER_ASK_CUTOFF_DEFAULT_HOURS } from "./club-partnership-rules";
import { pullOutResult } from "./pool/round-rules";
import { decideVolunteer, isPastGuestDue } from "./partner-volunteer-rules";
import { loadRoundFill, type RoundFill } from "./partner-ask-round";
import { GUEST_MEMBER_WHERE, isGuestMembership } from "./guest-membership";
import type { AttendanceEventContext } from "./attendance-events";
import { normaliseBenchPickMode } from "./squad-capacity";
import { holdsAPlace } from "./match-cancel-guests-rules";
import { loadGuestStandings } from "./partner-guest-standing";
import { standingPhrase } from "./partner-guest-standing-rules";
import { guestFeeLabel } from "./monthly-week-asks";
import { paysThroughMatchTime } from "./monthly-week-asks-rules";
import { dmOutReachesGuestMatch } from "./guest-dm-out-route";
import { withdrawAfterGameInvitations } from "./pool/after-game-withdraw";

const LIVE = ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] as const;

export interface VolunteerWrite {
  askId: string;
  userId: string | null;
  name: string;
  polarity: "in" | "out";
  sourceMessageId: string;
  /** The number he messaged MatchTime from, without "+", when he came by
   *  DM. Otherwise the number on file is used. */
  replyPhone?: string | null;
  /** His own club's match an IN of his was just defaulted to (D5b, revised
   *  2026-10-22): it is being swapped for this game, so it never counts as
   *  an overlap. The caller undoes it once he is registered here. */
  exceptOwnMatchId?: string;
}

export interface VolunteerResult {
  ok: boolean;
  /** What happened, for the message's log line. */
  outcome: "registered-bench" | "registered-in" | "withdrawn" | "closed" | "unknown-sender" | "overlap" | "not-on-list" | "game-over" | "failed";
  /** What he was told by DM (in his club's language), or null. */
  dmText: string | null;
  /** The DM was queued. False when there was nothing to say or no number. */
  dmQueued: boolean;
}

/** The answer to a volunteer, by DM only (2026-10-21). Never throws. */
async function dmVolunteer(args: { partnerOrgId: string; userId: string | null; replyPhone?: string | null; text: string | null }): Promise<boolean> {
  if (!args.text) return false;
  try {
    const phone =
      args.replyPhone ??
      (args.userId ? (await db.user.findUnique({ where: { id: args.userId }, select: { phoneNumber: true } }))?.phoneNumber?.replace(/^\+/, "") : null) ??
      null;
    if (!phone) {
      console.log(`[partner-guest] ${args.userId ?? "unknown sender"}: no number to answer by DM`);
      return false;
    }
    await db.botJob.create({ data: { orgId: args.partnerOrgId, kind: "dm", phone, text: args.text, ...REPLY_PRIORITY } });
    return true;
  } catch (err) {
    console.error(`[partner-guest] ${args.userId ?? "unknown sender"}: the DM was not queued:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}

/**
 * THE ASKING CLUB HEARS ABOUT ITS GUEST where the whole club can see it
 * (Kemal, 2026-10-29, the pool's rule of #458 applied to partner guests):
 * the shared guest notice (`guest-notice.ts`, `clubNoticeRoute`) sends the
 * organisers' words to HQ (or the admins' DMs), or ONE post worded for
 * everyone to a club whose only group is its players' group. Claimed once
 * on `key`. The group words name his club and leave out his standing there.
 * Never throws: a notice that fails never fails his reply.
 */
async function tellAskingClub(a: {
  askerOrgId: string;
  askerLang: string | null;
  organiserPicks: boolean;
  matchId: string;
  key: string;
  now: Date;
  hqText: string;
  name: string;
  partner: string;
  day: string;
  kind: PartnerGuestNoticeKind;
  /** The guest, for the "not on a team yet" line (8 Dec 2026). */
  userId?: string;
}): Promise<void> {
  try {
    // In after the teams were made, with no slot: both notices say so once.
    // (The players' group only when MatchTime announces the list there.)
    const verdict =
      a.kind === "in" && a.userId ? await joinerVerdict(db, a.matchId, a.userId, a.now) : { onNoTeam: false, organisersAnnounce: false };
    const texts = guestNoticeTexts(
      {
        hq: a.hqText,
        group: partnerGuestGroupNotice(a.askerLang, { name: shortDisplayName(a.name), partner: a.partner, day: a.day, kind: a.kind, organiserPicks: a.organiserPicks }),
      },
      a.askerLang,
      shortDisplayName(a.name),
      verdict,
    );
    await tellClubAboutGuest({
      orgId: a.askerOrgId,
      matchId: a.matchId,
      key: a.key,
      kind: "xask-volunteer",
      now: a.now,
      hqText: texts.hq,
      groupText: texts.group,
    });
  } catch (err) {
    console.error(`[partner-guest] club ${a.askerOrgId}: guest notice ${a.key} not sent:`, err instanceof Error ? err.message : "failed");
  }
}

/**
 * A GUEST WHO IS IN TAKES A VACATED TEAM SLOT (review of 8238395b). Teams
 * made, a player dropped, and a pool, friend-link, organiser or partner
 * guest is confirmed: he takes the dropped player's slot now, the same rule
 * as every other arrival (`team-slot-fill.ts` `fillVacatedSlots`, under the
 * per-match slot lock that serialises every seat change). Called right
 * after his place is written and before the join notice reads the sheet.
 * Not inside the round transaction: the slot lock is the one that guards
 * seats, and a second transaction nested in the first would only hold
 * the round lock longer.
 * Without it he was told "isn't on a team yet" and a later batch said he
 * "takes X's place". Never fails the write.
 */
async function seatInVacatedSlot<R extends { status: string }>(matchId: string, r: R): Promise<R> {
  if (r.status !== "CONFIRMED") return r;
  try {
    const moves = await db.$transaction((tx) => fillVacatedSlots(tx as unknown as SlotFillTx, matchId));
    if (moves.length > 0) console.log(`[partner-guest] match ${matchId}: seated ${moves.map((m) => `${m.toUserId}<-${m.fromUserId}`).join(",")}`);
  } catch (err) {
    console.error(`[partner-guest] match ${matchId}: seating a guest on the teams failed:`, err instanceof Error ? err.message : "failed");
  }
  return r;
}

/** The guest marks every reader of a membership row needs. */
const GUEST_MARKS = { guestFromOrgId: true, guestMatchId: true, guestVia: true } as const;

/**
 * THE ROUND'S NUMBER, UNDER ONE LOCK PER MATCH (partner discovery P4,
 * 2026-10-22; shared with the pool, L5a). For a first-come club: the fill
 * check and the place are written under ONE advisory lock per match, so
 * two people at once (two partner volunteers, two pool players, or one of
 * each) can never both take the last wanted place. `registerAttendance`
 * commits its own write before the lock is let go, so the next check sees
 * it. Null: the round already has its number (or is gone), nothing written.
 */
async function underRoundLock<R extends { status: string }>(
  matchId: string,
  /** The round's number, read under the lock. Null (a friend link,
   *  2026-10-31): no round, only the per-match lock, so a friend and a pool
   *  or partner guest taking the last place are judged one at a time. */
  fill: (() => Promise<RoundFill | null>) | null,
  write: () => Promise<R>,
): Promise<{ r: R; full: boolean } | null> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`xask-fill:${matchId}`}))`;
      if (!fill) return { r: await write(), full: false };
      // AN OPEN SQUAD holds the round's number too (review of #639,
      // 2026-11-29): before, every yes took a place, so "2 places" could
      // confirm 6 paying guests. The yes after the number hears it has gone.
      const f = await fill();
      if (!f || f.placed >= f.wanted) return null;
      const r = await write();
      return { r, full: r.status === "CONFIRMED" && f.placed + 1 >= f.wanted };
    },
    { maxWait: 20_000, timeout: 30_000 },
  );
}

export async function handlePartnerVolunteer(w: VolunteerWrite, now: Date = new Date()): Promise<VolunteerResult> {
  const r = await decideAndWriteVolunteer(w, now);
  const dmQueued = r.partnerOrgId ? await dmVolunteer({ partnerOrgId: r.partnerOrgId, userId: w.userId, replyPhone: w.replyPhone, text: r.dmText }) : false;
  return { ok: r.ok, outcome: r.outcome, dmText: r.dmText, dmQueued };
}

/** His own club's live game overlapping the asking club's, with him in it. */
async function inOverlappingOwnGame(
  userId: string,
  partnerOrgId: string,
  kickoff: Date,
  durationMins: number,
  exceptMatchId?: string,
): Promise<{ yes: boolean; time: string | null }> {
  const rows = await db.attendance.findMany({
    where: {
      userId,
      ...(exceptMatchId ? { matchId: { not: exceptMatchId } } : {}),
      status: { in: ["CONFIRMED", "BENCH"] },
      match: {
        activity: { orgId: partnerOrgId },
        status: { in: [...LIVE] },
        isHistorical: false,
        date: { gte: new Date(kickoff.getTime() - 24 * 3600_000), lte: new Date(kickoff.getTime() + 24 * 3600_000) },
      },
    },
    select: { match: { select: { date: true, activity: { select: { matchDurationMins: true } } } } },
  });
  for (const r of rows) {
    if (gamesOverlap({ kickoff, durationMins }, { kickoff: r.match.date, durationMins: r.match.activity.matchDurationMins })) {
      return { yes: true, time: timeLabel(r.match.date) };
    }
  }
  return { yes: false, time: null };
}

type Decided = { ok: boolean; outcome: VolunteerResult["outcome"]; dmText: string | null; partnerOrgId: string | null };

async function decideAndWriteVolunteer(w: VolunteerWrite, now: Date): Promise<Decided> {
  const ask = await db.partnerAsk.findUnique({
    where: { id: w.askId },
    select: {
      id: true,
      status: true,
      closesAt: true,
      askerOrgId: true,
      partnerOrgId: true,
      matchId: true,
      roundId: true,
      places: true,
      volunteerUserIds: true,
      pickedUserIds: true,
      match: {
        select: {
          id: true,
          date: true,
          status: true,
          feePerPlayer: true,
          activity: { select: { matchDurationMins: true, venue: true, feePerPlayer: true, feeSplitTotal: true } },
        },
      },
    },
  });
  if (!ask) return { ok: false, outcome: "failed", dmText: null, partnerOrgId: null };
  const [asker, partner] = await Promise.all([
    db.organisation.findUnique({
      where: { id: ask.askerOrgId },
      select: { id: true, name: true, language: true, benchPickMode: true, paymentCollectionEnabled: true, paymentHolderId: true },
    }),
    db.organisation.findUnique({ where: { id: ask.partnerOrgId }, select: { id: true, name: true, language: true } }),
  ]);
  if (!asker || !partner) return { ok: false, outcome: "failed", dmText: null, partnerOrgId: null };
  const ps = t(partner.language);
  const name = w.name.trim().split(/\s+/)[0] || w.name;

  const [partnerMember, askerMember, row] = w.userId
    ? await Promise.all([
        db.membership.findUnique({ where: { userId_orgId: { userId: w.userId, orgId: partner.id } }, select: { leftAt: true, ...GUEST_MARKS } }),
        db.membership.findUnique({ where: { userId_orgId: { userId: w.userId, orgId: asker.id } }, select: { id: true, leftAt: true, ...GUEST_MARKS } }),
        db.attendance.findUnique({ where: { matchId_userId: { matchId: ask.matchId, userId: w.userId } }, select: { status: true } }),
      ])
    : [null, null, null];
  const overlap = w.userId
    ? await inOverlappingOwnGame(w.userId, partner.id, ask.match.date, ask.match.activity.matchDurationMins, w.exceptOwnMatchId)
    : { yes: false, time: null };

  const decision = decideVolunteer({
    polarity: w.polarity,
    askOpen: ask.status === "posted" && now.getTime() < ask.closesAt.getTime(),
    // A partner member who is himself a guest there is not that club's.
    senderIsPartnerMember: !!partnerMember && !partnerMember.leftAt && !isGuestMembership(partnerMember),
    inOverlappingOwnGame: overlap.yes,
    ordinaryAskerMember: !!askerMember && !askerMember.leftAt && !isGuestMembership(askerMember),
    onAskerMatch: !!row && (row.status === "CONFIRMED" || row.status === "BENCH"),
    // Review H2: an OUT never touches a game that is over or played, nor a
    // past guest's row.
    askerMatchLive: LIVE.includes(ask.match.status as (typeof LIVE)[number]),
    pastGuest: isGuestMembership(askerMember) && !!askerMember?.leftAt,
  });

  if (decision.kind === "refuse") {
    const replyText =
      decision.why === "closed"
        ? ps.xask_vol_closed({ asker: asker.name })
        : decision.why === "unknown-sender"
          ? ps.xask_vol_unknown({ club: partner.name })
          : decision.why === "overlap"
            ? ps.xask_vol_overlap({ club: partner.name, time: overlap.time ?? "", asker: asker.name })
            : decision.why === "game-over"
              ? ps.xask_vol_game_over({ asker: asker.name })
              : ps.xask_vol_not_on({ asker: asker.name });
    console.log(`[partner-guest] ask ${ask.id}: ${w.userId ?? "unknown sender"} refused (${decision.why})`);
    return { ok: true, outcome: decision.why, dmText: replyText, partnerOrgId: partner.id };
  }

  const userId = w.userId!;
  const event = {
    cause: "partner-ask" as const,
    actorKind: "player" as const,
    actorUserId: userId,
    sourceRef: `xask:${ask.id}`,
    note: `${partner.name} player replied to ${asker.name}'s ask`,
  };
  const askerLang = asker.language;
  const day = dayCommaTimeLabel(askerLang, ask.match.date);
  const organiserPicks = normaliseBenchPickMode(asker.benchPickMode) === "organiser";
  /** The asking club hears once per reply (review M7): keyed on the ask,
   *  the person, the direction and the message. */
  const tellAskerOnce = (dir: "in" | "out", kind: PartnerGuestNoticeKind, hqText: string) =>
    tellAskingClub({
      askerOrgId: asker.id,
      askerLang,
      organiserPicks,
      matchId: ask.matchId,
      key: `xask:${ask.id}:vol:${userId}:${dir}:${w.sourceMessageId}`,
      now,
      hqText,
      name: w.name,
      partner: partner.name,
      day,
      kind,
      userId,
    });

  try {
    if (decision.kind === "withdraw") {
      await cancelAttendance(userId, ask.matchId, event);
      await markGuestPlaceDropped(ask.matchId, userId, await partnerDropResult(asker.id, ask.match.date, now), now);
      // Review M7: removed in SQL, never rewritten from a stale read.
      await db.$executeRaw`UPDATE "PartnerAsk" SET "volunteerUserIds" = array_remove("volunteerUserIds", ${userId}) WHERE id = ${ask.id}`;
      await tellAskerOnce("out", "out", t(askerLang).xask_vol_out_notice_asker({ name: w.name, partner: partner.name, day }));
      console.log(`[partner-guest] ask ${ask.id}: ${userId} withdrew`);
      return { ok: true, outcome: "withdrawn", dmText: ps.xask_vol_out({ asker: asker.name }), partnerOrgId: partner.id };
    }

    // Review M7: claim the volunteer on the ask FIRST, and only while it is
    // open (a compare-and-set). Lost: the ask closed, or he is on it already.
    const claimed = await db.partnerAsk.updateMany({
      where: { id: ask.id, status: "posted", closesAt: { gt: now }, NOT: { volunteerUserIds: { has: userId } } },
      data: { volunteerUserIds: { push: userId } },
    });
    if (claimed.count === 0) {
      const again = await db.partnerAsk.findUnique({ where: { id: ask.id }, select: { status: true, volunteerUserIds: true } });
      if (!again || again.status !== "posted" || !again.volunteerUserIds.includes(userId)) {
        return { ok: true, outcome: "closed", dmText: ps.xask_vol_closed({ asker: asker.name }), partnerOrgId: partner.id };
      }
    }

    const writePlace = async () => {
      if (decision.asGuest) {
        // A guest for this one match (plan 3.7). One membership per club and
        // person: a past guest of this club plays for it again on the same
        // row, so his rating here carries on.
        await db.membership.upsert({
          where: { userId_orgId: { userId, orgId: asker.id } },
          create: { userId, orgId: asker.id, role: "PLAYER", guestVia: "partner", guestFromOrgId: partner.id, guestMatchId: ask.matchId },
          // Review L4: a live guest mark for this match (from another partner
          // club's ask, or the pool) is kept, never overwritten.
          update:
            askerMember && !askerMember.leftAt && isGuestMembership(askerMember) && askerMember.guestMatchId === ask.matchId
              ? {}
              : // A guest is a PLAYER of the club he guests for, whatever this
                // row's old role was (review of #400, M1: a former admin who
                // left kept OWNER/ADMIN and passed every organiser check).
                { role: "PLAYER", leftAt: null, guestVia: "partner", guestFromOrgId: partner.id, guestMatchId: ask.matchId },
        });
      }
      return registerAttendance(userId, ask.matchId, { event, actorIsAdmin: false });
    };

    // THE ROUND'S NUMBER (partner discovery P4, 2026-10-22). Only the
    // ASKING club's mode counts (plan 4). An organiser-pick club puts every
    // volunteer on its bench, unchanged. A first-come club gives a place
    // only while the round is below the number the organiser chose: the
    // fill check and the place are written under ONE lock per match, so
    // two volunteers at once can never both take the last wanted place.
    // The lock is held by this transaction while the place is written;
    // `registerAttendance` commits its own write before the lock is let go,
    // so the next volunteer's check sees it.
    let result: Awaited<ReturnType<typeof registerAttendance>>;
    let roundNowFull = false;
    if (organiserPicks) {
      result = await writePlace();
    } else {
      const locked = await underRoundLock(
        ask.matchId,
        async () => {
          const fresh = await db.partnerAsk.findUnique({
            where: { id: ask.id },
            select: { id: true, roundId: true, matchId: true, places: true, volunteerUserIds: true, pickedUserIds: true },
          });
          return fresh ? loadRoundFill(fresh) : null;
        },
        writePlace,
      );
      if (!locked) {
        // The round has its number: he is taken off the ask again, nothing
        // else was written for him, and he hears the place has gone.
        await db.$executeRaw`UPDATE "PartnerAsk" SET "volunteerUserIds" = array_remove("volunteerUserIds", ${userId}) WHERE id = ${ask.id}`;
        console.log(`[partner-guest] ask ${ask.id}: ${userId} too late, the round has its number`);
        return { ok: true, outcome: "closed", dmText: ps.xask_vol_closed({ asker: asker.name }), partnerOrgId: partner.id };
      }
      result = locked.r;
      roundNowFull = locked.full;
    }
    await seatInVacatedSlot(ask.matchId, result);
    // Review M7: the ask may have closed (and stood its volunteers down)
    // while he was written. Re-checked after the write: a bench row it no
    // longer covers is undone, and he is told the place has gone.
    const after = await db.partnerAsk.findUnique({ where: { id: ask.id }, select: { status: true } });
    if (after?.status !== "posted" && result.status !== "CONFIRMED") {
      await cancelAttendance(userId, ask.matchId, { ...event, actorKind: "system", note: "the ask closed while he was written" });
      return { ok: true, outcome: "closed", dmText: ps.xask_vol_closed({ asker: asker.name }), partnerOrgId: partner.id };
    }
    const bench = result.status === "BENCH";
    // His guest place (slice L7): the record his no-show is marked on.
    if (decision.asGuest && (result.status === "CONFIRMED" || result.status === "BENCH")) {
      await recordPartnerGuestPlace({ orgId: asker.id, matchId: ask.matchId, userId, fromOrgId: partner.id, partnerAskId: ask.id });
    }
    // His standing at HIS club (2026-10-22, option C): his band there, and
    // his number there only when his club shares it. Unreadable: his
    // club's name alone, as before.
    const standing = (await loadGuestStandings([{ userId, homeOrgId: partner.id }])).get(userId);
    const from = standing ? standingPhrase(askerLang, standing) : partner.name;
    await tellAskerOnce("in", bench ? "bench" : "in", t(askerLang).xask_vol_notice_asker({ name: w.name, from, day, bench }));
    // His place filled the round: every ask in it closes now, each partner
    // group hears its one "filled" line (the sweep would, at its next poll).
    if (roundNowFull) {
      const { closeRoundIfDue } = await import("./partner-ask");
      await closeRoundIfDue(ask.id, now);
    }
    console.log(`[partner-guest] ask ${ask.id}: ${userId} on match ${ask.matchId} as ${result.status}${decision.asGuest ? " (guest)" : ""}`);
    // He is not in the asking club's group, so his "you're in" says where
    // to go and what he pays (plan 3.7, 7 Dec 2026). The fee as the ask
    // post told it; unreadable, no price (never a guess). A pay link is
    // promised only when the asking club collects through MatchTime, and
    // the OUT line only when his DM OUT reaches this match: never for a
    // member of both clubs, whose DM OUT lands on his soonest game (review
    // of af4b312f).
    const fee = bench ? null : await guestFeeLabel(ask.match).catch(() => null);
    const out = !bench && decision.asGuest && (await dmOutReachesGuestMatch(userId, ask.matchId, now).catch(() => false));
    return {
      ok: true,
      outcome: bench ? "registered-bench" : "registered-in",
      dmText: bench
        ? ps.xask_vol_bench({ name, asker: asker.name })
        : guestBookingConfirmText(normaliseLang(partner.language), {
            club: asker.name,
            kickoff: ask.match.date,
            ...(await guestPlaceOf(ask.matchId, ask.match.activity.venue)),
            fee,
            payLink: paysThroughMatchTime(asker),
            out,
          }),
      partnerOrgId: partner.id,
    };
  } catch (err) {
    console.error(`[partner-guest] ask ${ask.id}: ${userId} not written:`, err instanceof Error ? err.message : "failed");
    return { ok: false, outcome: "failed", dmText: ps.xask_vol_failed, partnerOrgId: partner.id };
  }
}

// ── After the ask, and after the match (slice S4) ─────────────────────────

/**
 * When an ask closes (filled, kickoff, cancelled, paused), its volunteers
 * who did NOT get a place are thanked and stood down (plan 3.10): their
 * bench row on the asking club's match is dropped (cause "partner-ask"),
 * they become past guests (the membership is kept, closed with `leftAt`),
 * and they get one DM in their own club's language. A volunteer who got a
 * place keeps it and is recorded as picked; if the game itself is off he
 * is told so. Called by `sweepPartnerAsks` once per close (its
 * compare-and-set). Never throws.
 */
export async function standDownVolunteers(askId: string, reason: string, now: Date = new Date()): Promise<{ thanked: number; picked: number }> {
  let thanked = 0;
  let picked = 0;
  try {
    const ask = await db.partnerAsk.findUnique({
      where: { id: askId },
      select: { id: true, matchId: true, askerOrgId: true, partnerOrgId: true, volunteerUserIds: true, match: { select: { date: true } } },
    });
    if (!ask || ask.volunteerUserIds.length === 0) return { thanked, picked };
    const [asker, partner, rows, users] = await Promise.all([
      db.organisation.findUnique({ where: { id: ask.askerOrgId }, select: { name: true } }),
      db.organisation.findUnique({ where: { id: ask.partnerOrgId }, select: { id: true, language: true } }),
      db.attendance.findMany({ where: { matchId: ask.matchId, userId: { in: ask.volunteerUserIds } }, select: { userId: true, status: true } }),
      db.user.findMany({ where: { id: { in: ask.volunteerUserIds } }, select: { id: true, phoneNumber: true } }),
    ]);
    if (!asker || !partner) return { thanked, picked };
    const ps = t(partner.language);
    const statusOf = new Map(rows.map((r) => [r.userId, r.status]));
    const phoneOf = new Map(users.map((u) => [u.id, u.phoneNumber]));
    const gameOff = reason === "match-cancelled";
    // Review M5: only the guests THIS ask registered are stood down: a
    // guest from this ask's club for this match, still live. An ordinary
    // member who volunteered keeps whatever row he has.
    const mems = await db.membership.findMany({
      where: { orgId: ask.askerOrgId, userId: { in: ask.volunteerUserIds } },
      select: { userId: true, guestFromOrgId: true, guestMatchId: true, leftAt: true },
    });
    const ownGuest = new Set(
      mems.filter((m) => m.guestFromOrgId === ask.partnerOrgId && m.guestMatchId === ask.matchId && !m.leftAt).map((m) => m.userId),
    );
    const pickedIds: string[] = [];
    for (const userId of ask.volunteerUserIds) {
      const status = statusOf.get(userId);
      const phone = phoneOf.get(userId);
      if (status === "CONFIRMED" && !gameOff) {
        pickedIds.push(userId);
        picked++;
        continue;
      }
      if (!ownGuest.has(userId)) continue;
      // Review L4: still a volunteer on another open ask for this match
      // (another partner club): that ask stands him down, not this one.
      const elsewhere = await db.partnerAsk.count({
        where: { matchId: ask.matchId, id: { not: ask.id }, status: { in: ["awaiting-approval", "posted"] }, volunteerUserIds: { has: userId } },
      });
      if (elsewhere > 0) continue;
      if (status === "BENCH") {
        await cancelAttendance(userId, ask.matchId, {
          cause: "partner-ask",
          actorKind: "system",
          sourceRef: `xask:${ask.id}`,
          note: `ask closed (${reason}): stood down`,
        });
      }
      // He becomes a past guest of the asking club (D10): kept, closed.
      await db.membership.updateMany({
        where: { userId, orgId: ask.askerOrgId, guestMatchId: ask.matchId, leftAt: null },
        data: { leftAt: now },
      });
      // The game is off: one message per person, its claim (the cancel
      // core's key, `match-cancel-guests.ts`, which tells a guest holding a
      // place at the cancel itself) written with the DM in one transaction;
      // here only whoever it has not told.
      if (phone && gameOff) {
        const day = dayCommaTimeLabel(partner.language, ask.match.date);
        const { queueHomeClubGameOffDm } = await import("./match-cancel-guests");
        await queueHomeClubGameOffDm({
          matchId: ask.matchId,
          userId,
          orgId: partner.id,
          phone,
          text: holdsAPlace(status) ? ps.match_cancelled_guest_dm({ club: asker.name, day }) : ps.xask_game_off_dm({ asker: asker.name, day }),
        });
      } else if (phone) {
        await db.botJob.create({
          data: {
            orgId: partner.id,
            kind: "dm",
            phone: phone.replace(/^\+/, ""),
            text: reason === "organiser-cancelled" ? ps.xask_not_needed_dm({ asker: asker.name }) : ps.xask_thanks_dm({ asker: asker.name }),
          },
        });
      }
      thanked++;
    }
    if (pickedIds.length > 0) {
      await db.partnerAsk.updateMany({ where: { id: ask.id }, data: { pickedUserIds: pickedIds } });
    }
    console.log(`[partner-guest] ask ${ask.id} closed (${reason}): ${picked} kept a place, ${thanked} stood down`);
  } catch (err) {
    console.error(`[partner-guest] ask ${askId}: standing down failed:`, err instanceof Error ? err.message : "failed");
  }
  return { thanked, picked };
}

/**
 * The morning after his match a guest becomes a PAST guest (Kemal,
 * 2026-10-16): the membership is kept, with its guest marks, and closed
 * with `leftAt`, so every roster reader of the asking club skips him and
 * his profile still shows that club's row with his rating there
 * (the profile's all-clubs card). From the morning after kickoff, or at
 * once for a cancelled match. Every due-posts poll of the asking club; one
 * indexed query when there are none. Never throws.
 */
export async function retirePastGuests(orgId: string, now: Date = new Date()): Promise<number> {
  try {
    const guests = await db.membership.findMany({
      where: { orgId, leftAt: null, guestMatchId: { not: null } },
      select: { id: true, guestMatchId: true },
    });
    if (guests.length === 0) return 0;
    const matches = await db.match.findMany({
      where: { id: { in: guests.map((g) => g.guestMatchId!) } },
      select: { id: true, date: true, status: true },
    });
    const byId = new Map(matches.map((m) => [m.id, m]));
    const due = guests.filter((g) => {
      const m = byId.get(g.guestMatchId!);
      return !m || isPastGuestDue({ kickoff: m.date, status: m.status, now });
    });
    if (due.length === 0) return 0;
    const done = await db.membership.updateMany({ where: { id: { in: due.map((g) => g.id) }, leftAt: null }, data: { leftAt: now } });
    console.log(`[partner-guest] org ${orgId}: ${done.count} guest(s) now past guests`);
    return done.count;
  } catch (err) {
    console.error(`[partner-guest] org ${orgId}: retiring guests failed:`, err instanceof Error ? err.message : "failed");
    return 0;
  }
}

/**
 * "Add to <club>" (plan 3.10): the asking club keeps a guest as an
 * ordinary member. Both guest marks and `leftAt` cleared. The caller has
 * proven the actor is an owner or admin of `orgId`.
 */
export async function keepGuestAsMember(orgId: string, userId: string): Promise<boolean> {
  // A partner or a pool guest (L5a): every guest mark cleared, `guestVia`
  // too, so the guest CHECK holds.
  // He joins as a PLAYER (decision L5a.20): never an old role back.
  const marks = { role: "PLAYER" as const, guestVia: null, guestFromOrgId: null, guestMatchId: null };
  // A row that had LEFT: leftAt cleared, and its old group sighting with it
  // (review of e4fe30a8, 2); a live row keeps its sighting.
  const left = await db.membership.updateMany({
    where: { orgId, userId, ...GUEST_MEMBER_WHERE, leftAt: { not: null } },
    data: { ...marks, leftAt: null, lastSeenInGroupAt: null },
  });
  const live = await db.membership.updateMany({ where: { orgId, userId, ...GUEST_MEMBER_WHERE, leftAt: null }, data: marks });
  const count = (left?.count ?? 0) + (live?.count ?? 0);
  if (count > 0) console.log(`[partner-guest] org ${orgId}: guest ${userId} kept as a member`);
  return count > 0;
}

/** Is this person a guest in this club, and from which club (for the
 *  language of his DMs and the label)? Null for an ordinary member. */
export async function guestOf(userId: string, orgId: string): Promise<{ fromOrgId: string; fromName: string; language: string } | null> {
  const m = await db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { guestFromOrgId: true } });
  if (!m?.guestFromOrgId) return null;
  const from = await db.organisation.findUnique({ where: { id: m.guestFromOrgId }, select: { name: true, language: true } });
  return from ? { fromOrgId: m.guestFromOrgId, fromName: from.name, language: from.language } : null;
}

/**
 * A guest takes himself out of the asking club's match by DM (review H4,
 * after he answered "which game?"). Only while the match is still to play
 * and he is a current guest there. His row is dropped (cause partner-ask),
 * he is taken off every ask of that match, the asking club is told once,
 * and he is told, in his club's language. False when there was nothing to
 * do.
 */
export async function withdrawGuest(args: { userId: string; matchId: string; now?: Date }): Promise<boolean> {
  const now = args.now ?? new Date();
  const match = await db.match.findUnique({
    where: { id: args.matchId },
    select: { id: true, date: true, status: true, activity: { select: { orgId: true } } },
  });
  if (!match || !LIVE.includes(match.status as (typeof LIVE)[number])) return false;
  const orgId = match.activity.orgId;
  const mem = await db.membership.findUnique({
    where: { userId_orgId: { userId: args.userId, orgId } },
    select: { leftAt: true, guestFromOrgId: true, guestMatchId: true },
  });
  if (!mem?.guestFromOrgId || mem.leftAt || mem.guestMatchId !== args.matchId) return false;
  const row = await db.attendance.findUnique({ where: { matchId_userId: { matchId: args.matchId, userId: args.userId } }, select: { status: true } });
  if (!row || (row.status !== "CONFIRMED" && row.status !== "BENCH")) return false;
  await cancelAttendance(args.userId, args.matchId, {
    cause: "partner-ask",
    actorKind: "player",
    actorUserId: args.userId,
    sourceRef: `xask-dm:${args.matchId}`,
    note: "the guest said OUT by DM",
  });
  await markGuestPlaceDropped(args.matchId, args.userId, await partnerDropResult(orgId, match.date, now), now);
  await db.$executeRaw`UPDATE "PartnerAsk" SET "volunteerUserIds" = array_remove("volunteerUserIds", ${args.userId}) WHERE "matchId" = ${args.matchId}`;
  const [asker, from, user] = await Promise.all([
    db.organisation.findUnique({ where: { id: orgId }, select: { name: true, language: true, benchPickMode: true } }),
    db.organisation.findUnique({ where: { id: mem.guestFromOrgId }, select: { id: true, name: true, language: true } }),
    db.user.findUnique({ where: { id: args.userId }, select: { name: true, phoneNumber: true } }),
  ]);
  if (asker && from) {
    const day = dayCommaTimeLabel(asker.language, match.date);
    await tellAskingClub({
      askerOrgId: orgId,
      askerLang: asker.language,
      organiserPicks: normaliseBenchPickMode(asker.benchPickMode) === "organiser",
      matchId: args.matchId,
      key: `xask-dm:${args.matchId}:out:${args.userId}`,
      now,
      hqText: t(asker.language).xask_vol_out_notice_asker({ name: user?.name ?? "", partner: from.name, day }),
      name: user?.name ?? "",
      partner: from.name,
      day,
      kind: "out",
    });
    if (user?.phoneNumber) {
      await db.botJob.create({
        data: { orgId: from.id, kind: "dm", phone: user.phoneNumber.replace(/^\+/, ""), text: t(from.language).xask_vol_out({ asker: asker.name }), ...REPLY_PRIORITY },
      });
    }
  }
  console.log(`[partner-guest] ${args.userId}: out of match ${args.matchId} by DM`);
  return true;
}

/**
 * THE ASKING CLUB'S ORGANISERS TOOK A GUEST OFF THEIR GAME (Kemal,
 * 2026-10-22). Called by `cancelAttendance` for every drop an ADMIN made
 * (a group message such as "C1 OUT", the admin group, HQ, a pasted list),
 * and by the match page's "Remove" (`removePlayerFromMatch`, the one admin
 * removal that deletes the row instead), always AFTER the write and only
 * when the row was live (CONFIRMED or BENCH), so a replay never DMs twice.
 *
 * Only a CURRENT guest of that club for that match counts: an ordinary
 * member gets nothing, as ever. He is taken off every ask of the match
 * (so he is not picked again; in SQL, never a stale rewrite) and gets one
 * DM from his own club, in its language. His place is freed as any place
 * is (`cancelAttendance` already did that: the bench offer, the round's
 * count). His own OUT never comes here (actor "player"), so he keeps the
 * one reply he gets today. A POOL guest has no home club: he gets the
 * pool's own neutral DM instead (`pool/removal.ts`, slice L7). Either way
 * his guest place is marked given up in time, never a miss. Never throws.
 */
export async function tellGuestTakenOffByAdmin(args: { userId: string; matchId: string; now?: Date }): Promise<boolean> {
  const now = args.now ?? new Date();
  try {
    const match = await db.match.findUnique({
      where: { id: args.matchId },
      select: { id: true, date: true, status: true, activity: { select: { orgId: true } } },
    });
    if (!match || !LIVE.includes(match.status as (typeof LIVE)[number])) return false;
    const orgId = match.activity.orgId;
    const mem = await db.membership.findUnique({
      where: { userId_orgId: { userId: args.userId, orgId } },
      select: { guestFromOrgId: true, guestMatchId: true, guestVia: true, leftAt: true },
    });
    // A POOL guest (slice L7): his own neutral DM on the platform channel.
    if (mem?.guestVia === "pool") {
      const { tellPoolGuestRemoved } = await import("./pool/removal");
      return tellPoolGuestRemoved({ userId: args.userId, matchId: args.matchId, orgId, now });
    }
    if (!mem?.guestFromOrgId || mem.leftAt || mem.guestMatchId !== args.matchId) return false;
    await db.$executeRaw`UPDATE "PartnerAsk" SET "volunteerUserIds" = array_remove("volunteerUserIds", ${args.userId}) WHERE "matchId" = ${args.matchId}`;
    // His guest place: given up in time, not his doing (slice L7). After
    // kickoff it is left for the no-show panel (review of #404, 6).
    if (now.getTime() < match.date.getTime()) await markGuestPlaceDropped(args.matchId, args.userId, "withdrawn", now);
    const [asker, from, user] = await Promise.all([
      db.organisation.findUnique({ where: { id: orgId }, select: { id: true, name: true, language: true } }),
      db.organisation.findUnique({ where: { id: mem.guestFromOrgId }, select: { id: true, name: true, language: true } }),
      db.user.findUnique({ where: { id: args.userId }, select: { phoneNumber: true } }),
    ]);
    if (asker && from && user?.phoneNumber) {
      await db.botJob.create({
        data: {
          orgId: from.id,
          kind: "dm",
          phone: user.phoneNumber.replace(/^\+/, ""),
          text: t(from.language).xask_taken_off_dm({ asker: asker.name, day: dayCommaTimeLabel(from.language, match.date) }),
        },
      });
    } else {
      console.log(`[partner-guest] ${args.userId}: taken off match ${args.matchId}, no number to tell`);
    }
    console.log(`[partner-guest] ${args.userId}: taken off match ${args.matchId} by its organisers`);
    return true;
  } catch (err) {
    console.error(`[partner-guest] ${args.userId}: taken off match ${args.matchId}, not told:`, err instanceof Error ? err.message : "failed");
    return false;
  }
}

/**
 * A MOVED game (review H3): the ask follows the new kickoff (S2), and its
 * volunteers who have a place (CONFIRMED or on the bench) keep it and are
 * told the new time, once, in their own club's language. Nothing is
 * dropped and nobody becomes a past guest. `skipUserIds`: guests a format
 * switch's change DM already told (T620, guest-match-change.ts), so nobody
 * hears the move twice. Never throws.
 */
export async function tellGuestsMoved(askId: string, now: Date = new Date(), opts: { skipUserIds?: ReadonlySet<string> } = {}): Promise<number> {
  void now;
  try {
    const ask = await db.partnerAsk.findUnique({
      where: { id: askId },
      select: { id: true, matchId: true, askerOrgId: true, partnerOrgId: true, volunteerUserIds: true, match: { select: { date: true } } },
    });
    if (!ask || ask.volunteerUserIds.length === 0) return 0;
    const [asker, partner, rows, users] = await Promise.all([
      db.organisation.findUnique({ where: { id: ask.askerOrgId }, select: { name: true } }),
      db.organisation.findUnique({ where: { id: ask.partnerOrgId }, select: { id: true, language: true } }),
      db.attendance.findMany({ where: { matchId: ask.matchId, userId: { in: ask.volunteerUserIds } }, select: { userId: true, status: true } }),
      db.user.findMany({ where: { id: { in: ask.volunteerUserIds } }, select: { id: true, phoneNumber: true } }),
    ]);
    if (!asker || !partner) return 0;
    const phoneOf = new Map(users.map((u) => [u.id, u.phoneNumber]));
    const text = t(partner.language).xask_moved_dm({ asker: asker.name, day: dayCommaTimeLabel(partner.language, ask.match.date) });
    let told = 0;
    for (const r of rows) {
      if (r.status !== "CONFIRMED" && r.status !== "BENCH") continue;
      if (opts.skipUserIds?.has(r.userId)) continue;
      const phone = phoneOf.get(r.userId);
      if (!phone) continue;
      await db.botJob.create({ data: { orgId: partner.id, kind: "dm", phone: phone.replace(/^\+/, ""), text } });
      told++;
    }
    return told;
  } catch (err) {
    console.error(`[partner-guest] ask ${askId}: telling guests of the move failed:`, err instanceof Error ? err.message : "failed");
    return 0;
  }
}

// ── Guest places for partner guests (local player pool L7, 2026-10-24) ──

/**
 * A partner guest's game is a `GuestPlace` row too (decision log #7), so his
 * no-show can be recorded and his turn-up record is one record with the
 * pool's. Written when he takes a place on the asking club's match (a
 * confirmed place or the bench), and marked when he gives it up.
 */
async function recordPartnerGuestPlace(a: { orgId: string; matchId: string; userId: string; fromOrgId: string; partnerAskId: string }): Promise<void> {
  await db.guestPlace.upsert({
    where: { matchId_userId: { matchId: a.matchId, userId: a.userId } },
    create: { orgId: a.orgId, matchId: a.matchId, userId: a.userId, source: "partner", fromOrgId: a.fromOrgId, partnerAskId: a.partnerAskId },
    update: { source: "partner", fromOrgId: a.fromOrgId, partnerAskId: a.partnerAskId, poolOfferId: null, result: "booked", resultAt: null, resultById: null, settledAt: null },
  });
}

/** A booked guest place given up: in time ("withdrawn") or late. */
export async function markGuestPlaceDropped(matchId: string, userId: string, result: "withdrawn" | "late-cancel", now: Date): Promise<void> {
  const done = await db.guestPlace.updateMany({ where: { matchId, userId, result: "booked", settledAt: null }, data: { result, resultAt: now } });
  // An after-game question that went is withdrawn (review of e4fe30a8, 1).
  if ((done?.count ?? 0) > 0) await withdrawAfterGameInvitations({ matchId, userId, now });
}

/** In time or late, by the asking club's cut-off (the pool's rule, `pullOutResult`). */
async function partnerDropResult(askerOrgId: string, kickoff: Date, now: Date): Promise<"withdrawn" | "late-cancel"> {
  return pullOutResult({ now, cutoff: askWindows(kickoff, (await loadPartnerAskSettings(askerOrgId))?.cutoffHours ?? PARTNER_ASK_CUTOFF_DEFAULT_HOURS).postBy });
}

// ── The pool's entry points (local player pool L5a, 2026-10-24) ─────────

export interface PoolGuestWrite {
  offerId: string;
  userId: string;
  orgId: string;
  matchId: string;
  benchPickMode: string | null;
  /** The round's fill (`pool/round.ts` `poolAskFill`), read under the lock. */
  fill: () => Promise<RoundFill | null>;
  now: Date;
}

export type PoolGuestPlaced =
  | { kind: "in" | "bench"; roundNowFull: boolean }
  | { kind: "gone" }
  /** He is this club's live guest for ANOTHER match: one row carries one
   *  guest match, so nothing is written (review of #400, minor 6). */
  | { kind: "elsewhere" }
  | { kind: "failed" };

/**
 * A pool player said yes by the tap link. The CALLER (`pool/accept.ts`)
 * has already claimed the offer (a compare-and-set on its outcome, so a
 * double tap writes once) and gives it back if this says "gone" or
 * "failed". Here he is placed under the club's rule and his `GuestPlace`
 * row written. Lost the race (the round has its number): nothing written.
 * Never throws.
 */
export async function placePoolGuest(w: PoolGuestWrite): Promise<PoolGuestPlaced> {
  return placeGuestOnMatch({
    userId: w.userId,
    orgId: w.orgId,
    matchId: w.matchId,
    benchPickMode: w.benchPickMode,
    fill: w.fill,
    logRef: `pool offer ${w.offerId}`,
    place: { poolOfferId: w.offerId, friendLinkId: null },
    event: {
      cause: "pool-ask",
      actorKind: "player",
      actorUserId: w.userId,
      sourceRef: `pool-offer:${w.offerId}`,
      note: "MatchTime player pool: said yes by the offer link",
    },
  });
}

/**
 * A MEMBER'S FRIEND SENT HIS CODE (friend link, 2026-10-31). The caller
 * (`friend-link/book.ts`) has claimed the link and gives it back on
 * "failed" or "elsewhere". Placed exactly as a pool guest is (he IS a pool
 * member now): a guest of this club for this match, under the club's rule,
 * one at a time per match. No round: he was vouched for, not offered.
 */
export async function placeFriendGuest(w: { linkId: string; userId: string; orgId: string; matchId: string; benchPickMode: string | null; issuedByUserId: string }): Promise<PoolGuestPlaced> {
  return placeGuestOnMatch({
    userId: w.userId,
    orgId: w.orgId,
    matchId: w.matchId,
    benchPickMode: w.benchPickMode,
    fill: null,
    logRef: `friend link ${w.linkId}`,
    place: { poolOfferId: null, friendLinkId: w.linkId },
    event: {
      cause: "friend-link",
      actorKind: "player",
      actorUserId: w.userId,
      sourceRef: `friend-link:${w.linkId}`,
      note: `a member's friend, by his link and WhatsApp code (vouched by ${w.issuedByUserId})`,
    },
  });
}

/**
 * THE FRIEND'S CODE CLAIMED THE ORGANISER'S NAME-ONLY PLAYER (Sutton FC,
 * 14 Dec 2026; `pool/confirm.ts`). Kemal: a friend booked through a
 * member's friend link is a player-pool member booked for that match as a
 * POOL GUEST, exactly as `placeFriendGuest` books one. The placeholder's
 * ordinary membership takes the same guest marks (`guestVia` "pool", this
 * match, no home club, role PLAYER), loses its "to review" flag (he is a
 * guest, not a club player awaiting review), and gets his `GuestPlace` by
 * the link. His CONFIRMED or BENCH row is the one the organiser booked:
 * kept, not registered again. Runs inside the confirm's transaction, which
 * has already decided he is a ONE-OFF (`isOneOffPlaceholder`: a player the
 * club knew stays a member, since a guest row is retired after its game)
 * and spent the link for him; only on a live ordinary row
 * (compare-and-set). False when nothing was marked.
 */
export async function markClaimedFriendAsPoolGuest(
  tx: Pick<typeof db, "membership" | "guestPlace">,
  w: { userId: string; orgId: string; matchId: string; linkId: string },
): Promise<boolean> {
  const { count } = await tx.membership.updateMany({
    where: { userId: w.userId, orgId: w.orgId, leftAt: null, guestMatchId: null },
    data: { role: "PLAYER", guestVia: "pool", guestFromOrgId: null, guestMatchId: w.matchId, provisionallyAddedAt: null },
  });
  if (count !== 1) return false;
  await tx.guestPlace.upsert({
    where: { matchId_userId: { matchId: w.matchId, userId: w.userId } },
    create: { orgId: w.orgId, matchId: w.matchId, userId: w.userId, source: "pool", poolOfferId: null, friendLinkId: w.linkId },
    update: { source: "pool", fromOrgId: null, partnerAskId: null, poolOfferId: null, friendLinkId: w.linkId, result: "booked", resultAt: null, resultById: null, settledAt: null },
  });
  return true;
}

/**
 * AN ORGANISER BROUGHT A GUEST (2026-11-17): he shared the guest's contact
 * card, or wrote his name and number, and said he is playing
 * (`guest-card/add.ts`). Placed exactly as a pool guest is: a guest of this
 * club for this match (`guestVia = 'pool'`, no home club, so he is not a
 * group member and the after-game flow sees a guest), under the club's
 * rule and the per-match lock, with his `GuestPlace` (no offer, no friend
 * link). The organiser's own add: an organiser-pick club lets it take a
 * free place, as any organiser's add does. No round.
 */
export async function placeOrganiserGuest(w: { userId: string; orgId: string; matchId: string; benchPickMode: string | null; organiserUserId: string; sourceRef: string }): Promise<PoolGuestPlaced> {
  return placeGuestOnMatch({
    userId: w.userId,
    orgId: w.orgId,
    matchId: w.matchId,
    benchPickMode: w.benchPickMode,
    fill: null,
    logRef: `organiser guest ${w.sourceRef}`,
    place: { poolOfferId: null, friendLinkId: null },
    actorIsAdmin: true,
    event: {
      cause: "admin-message",
      actorKind: "admin",
      actorUserId: w.organiserUserId,
      sourceRef: `guest-card:${w.sourceRef}`,
      note: "an organiser shared the guest's contact (or name and number) and said he is playing",
    },
  });
}

/** The organiser's guest gives his place back by DM (2026-11-17): the same
 *  as a pool guest's (`withdrawGuestPlace`). True when there was a place. */
export async function withdrawOrganiserGuest(args: { userId: string; matchId: string; orgId: string; result: "withdrawn" | "late-cancel"; now: Date }): Promise<boolean> {
  return withdrawGuestPlace({
    ...args,
    logRef: `organiser guest ${args.matchId}`,
    event: { cause: "self-attendance", actorKind: "player", actorUserId: args.userId, sourceRef: `guest-card-out:${args.matchId}`, note: "the organiser's guest said OUT by DM" },
  });
}

/** The one guest writer behind both: the membership's guest marks, the
 *  row under the club's rule and the per-match lock, the GuestPlace. */
async function placeGuestOnMatch(w: {
  userId: string;
  orgId: string;
  matchId: string;
  benchPickMode: string | null;
  fill: (() => Promise<RoundFill | null>) | null;
  logRef: string;
  place: { poolOfferId: string | null; friendLinkId: string | null };
  event: AttendanceEventContext;
  /** An organiser's own add (2026-11-17). Absent: a player's yes, as before. */
  actorIsAdmin?: boolean;
}): Promise<PoolGuestPlaced> {
  try {
    const mem = await db.membership.findUnique({ where: { userId_orgId: { userId: w.userId, orgId: w.orgId } }, select: { leftAt: true, ...GUEST_MARKS } });
    const ordinary = !!mem && !mem.leftAt && !isGuestMembership(mem);
    if (mem && !mem.leftAt && isGuestMembership(mem) && mem.guestMatchId !== w.matchId) {
      console.log(`[partner-guest] ${w.logRef}: ${w.userId} is already this club's guest for another match; not written`);
      return { kind: "elsewhere" };
    }
    const event = w.event;
    const writePlace = async () => {
      if (!ordinary) {
        const liveHere = !!mem && !mem.leftAt && mem.guestMatchId === w.matchId;
        await db.membership.upsert({
          where: { userId_orgId: { userId: w.userId, orgId: w.orgId } },
          create: { userId: w.userId, orgId: w.orgId, role: "PLAYER", guestVia: "pool", guestMatchId: w.matchId },
          // A guest is a PLAYER, whatever the row's old role (review M1).
          // A row that had LEFT drops its old group sighting with leftAt
          // (review of e4fe30a8, 2): it is evidence of an old stay, and the
          // joining question asks whoever is not in the group (`inClubGroup`).
          update: liveHere
            ? {}
            : { role: "PLAYER", leftAt: null, guestVia: "pool", guestFromOrgId: null, guestMatchId: w.matchId, ...(mem?.leftAt ? { lastSeenInGroupAt: null } : {}) },
        });
      }
      return registerAttendance(w.userId, w.matchId, { event, actorIsAdmin: w.actorIsAdmin === true });
    };
    let result: Awaited<ReturnType<typeof registerAttendance>>;
    let roundNowFull = false;
    if (normaliseBenchPickMode(w.benchPickMode) === "organiser") {
      result = await writePlace();
    } else {
      const locked = await underRoundLock(w.matchId, w.fill, writePlace);
      if (!locked) {
        console.log(`[partner-guest] ${w.logRef}: ${w.userId} too late, the round has its number`);
        return { kind: "gone" };
      }
      result = locked.r;
      roundNowFull = locked.full;
    }
    await seatInVacatedSlot(w.matchId, result);
    if (result.status !== "CONFIRMED" && result.status !== "BENCH") return { kind: "failed" };
    if (!ordinary) {
      await db.guestPlace.upsert({
        where: { matchId_userId: { matchId: w.matchId, userId: w.userId } },
        create: { orgId: w.orgId, matchId: w.matchId, userId: w.userId, source: "pool", ...w.place },
        update: { source: "pool", fromOrgId: null, partnerAskId: null, ...w.place, result: "booked", resultAt: null, resultById: null, settledAt: null },
      });
    }
    console.log(`[partner-guest] ${w.logRef}: ${w.userId} on match ${w.matchId} as ${result.status}${ordinary ? " (member)" : " (pool guest)"}`);
    return { kind: result.status === "CONFIRMED" ? "in" : "bench", roundNowFull };
  } catch (err) {
    console.error(`[partner-guest] ${w.logRef}: ${w.userId} not written:`, err instanceof Error ? err.message : "failed");
    return { kind: "failed" };
  }
}

/**
 * A pool guest gives his place back (the offer page's "I can't make it"):
 * his row dropped (cause "pool-ask"; the normal drop flow and the bench
 * offer follow, as for any OUT), his `GuestPlace` marked `result` (in time
 * or late, `pool/round-rules.ts` `pullOutResult`), and he becomes a past
 * guest. True when there was a place to give back.
 */
export async function withdrawPoolGuest(args: { userId: string; matchId: string; orgId: string; offerId: string; result: "withdrawn" | "late-cancel"; now: Date }): Promise<boolean> {
  return withdrawGuestPlace({
    ...args,
    logRef: `pool offer ${args.offerId}`,
    event: { cause: "pool-ask", actorKind: "player", actorUserId: args.userId, sourceRef: `pool-offer:${args.offerId}`, note: "MatchTime player pool: gave the place back by the offer link" },
  });
}

/** A member's friend gives his place back (his link's page, or his own
 *  words by DM; friend link, 2026-11-01). The same as a pool guest's. */
export async function withdrawFriendGuest(args: { userId: string; matchId: string; orgId: string; linkId: string; result: "withdrawn" | "late-cancel"; now: Date }): Promise<boolean> {
  return withdrawGuestPlace({
    ...args,
    logRef: `friend link ${args.linkId}`,
    event: { cause: "friend-link", actorKind: "player", actorUserId: args.userId, sourceRef: `friend-link:${args.linkId}`, note: "a member's friend gave the place back" },
  });
}

async function withdrawGuestPlace(args: { userId: string; matchId: string; orgId: string; result: "withdrawn" | "late-cancel"; now: Date; logRef: string; event: AttendanceEventContext }): Promise<boolean> {
  const mem = await db.membership.findUnique({ where: { userId_orgId: { userId: args.userId, orgId: args.orgId } }, select: { leftAt: true, ...GUEST_MARKS } });
  if (!mem || mem.leftAt || mem.guestVia !== "pool" || mem.guestMatchId !== args.matchId) return false;
  const row = await db.attendance.findUnique({ where: { matchId_userId: { matchId: args.matchId, userId: args.userId } }, select: { status: true } });
  if (!row || (row.status !== "CONFIRMED" && row.status !== "BENCH")) return false;
  await cancelAttendance(args.userId, args.matchId, args.event);
  const dropped = await db.guestPlace.updateMany({ where: { matchId: args.matchId, userId: args.userId, result: "booked" }, data: { result: args.result, resultAt: args.now } });
  if ((dropped?.count ?? 0) > 0) await withdrawAfterGameInvitations({ matchId: args.matchId, userId: args.userId, now: args.now });
  await db.membership.updateMany({ where: { userId: args.userId, orgId: args.orgId, guestMatchId: args.matchId, leftAt: null }, data: { leftAt: args.now } });
  console.log(`[partner-guest] ${args.logRef}: ${args.userId} gave the place back (${args.result})`);
  return true;
}

