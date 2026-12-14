/**
 * ASKING THE POOL: THE ROUND RUNNER (slice L5a, 2026-10-24). Thin I/O
 * around the pure rules (`round-rules.ts`, L4's `matching-rules.ts`,
 * `caps.ts`, `waves.ts`) and the composer (`offer-copy.ts`).
 *
 * The pool is one more source in the partner-ask ROUND (plan 4.1, 7): a
 * `PoolAsk` carries the round's `roundId` (or none, for a pool-only round,
 * whose key is then its own id), and the round's fill counts partner and
 * pool guests together (`partner-ask-round.ts`).
 *
 *   requestPoolAsk  an organiser's one-tap approval (the match page; L10
 *                   asking in words and a YES in HQ, `pool-ask-words.ts`).
 *                   Checks every rule, writes the ask, and sends wave 1 at
 *                   once. Nothing asks by itself (Kemal, 2026-11-08).
 *   sweepPool       every platform-jobs poll (the Pi polls it whatever the
 *                   clubs' switches say): asks close when they should (the
 *                   switch, the game, the round filled, KICKOFF); offers
 *                   still unanswered at kickoff become "ignored" (3 in a
 *                   row pause him, one DM says so); before the club's
 *                   cut-off, a wave 1 not sent yet, wave 2 thirty minutes
 *                   after wave 1. Nothing new goes after the cut-off, but
 *                   an offer already sent stays open until kickoff (Kemal,
 *                   2026-11-09). With POOL_NEAR_MISS_ENABLED, the FURTHER
 *                   wave (wave 3, `near-miss.ts`) when `waves.ts`
 *                   `furtherWave` says it is due: players the venue is a
 *                   little beyond the limit of, once the in-range players
 *                   have had their chance. Same `sendWave`, same DM path.
 *   cancelPoolAsk   the organiser cancels the round (with its partner asks).
 *
 * THE MESSAGES (decision L5a.6, the minimal set): one offer DM per person;
 * nothing when a round closes (no "thanks, filled" to everyone asked:
 * every extra DM costs pacing and ban risk); a tap after it closed shows
 * "this place has gone" on the page, and a reply in words gets one line
 * (`reply.ts`). One DM when he is paused for ignoring offers.
 *
 * OFFERS GO AS PLATFORM DMs (`queuePlatformDm`, purpose "pool-offer"),
 * only to an ACTIVE profile with consent on record (L4's filters: such a
 * profile exists only after his own WhatsApp message confirmed it, so
 * MatchTime never writes first). No night hold (Kemal, 2026-10-29): the job
 * goes now, at any hour; the platform cap, his caps and every switch are re-checked at dispatch
 * (`dispatch.ts`). Logs carry ids only.
 */
import { db } from "../db";
import { appUrl } from "../app-url";
import { loadPartnerAskSettings } from "../club-partnership";
import { OPEN_ASK_STATUSES, askWindows } from "../partner-ask-rules";
import { loadRoundFill } from "../partner-ask-round";
import { askPlacesOpen, askRequestPlaces } from "../monthly-week-asks";
import { queuePlatformDm } from "../platform-jobs";
import { pausesForIgnored } from "./caps";
import { ledgerEntryOf } from "./candidate-rows";
import { findPoolCandidates, type FoundCandidates } from "./candidates";
import { POOL_OFFER_PURPOSE, stampUnreportedDeliveries } from "./dispatch";
import { isPoolOffersEnabled, poolOffersOpenForClub, poolSwitchUnread } from "./flags";
import { buildPoolManageLink } from "./links";
import { OPEN_MATCH_STATUSES, reachableCount, type CandidateExclusion } from "./matching-rules";
import { POOL_FURTHER_WAVE, furtherLimitOf, furtherRecheckDue, isFurtherOffer, isPoolNearMissEnabled } from "./near-miss";
import { loadMatchOfferFacts } from "./offer-facts";
import { poolOfferText, poolPausedText } from "./offer-copy";
import { poolOfferPath } from "./offer-token";
import {
  askStatusFor,
  offerNeverReachedHim,
  offerOutcomeOnClose,
  poolAskCloseReason,
  poolAskRefusal,
  poolSweepPlacesOpen,
  type PoolAskCloseReason,
  type PoolAskRefusal,
} from "./round-rules";
import { POOL_CAPS, POOL_ROUND } from "./rules";
import { eachUnderSavepoint } from "./savepoint";
import { firstWaveSize, furtherWave, offerEndsAt, secondWave } from "./waves";
import { normaliseLang } from "../i18n/lang";
import { PLAYER_ASK_VIA, type PoolAskVia } from "./vocab";

type Env = Record<string, string | undefined>;
const DAY_MS = 24 * 3600_000;

type MoveTx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/**
 * A game moved by its weekly game's new kickoff (Kemal, 2026-11-09;
 * activity-kickoff-move.ts, in its transaction): its offers still open end
 * at the new kickoff. Every rule already reads the match's kickoff live
 * (`offerEndsAt(kickoff)`); this keeps the stored column true. Nothing is
 * sent. Returns how many offers followed.
 */
export async function offersFollowMovedKickoff(tx: MoveTx, p: { matchId: string; kickoff: Date }): Promise<number> {
  const done = await tx.poolOffer.updateMany({
    where: { matchId: p.matchId, resolvedAt: null, outcome: null },
    data: { expiresAt: offerEndsAt(p.kickoff) },
  });
  return done.count;
}

/** The club's cut-off for this match: nothing new is asked or sent past
 *  it (`poolAskRefusal` refuses from this instant on). Offers already sent
 *  stay open until kickoff (`offerEndsAt`). Also /play's game line: past
 *  it nobody new can be asked, so the game is not named
 *  (`campaign-game-line-loader.ts`). */
export async function poolAskCutoffOf(orgId: string, kickoff: Date): Promise<Date> {
  const settings = await loadPartnerAskSettings(orgId);
  return askWindows(kickoff, settings?.cutoffHours ?? 4).postBy;
}

/** The match's places not yet taken (CONFIRMED against its size). In a
 *  week of a running month, the week's own count: before the seed the
 *  regulars who will be put in are not open (`monthly-week-asks.ts`). */
export async function placesOpenOf(matchId: string): Promise<number> {
  return askPlacesOpen(matchId);
}

/** What an organiser's own pool ask may fill (`askRequestPlaces`): `room`
 *  has no limit for an open squad, `ask` is the number asked when none is
 *  named. Every pool ask is an organiser's (nothing asks by itself,
 *  2026-11-08); the automatic notice keeps `placesOpenOf`. */
export async function requestPlacesOf(matchId: string): Promise<{ room: number; ask: number; openSquad: boolean }> {
  return askRequestPlaces(matchId);
}

async function isOrganiser(userId: string | null, orgId: string): Promise<boolean> {
  if (!userId) return false;
  const m = await db.membership.findUnique({ where: { userId_orgId: { userId, orgId } }, select: { role: true, leftAt: true, guestMatchId: true } });
  return !!m && !m.leftAt && !m.guestMatchId && (m.role === "OWNER" || m.role === "ADMIN");
}

/** The newest partner round still open on the match, with its number: a
 *  pool ask joins it (`poolRoundToJoin`), so the round's fill counts both.
 *  The organisers' ask in words (L10, `pool-ask-words.ts`). */
export async function openPartnerRoundOf(orgId: string, matchId: string): Promise<{ roundId: string; places: number } | null> {
  const open = await db.partnerAsk.findFirst({
    where: { matchId, askerOrgId: orgId, status: { in: [...OPEN_ASK_STATUSES] }, roundId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { roundId: true, places: true },
  });
  return open?.roundId ? { roundId: open.roundId, places: open.places } : null;
}

export type PoolAskResult =
  | { ok: true; askId: string; waveSent: boolean }
  /** `excluded`: on "none-near", how many pool players near the venue each
   *  matching rule left out (counts only, never who), so the reply can say why. */
  | { ok: false; refusal: PoolAskRefusal | "not-found"; excluded?: Partial<Record<CandidateExclusion, number>> };

export async function requestPoolAsk(args: {
  orgId: string;
  matchId: string;
  places: number;
  /** The round's id when partner clubs were asked in the same press. */
  roundId: string | null;
  approvedByUserId: string | null;
  /** How an organiser asked. "auto" is only on old rows: nothing asks by
   *  itself any more (Kemal, 2026-11-08). */
  via: Exclude<PoolAskVia, "auto">;
  now?: Date;
  env?: Env;
}): Promise<PoolAskResult> {
  const now = args.now ?? new Date();
  const match = await db.match.findUnique({ where: { id: args.matchId }, select: { date: true, activity: { select: { orgId: true, org: { select: { featurePlayerPool: true } } } } } });
  if (!match || match.activity.orgId !== args.orgId) return { ok: false, refusal: "not-found" };
  const [found, organiser, cutoff, placesOpen, clubAsks] = await Promise.all([
    findPoolCandidates(args.matchId, { now, env: args.env }),
    isOrganiser(args.approvedByUserId, args.orgId),
    poolAskCutoffOf(args.orgId, match.date),
    requestPlacesOf(args.matchId).then((r) => r.room),
    // A player's own approved request (via "player", T606) is not the
    // club's round: it neither blocks this ask nor counts to the week's cap.
    db.poolAsk.findMany({
      where: { orgId: args.orgId, via: { not: PLAYER_ASK_VIA }, OR: [{ status: "open" }, { createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } }] },
      select: { matchId: true, status: true, createdAt: true },
    }),
  ]);
  const refusal = poolAskRefusal({
    poolOpen: poolOffersOpenForClub(match.activity.org, args.env),
    organiser,
    gate: found.selection.gate,
    now,
    cutoff,
    placesOpen,
    places: args.places,
    clubAsks,
    matchId: args.matchId,
    // In range, and a little further when that wave is on (`near-miss.ts`).
    eligible: reachableCount(found.selection),
  });
  if (refusal) {
    console.log(`[pool] ask for match ${args.matchId} by ${args.orgId} refused: ${refusal}`);
    return refusal === "none-near" ? { ok: false, refusal, excluded: found.selection.excluded } : { ok: false, refusal };
  }
  let askId: string;
  try {
    const ask = await db.poolAsk.create({
      // `createdAt` is the moment the rules judged (the club's weekly count
      // runs from it), not the database's clock.
      data: { matchId: args.matchId, orgId: args.orgId, roundId: args.roundId, places: args.places, via: args.via, approvedByUserId: args.approvedByUserId, createdAt: now },
      select: { id: true },
    });
    askId = ask.id;
  } catch (err) {
    // The partial unique index: one open ask per match and club.
    if ((err as { code?: string })?.code === "P2002") return { ok: false, refusal: "round-open" };
    throw err;
  }
  console.log(`[pool] ask ${askId}: ${args.orgId} asks the pool for ${args.places} on match ${args.matchId} (${args.via}${args.roundId ? `, round ${args.roundId}` : ""})`);
  const wave1 = await sendWave(askId, 1, now, args.env);
  // Nobody in range: the further wave may go at once (`furtherWave`).
  const further = await sendFurtherWaveIfDue({ id: askId, matchId: args.matchId }, { placesOpen: args.places, cutoff }, now, args.env);
  return { ok: true, askId, waveSent: wave1 + further > 0 };
}

/**
 * Queue one wave's offers. Returns how many were queued.
 *
 * ONE WAVE AT A TIME PER ASK (review of #400, minor 4): two sweeps at once
 * must never both send a wave or take a round past `POOL_ROUND.maxOffers`.
 * The writes run in one transaction holding `pg_advisory_xact_lock` on the
 * ask, which re-reads under it what the ask already sent.
 *
 * SMALL AND SAFE (second review, item 3): who to ask, the facts and each
 * person's manage link are worked out BEFORE the transaction (they read
 * and write elsewhere); inside it each person is one savepoint step
 * (`savepoint.ts`), so one failure skips only that person.
 */
async function sendWave(
  askId: string,
  wave: 1 | 2 | typeof POOL_FURTHER_WAVE,
  now: Date,
  env: Env | undefined,
  size?: number,
  /** The candidates just read for this decision (the further wave's). */
  pre?: FoundCandidates,
): Promise<number> {
  try {
    const ask = await db.poolAsk.findUnique({ where: { id: askId }, select: { id: true, matchId: true, orgId: true, places: true, status: true } });
    if (!ask || ask.status !== "open") return 0;
    const found = pre ?? (await findPoolCandidates(ask.matchId, { now, env }));
    if (found.selection.gate || !found.ctx) return 0;
    const facts = await loadMatchOfferFacts(ask.matchId, now);
    if (!facts) return 0;
    const endsAt = offerEndsAt(found.ctx.kickoff);
    // The further wave offers those a little beyond their own limit; the
    // others, those in range.
    const isFurther = wave === POOL_FURTHER_WAVE;
    const list = isFurther ? (found.selection.further ?? []) : found.selection.eligible;
    const want = Math.min(POOL_ROUND.maxOffers, size ?? firstWaveSize(list.length, ask.places));
    const shortlist = list.slice(0, want);
    if (shortlist.length === 0) return 0;
    const profiles = await db.poolProfile.findMany({
      where: { userId: { in: shortlist.map((p) => p.userId) } },
      select: { userId: true, language: true, staffTest: true, user: { select: { phoneNumber: true } } },
    });
    const byUser = new Map(profiles.map((p) => [p.userId as string, p]));
    const prepared: Array<{
      userId: string;
      distanceMiles: number;
      /** His own limit, on a further offer only (the DM says it). */
      limitMiles: number | null;
      phone: string;
      lang: ReturnType<typeof normaliseLang>;
      manageLink: string;
      staffTest: boolean;
    }> = [];
    for (const c of shortlist) {
      const profile = byUser.get(c.userId);
      const phone = profile?.user?.phoneNumber;
      if (!profile || !phone) continue;
      prepared.push({
        userId: c.userId,
        distanceMiles: c.distanceMiles,
        limitMiles: furtherLimitOf({ wave, distanceMiles: c.distanceMiles, maxMiles: c.row?.maxMiles }),
        phone,
        lang: normaliseLang(profile.language),
        manageLink: await buildPoolManageLink(c.userId),
        // A MatchTime staff test is offered exactly as anyone (#607); the
        // offer only carries the flag, for the owner's offer health.
        staffTest: profile.staffTest === true,
      });
    }

    const queued = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pool-ask:${askId}`}))`;
        const fresh = await tx.poolAsk.findUnique({ where: { id: askId }, select: { status: true } });
        if (fresh?.status !== "open") return 0;
        // The round's own offers only: one he asked for by DM (T606) on
        // this ask is never one of its waves.
        const already = await tx.poolOffer.findMany({ where: { poolAskId: askId, viaDm: false }, select: { wave: true } });
        if (already.some((o) => o.wave === wave)) return 0;
        const room = POOL_ROUND.maxOffers - already.length;
        if (room <= 0) return 0;
        // One offer per match per person (the unique index). An earlier one
        // that never reached him (cancelled before its DM went, its job
        // failed) is reset in place for this ask; any other still blocks him,
        // including one whose DM the Pi had already claimed (it may yet go).
        const onMatch = await tx.poolOffer.findMany({
          where: { matchId: ask.matchId, userId: { in: prepared.map((p) => p.userId) } },
          select: { id: true, userId: true, sentAt: true, outcome: true, platformJobId: true },
        });
        const neverReached = onMatch.filter(offerNeverReachedHim);
        const oldJobIds = neverReached.map((o) => o.platformJobId).filter((id): id is string => !!id);
        const mayStillGo = new Set(
          oldJobIds.length > 0
            ? (await tx.platformJob.findMany({ where: { id: { in: oldJobIds }, status: { not: "failed" } }, select: { id: true } })).map((j) => j.id)
            : [],
        );
        const reusable = new Map(
          neverReached.filter((o) => !o.platformJobId || !mayStillGo.has(o.platformJobId)).map((o) => [o.userId as string, o.id as string]),
        );
        const offeredHere = new Set(onMatch.filter((o) => !reusable.has(o.userId)).map((o) => o.userId));
        const go = prepared.filter((p) => !offeredHere.has(p.userId)).slice(0, room);
        const done = await eachUnderSavepoint(
          tx,
          go,
          async (p) => {
            const fields = {
              poolAskId: ask.id,
              orgId: ask.orgId,
              distanceMiles: p.distanceMiles,
              wave,
              // Open until kickoff, unless the round ends first (Kemal,
              // 2026-11-09). No clock of its own.
              expiresAt: endsAt,
              // The caps count a queued offer at its creation (L4.3).
              createdAt: now,
              staffTest: p.staffTest,
            };
            const reuseId = reusable.get(p.userId);
            let offer: { id: string };
            if (reuseId) {
              const reset = await tx.poolOffer.updateMany({
                where: { id: reuseId, sentAt: null, outcome: "cancelled" },
                data: { ...fields, outcome: null, resolvedAt: null, sentAt: null, platformJobId: null, repliedVia: null },
              });
              if (reset.count !== 1) throw new Error("earlier offer changed under us");
              offer = { id: reuseId };
            } else {
              offer = await tx.poolOffer.create({ data: { ...fields, matchId: ask.matchId, userId: p.userId }, select: { id: true } });
            }
            const text = poolOfferText(p.lang, { ...facts, places: ask.places, distanceMiles: p.distanceMiles, limitMiles: p.limitMiles }, {
              tapLink: appUrl(poolOfferPath(offer.id)),
              manageLink: p.manageLink,
            });
            const job = await queuePlatformDm({
              phone: p.phone,
              text,
              purpose: POOL_OFFER_PURPOSE,
              refId: offer.id,
              // No night hold (Kemal, 2026-10-29): it goes now, at any hour.
              sendAfter: null,
              client: tx as unknown as Parameters<typeof queuePlatformDm>[0]["client"],
            });
            await tx.poolOffer.update({ where: { id: offer.id }, data: { platformJobId: job.id } });
            return offer.id;
          },
          (p, err) => console.error(`[pool] ask ${askId}: offer to ${p.userId} skipped:`, err instanceof Error ? err.message : "failed"),
        );
        return done.length;
      },
      { maxWait: 20_000, timeout: 30_000 },
    );
    console.log(`[pool] ask ${askId}: wave ${wave}, ${queued} offer(s) queued`);
    return queued;
  } catch (err) {
    console.error(`[pool] ask ${askId}: wave ${wave} not queued:`, err instanceof Error ? err.message : "failed");
    return 0;
  }
}

/**
 * The further wave (`near-miss.ts`), when `waves.ts` `furtherWave` says it
 * is due. Off: returns at once, nothing read. The cheap checks come first
 * (the round's own offers), so a poll reads the candidates only when the
 * wave could go now: the in-range players cannot fill, or its later time
 * has come. A full look that found nobody further marks the ask
 * (`furtherRecheckDue`, review 3) and the sweep looks again only after
 * `NEAR_MISS_RECHECK_MINS`. Returns how many offers were queued.
 */
async function sendFurtherWaveIfDue(
  ask: { id: string; matchId: string; createdAt?: Date; updatedAt?: Date },
  a: { placesOpen: number; cutoff: Date },
  now: Date,
  env: Env | undefined,
): Promise<number> {
  if (!isPoolNearMissEnabled(env)) return 0;
  if (a.placesOpen <= 0 || now.getTime() >= a.cutoff.getTime()) return 0;
  try {
    const offers = await db.poolOffer.findMany({ where: { poolAskId: ask.id, viaDm: false }, select: { wave: true, sentAt: true, outcome: true } });
    const inRange = offers.filter((o) => !isFurtherOffer(o));
    const sentTimes = inRange.map((o) => o.sentAt?.getTime()).filter((t): t is number => typeof t === "number");
    const facts = {
      on: true,
      sent: offers.some(isFurtherOffer),
      placesOpen: a.placesOpen,
      offersSoFar: offers.length,
      inRangeOffered: inRange.length,
      inRangeFirstSentAt: sentTimes.length > 0 ? new Date(Math.min(...sentTimes)) : null,
      inRangeOpen: inRange.filter((o) => o.outcome === null).length,
      cutoff: a.cutoff,
      now,
    };
    // Before reading anyone: with no in-range player left to ask (the
    // most it could be) and nobody further (the least), what would it say?
    // Not due either way: stop here.
    const best = furtherWave({ ...facts, further: POOL_ROUND.maxOffers, inRangeLeft: 0 });
    if (best.kind !== "send") return 0;
    // Nobody further at the last look: not again until it is due.
    if (ask.createdAt && ask.updatedAt && !furtherRecheckDue({ createdAt: ask.createdAt, updatedAt: ask.updatedAt, now })) return 0;
    const found = await findPoolCandidates(ask.matchId, { now, env });
    if (found.selection.gate || !found.ctx) return 0;
    const next = furtherWave({ ...facts, further: found.selection.further?.length ?? 0, inRangeLeft: found.selection.eligible.length });
    if (next.kind === "none" && next.reason === "nobody") {
      // The mark: the open ask's own updatedAt (nothing else writes it while open).
      await db.poolAsk.updateMany({ where: { id: ask.id, status: "open" }, data: { updatedAt: now } });
      return 0;
    }
    if (next.kind !== "send") return 0;
    return await sendWave(ask.id, POOL_FURTHER_WAVE, now, env, next.size, found);
  } catch (err) {
    console.error(`[pool] ask ${ask.id}: further wave not checked:`, err instanceof Error ? err.message : "failed");
    return 0;
  }
}

/** Close one open ask for `reason`: compare-and-set, then its offers
 *  (`offerOutcomeOnClose`). At kickoff an offer that reached him and was
 *  never answered ends "ignored", and the pause rule looks at him.
 *  A club's own ask takes with it the players' own approved asks for the
 *  same game (T606, review of 2087fa76): the club's round is over, so is
 *  theirs. */
export async function closePoolAsk(askId: string, reason: PoolAskCloseReason, now: Date = new Date(), env?: Env): Promise<boolean> {
  const done = await db.poolAsk.updateMany({ where: { id: askId, status: "open" }, data: { status: askStatusFor(reason), closeReason: reason, closedAt: now } });
  if (done.count === 0) return false;
  const open = await db.poolOffer.findMany({ where: { poolAskId: askId, outcome: null }, select: { id: true, userId: true, sentAt: true, platformJobId: true } });
  for (const o of open) {
    const outcome = offerOutcomeOnClose(o, reason);
    const ended = await db.poolOffer.updateMany({ where: { id: o.id, outcome: null }, data: { outcome, resolvedAt: now } });
    if (outcome === "ignored" && ended.count > 0) await pauseIfIgnoring(o.userId, now, env);
  }
  const unsent = open.filter((o) => !o.sentAt);
  if (unsent.length > 0) {
    const { cancelQueuedPlatformDms } = await import("../platform-jobs");
    await cancelQueuedPlatformDms({ purposes: ["pool-offer"], refIds: unsent.map((o) => o.id), reason: `pool ask ${reason}`, now });
    await cancelDmGamesReplies(unsent, reason, now);
  }
  console.log(`[pool] ask ${askId}: closed (${reason}), ${open.length} open offer(s) ended`);
  try {
    const ask = await db.poolAsk.findUnique({ where: { id: askId }, select: { matchId: true, orgId: true, via: true } });
    if (ask && ask.via !== PLAYER_ASK_VIA) {
      const theirs = await db.poolAsk.findMany({ where: { matchId: ask.matchId, orgId: ask.orgId, status: "open", via: PLAYER_ASK_VIA }, select: { id: true } });
      for (const t of theirs) await closePoolAsk(t.id, reason, now, env);
    }
  } catch (err) {
    // The sweep closes any left open on its next poll (each ask is swept).
    console.error(`[pool] ask ${askId}: players' own asks not closed with it:`, err instanceof Error ? err.message : "failed");
  }
  return true;
}

/** His own DM about games (T606, a "pool-reply" job) not sent yet: cancelled
 *  once no game it carries is still open (a list may carry several). */
async function cancelDmGamesReplies(unsent: ReadonlyArray<{ platformJobId: string | null }>, reason: string, now: Date): Promise<void> {
  const jobIds = [...new Set(unsent.map((o) => o.platformJobId).filter((id): id is string => !!id))];
  if (jobIds.length === 0) return;
  const jobs = await db.platformJob.findMany({ where: { id: { in: jobIds }, purpose: "pool-reply", status: { in: ["queued", "claimed"] } }, select: { id: true, refId: true } });
  const refIds: string[] = [];
  for (const j of jobs) {
    if (!j.refId) continue;
    if ((await db.poolOffer.count({ where: { platformJobId: j.id, outcome: null } })) === 0) refIds.push(j.refId);
  }
  if (refIds.length === 0) return;
  const { cancelQueuedPlatformDms } = await import("../platform-jobs");
  await cancelQueuedPlatformDms({ purposes: ["pool-reply"], refIds, reason: `pool ask ${reason}`, now });
}

/** The organiser cancels the round: the pool ask of this round key. */
export async function cancelPoolAsk(args: { orgId: string; matchId: string; roundKey: string; now?: Date }): Promise<number> {
  const asks = await db.poolAsk.findMany({
    where: { orgId: args.orgId, matchId: args.matchId, status: "open", OR: [{ roundId: args.roundKey }, { id: args.roundKey }] },
    select: { id: true },
  });
  let n = 0;
  for (const a of asks) if (await closePoolAsk(a.id, "organiser-cancelled", args.now)) n++;
  return n;
}

/** The round's fill for a pool ask (one definition: partner-ask-round.ts). */
export function poolAskFill(ask: { id: string; roundId: string | null; matchId: string; places: number }) {
  return loadRoundFill({ id: ask.id, roundId: ask.roundId, matchId: ask.matchId, places: ask.places, volunteerUserIds: [], pickedUserIds: [] });
}

/**
 * Three ignored in a row pause him ("until they say they want more"): only
 * offers since his last activity count (`lastActiveAt`: a reply, a game,
 * the manage page; decision L5a.7), so resuming starts the count again.
 * One DM with the manage link, once (the status compare-and-set).
 */
async function pauseIfIgnoring(userId: string, now: Date, env?: Env): Promise<void> {
  // No pool message of any kind while the master switch is off (minor 5).
  if (!isPoolOffersEnabled(env)) return;
  const profile = await db.poolProfile.findUnique({ where: { userId }, select: { status: true, language: true, lastActiveAt: true, user: { select: { phoneNumber: true } } } });
  if (!profile || profile.status !== "active") return;
  const rows = await db.poolOffer.findMany({
    where: { userId, createdAt: { gte: new Date(now.getTime() - 60 * DAY_MS) } },
    select: { userId: true, matchId: true, orgId: true, sentAt: true, createdAt: true, outcome: true, resolvedAt: true, wave: true, viaDm: true, platformJobId: true, ask: { select: { via: true } } },
  });
  // An offer he asked for himself by DM (T606: carried by a "pool-reply"
  // job, or a player's own ask) left unanswered is not ignoring offers
  // MatchTime sent unasked: it never counts toward the pause.
  const jobIds = rows.map((r) => r.platformJobId).filter((id): id is string => !!id);
  const asked = new Set(
    jobIds.length > 0 ? (await db.platformJob.findMany({ where: { id: { in: jobIds }, purpose: "pool-reply" }, select: { id: true } })).map((j) => j.id) : [],
  );
  // A further offer (beyond his own limit, `near-miss.ts`) left unanswered
  // is not ignoring games he asked for: it never counts toward the pause.
  const counted = rows.filter((r) => !isFurtherOffer(r) && !r.viaDm && r.ask?.via !== PLAYER_ASK_VIA && !(r.platformJobId && asked.has(r.platformJobId)));
  if (!pausesForIgnored(counted.map((r) => ledgerEntryOf({ ...r, jobSendAfter: null })), profile.lastActiveAt)) return;
  const done = await db.poolProfile.updateMany({ where: { userId, status: "active" }, data: { status: "paused", pausedReason: "ignored", pausedAt: now } });
  if (done.count === 0 || !profile.user?.phoneNumber) return;
  console.log(`[pool] ${userId}: paused after ${POOL_CAPS.ignoredInARowPause} ignored offers`);
  await queuePlatformDm({
    phone: profile.user.phoneNumber,
    text: poolPausedText(normaliseLang(profile.language), { n: POOL_CAPS.ignoredInARowPause, manageLink: await buildPoolManageLink(userId) }),
    purpose: "pool-paused",
    refId: userId,
    sendAfter: null,
  });
}

/** Every platform-jobs poll. Never throws. */
export async function sweepPool(now: Date = new Date(), env?: Env): Promise<{ closed: number; queued: number }> {
  let closed = 0;
  let queued = 0;
  // Offers whose "sent" report never arrived are delivered all the same.
  await stampUnreportedDeliveries(now);
  try {
    const asks = await db.poolAsk.findMany({
      where: { status: "open" },
      select: {
        id: true,
        matchId: true,
        orgId: true,
        roundId: true,
        places: true,
        via: true,
        createdAt: true,
        updatedAt: true,
        org: { select: { featurePlayerPool: true, openSquad: true } },
        match: { select: { date: true, status: true, isHistorical: true } },
      },
    });
    for (const ask of asks) {
      try {
        // The switches FIRST (review of #400, minor 5): with the pool off
        // nothing more happens for this ask, not even a pause message.
        if (!poolOffersOpenForClub(ask.org, env)) {
          // A switch that could not be read this poll is not the owner
          // switching it off: nothing is sent, nothing is closed.
          if (!poolSwitchUnread(env) && (await closePoolAsk(ask.id, "switched-off", now))) closed++;
          continue;
        }
        const cutoff = await poolAskCutoffOf(ask.orgId, ask.match.date);
        const [fill, automatic] = await Promise.all([poolAskFill(ask), placesOpenOf(ask.matchId)]);
        // An organiser's open-squad round: its own number less those
        // placed, not the automatic count (0 at or above the minimum).
        const openSquad = ask.org.openSquad === true;
        const placesOpen = poolSweepPlacesOpen({ openSquad, via: ask.via, automatic, roundWanted: fill.wanted, roundPlaced: fill.placed });
        // Open until kickoff (Kemal, 2026-11-09): the cut-off ends nothing.
        // A round that filled, a game called off or the switch going off
        // win over kickoff, so nobody is counted as ignoring an offer the
        // round took away from him.
        const reason = poolAskCloseReason({
          now,
          kickoff: ask.match.date,
          matchLive: (OPEN_MATCH_STATUSES as readonly string[]).includes(ask.match.status) && !ask.match.isHistorical,
          poolOpen: poolOffersOpenForClub(ask.org, env),
          roundPlaced: fill.placed,
          roundWanted: fill.wanted,
          placesOpen,
          // An open squad (open-squad.ts): filled at the round's number only.
          openSquad,
        });
        if (reason) {
          if (await closePoolAsk(ask.id, reason, now, env)) closed++;
          continue;
        }
        // A player's own approved request (T606) carries his one offer:
        // it never sends a wave to anyone else.
        if (ask.via === PLAYER_ASK_VIA) continue;
        // Past the club's cut-off nothing new goes (no first or second
        // wave); the ask just stays open for the offers already sent.
        if (now.getTime() >= cutoff.getTime()) continue;
        // The round's own offers only (a DM offer is never one of its waves).
        const offers = await db.poolOffer.findMany({ where: { poolAskId: ask.id, viaDm: false }, select: { wave: true, sentAt: true } });
        const wave1 = offers.filter((o) => o.wave === 1);
        const roundOpen = Math.min(placesOpen, fill.wanted - fill.placed);
        if (wave1.length === 0) {
          // A round that went straight to its further wave had nobody in
          // range: there is no wave 1 to send.
          if (!offers.some(isFurtherOffer)) queued += await sendWave(ask.id, 1, now, env);
        } else if (!offers.some((o) => o.wave === 2)) {
          const sentTimes = wave1.map((o) => o.sentAt).filter((d): d is Date => !!d);
          if (sentTimes.length > 0) {
            const next = secondWave({
              wave1SentAt: new Date(Math.min(...sentTimes.map((d) => d.getTime()))),
              wave1Count: wave1.length,
              placesOpen: roundOpen,
              cutoff,
              now,
            });
            if (next.kind === "send") queued += await sendWave(ask.id, 2, now, env, next.size);
          }
        }
        // The further wave decides for itself, after waves 1 and 2 (off:
        // nothing is read).
        queued += await sendFurtherWaveIfDue(ask, { placesOpen: roundOpen, cutoff }, now, env);
      } catch (err) {
        console.error(`[pool] ask ${ask.id}: sweep step failed:`, err instanceof Error ? err.message : "failed");
      }
    }
  } catch (err) {
    console.error("[pool] sweep failed:", err instanceof Error ? err.message : "failed");
  }
  // A player's own request no club answered by its cut-off (T606): he is told kindly.
  try {
    const { expirePlayerRequests } = await import("./player-request");
    await expirePlayerRequests(now, env);
  } catch (err) {
    console.error("[pool] player requests not expired:", err instanceof Error ? err.message : "failed");
  }
  return { closed, queued };
}
