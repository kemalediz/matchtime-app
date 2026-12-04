import { db } from "./db";
import { requestBenchConfirmationOnDrop, queueSlotEmojiRefresh } from "./bot-scheduler";
import { announceSquadFullIfJustFilled } from "./squad-announce";
import {
  EXPLICIT_BENCH_NOTE,
  UNATTRIBUTED_ATTENDANCE_CONTEXT,
  recordAttendanceEvent,
  type AttendanceEventContext,
} from "./attendance-events";
import { dropOutDeadlineFor } from "./weekly-deadlines";
import { isLateDrop } from "./rolling-squad-rules";
import { sendAdminNotice } from "./admin-channel";
import { buildLateDropAdminNotice } from "./dm-copy";
import { loadSquadCount } from "./squad-count";
import { loadOrganiserNames } from "./organiser-names";
import { t } from "./i18n/t";
import { dayTimeLabel, timeLabel, weekdayTimeLabel } from "./i18n/dates";
import { canTakeFreePlace, normaliseBenchPickMode, ORGANISER_PICK_BENCH_NOTE } from "./squad-capacity";
import { loadReclaimUserIds } from "./squad-reclaim";
import { lockTeamSlots, type SlotFillTx } from "./team-slot-fill";
import { UserFacingError } from "./action-result";

/**
 * The per-match squad lock the bench fill and the team-slot writers take
 * (`team-slot-fill.ts` `lockTeamSlots`), so a registration, a drop and a
 * fill on one match are serialised. Transaction-scoped; released at
 * commit. A unit-test double with no raw SQL has nothing to lock.
 */
async function lockSquad(tx: unknown, matchId: string): Promise<void> {
  if (typeof (tx as { $executeRaw?: unknown }).$executeRaw !== "function") return;
  await lockTeamSlots(tx as SlotFillTx, matchId);
}

/**
 * Why a caller is asking for BENCH.
 *
 * This used to be a single `forceBench: boolean`, which meant three
 * different things depending on who was calling and could not tell them
 * apart — so it wrote a bench row without ever looking at capacity.
 * Production, 2026-08-31: a 7-a-side match (maxPlayers 14) sat at 10
 * confirmed with 4 open slots when a third-party offer was misread as
 * the sender's own standing offer. The 17:00 roster then posted
 * "Confirmed (10/14)" followed by "Bench (1): Amir" — a bench alongside
 * four empty slots, which reads to the group as though the match had
 * silently become a 10-player format.
 *
 * THE INVARIANT a BENCH row must satisfy: it means either "there is no
 * slot for this player" (squad FULL) or "this player asked not to occupy
 * one" (explicit). Never "a classifier inferred it".
 */
export type BenchIntent =
  /**
   * A HUMAN named the bench. Either the player's own first-person
   * request ("put me on the bench", "I'll bench tonight") or an admin
   * directing it ("move X to the bench"). Honoured at ANY capacity: we
   * never promote someone into a slot they told us they didn't want,
   * and an admin doing roster surgery sees the result immediately.
   */
  | "explicit"
  /**
   * NOBODY asked for the bench. The classifier decided that a
   * standing-offer conditional ("I'll be the 14th if you're short",
   * "ping me if you need one more") is functionally a bench commitment
   * (see the conditional_in flavour-(a) rule in lib/message-analyzer.ts).
   *
   * That inference is only sound when the squad is FULL — a bench is
   * where you wait for a slot. With slots OPEN the offer's own condition
   * is already met: the squad IS short, so the honest outcome is an
   * ordinary IN and capacity decides (→ CONFIRMED). We do not leave an
   * available player parked on a bench that shouldn't exist, and we
   * never let an inference take a CONFIRMED player out of the squad.
   */
  | "inferred";

export async function registerAttendance(
  userId: string,
  matchId: string,
  options: {
    /** Why BENCH is being asked for — see {@link BenchIntent}. Only
     *  "explicit" can put a player on the bench while slots are open. */
    benchIntent?: BenchIntent;
    /** When true, a player CURRENTLY on the bench who says IN gets
     *  promoted to CONFIRMED if there's a free slot (squad < max).
     *  This is set ONLY for the player's OWN claim ("IN" from the
     *  bencher themselves) — NOT for third-party registerFor. Kemal
     *  2026-05-19: a benched player saying IN while the squad is short
     *  must move to the squad; but a random member saying "Burak
     *  should come" must NOT promote Burak (he didn't ask). Default
     *  false preserves the old idempotent behaviour. */
    promoteFromBench?: boolean;
    /**
     * WHY this registration is happening, for the append-only
     * `AttendanceEvent` log — see `lib/attendance-events.ts`.
     *
     * REQUIRED, deliberately. The log's whole value is that it records
     * the CAUSE and not just the effect: a CONFIRMED row written
     * because the player said IN and one written because an admin did
     * roster surgery are identical afterwards and completely different
     * facts. Making this optional would let a new caller land in the
     * log as "unknown", which is the class of silent hole this table
     * exists to end.
     *
     * `scripts/*.ts` sit outside tsconfig, so a script that omits it
     * still writes an event — recorded as UNATTRIBUTED, visibly.
     */
    event: AttendanceEventContext;
    /**
     * Is the person acting an owner or admin of the club? (slice 2b,
     * 2026-10-01). Read only by an organiser-pick club, where only an
     * admin, a reclaim or a running fallback offer may take a free place
     * (`canTakeFreePlace`, the same rule the engine's react uses). The
     * engine passes what it decided on; when absent it is looked up from
     * `event.actorUserId`'s membership.
     */
    actorIsAdmin?: boolean;
    /** See `cancelAttendance`'s option of the same name: a CONFIRMED
     *  player moved to the bench hands the bench fill back to the caller. */
    deferBenchFill?: boolean;
    /**
     * An OPEN SQUAD's late IN after the teams are made (review of #623):
     * by default he is seated (a vacated slot, else the smaller side) and
     * the group sees the redrawn sheet (`open-squad-seat.ts`). False: the
     * caller seats and announces him itself (the engine's apply layer).
     */
    seatOnTeams?: boolean;
  },
) {
  // TypeScript makes `options.event` mandatory for everything under
  // src/, but scripts/*.ts is excluded from tsconfig and calls this with
  // one or two arguments. Normalise rather than crash — and record the
  // resulting event as UNATTRIBUTED so the gap is visible in the log
  // instead of missing from it.
  options = options ?? ({ event: UNATTRIBUTED_ATTENDANCE_CONTEXT } as typeof options);
  const eventContext = options.event ?? UNATTRIBUTED_ATTENDANCE_CONTEXT;
  const match = await db.match.findUnique({
    where: { id: matchId },
    include: { activity: { select: { orgId: true, org: { select: { benchPickMode: true, squadMode: true, openSquad: true } } } } },
  });
  if (!match) throw new Error("Match not found");

  // OPEN SQUAD (2026-11-17, open-squad.ts): no limit and no bench. Every
  // IN takes a place whatever the count, and a bench request is an IN
  // (there is no bench to go to). Optional chaining: unit-test doubles
  // build the match without its org.
  const openSquad = match.activity.org?.openSquad === true;
  if (openSquad && options?.benchIntent) options = { ...options, benchIntent: undefined };

  // WHO MAY TAKE A FREE PLACE (slice 2b): the one rule the engine's react
  // uses too. A first-come club (every club until it chooses otherwise,
  // Sutton FC included) asks nothing more than today: is there room?
  // Optional chaining: unit-test doubles build the match without its org.
  const pickMode = normaliseBenchPickMode(match.activity.org?.benchPickMode);
  let organiserFacts: { actorIsAdmin: boolean; isReclaim: boolean; openBenchOffer: boolean } | null = null;
  const mayTakeFreePlace = async (confirmedNow: number, prior: { status: string } | null): Promise<boolean> => {
    if (openSquad) return canTakeFreePlace({ confirmed: confirmedNow, maxPlayers: match.maxPlayers, pickMode, actorIsAdmin: false, isReclaim: false, openBenchOffer: false, openSquad });
    if (pickMode !== "organiser" || confirmedNow >= match.maxPlayers) return confirmedNow < match.maxPlayers;
    if (!organiserFacts) {
      const [actorIsAdmin, reclaims, openOffers] = await Promise.all([
        options.actorIsAdmin !== undefined
          ? Promise.resolve(options.actorIsAdmin)
          : isClubAdminActor(eventContext, match.activity.orgId),
        prior?.status === "DROPPED" ? loadReclaimUserIds(matchId, [userId]) : Promise.resolve([] as string[]),
        db.benchSlotOffer.count({ where: { matchId, resolvedAt: null } }),
      ]);
      organiserFacts = { actorIsAdmin, isReclaim: reclaims.includes(userId), openBenchOffer: openOffers > 0 };
    }
    return canTakeFreePlace({ confirmed: confirmedNow, maxPlayers: match.maxPlayers, pickMode, ...organiserFacts });
  };

  // Deadline check removed 2026-05-06 (Kemal's call): players can
  // register all the way up to match completion. Late INs on a full
  // squad just go to the bench — the squad-capacity logic below
  // handles that. Once the match is COMPLETED or CANCELLED the
  // analyze route's findRegistrationMatch returns null so we never
  // get here in the first place.
  //
  // BUT: block registrations for a FUTURE match while a previous
  // scheduled match in the same org is still in flight (UPCOMING/
  // TEAMS_GENERATED/TEAMS_PUBLISHED with date < today). This stops
  // the dashboard's "I'm in" button on next week's match from
  // working before this week's match has been completed by the
  // cron. Without this guard, the same race that bit the WhatsApp
  // analyzer (Kemal/Izzet/Baki silently registered for the May 12
  // match minutes after the May 5 match-day deadline) would happen
  // again via the UI. Mirrors the rule in
  // analyze/route.ts:findRegistrationMatch.
  {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    if (match.date >= todayStart) {
      const inFlight = await db.match.findFirst({
        where: {
          activity: { orgId: match.activity.orgId },
          status: { in: ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"] },
          date: { lt: todayStart },
          id: { not: matchId },
        },
        select: { id: true, date: true },
      });
      if (inFlight) {
        // A UserFacingError: the web "I'm in" action returns it to the
        // page instead of throwing it (lib/action-result.ts).
        throw new UserFacingError(
          `Previous match (${inFlight.date.toISOString().slice(0, 10)}) hasn't been completed yet, so you can't register for the next one yet.`,
        );
      }
    }
  }

  // Idempotency: if the user is already CONFIRMED or BENCH for this
  // match, don't touch position/status — UNLESS the new request is an
  // EXPLICIT bench request AND they're currently CONFIRMED. That means
  // they (or an admin) retroactively want bench ("actually put me on
  // bench" / "move X to the bench").
  //
  // An INFERRED bench signal never demotes: pulling a confirmed player
  // out of the squad on a classifier's reading of "if you're short I can
  // play" is strictly worse than the incident that motivated this — it
  // both invents a bench and removes someone who was actually playing.
  // Those fall through to the idempotent return below and stay CONFIRMED.
  const existing = await db.attendance.findUnique({
    where: { matchId_userId: { matchId, userId } },
  });
  // True when this call is a bench player's OWN claim ("IN") that filled a
  // free slot — used below to resolve the dangling open BenchSlotOffer.
  let selfPromoted = false;
  /** Only used to annotate the audit event with WHY the row moved. */
  let promotedFromBench = false;
  if (existing && (existing.status === "CONFIRMED" || existing.status === "BENCH")) {
    const wantsBenchDowngrade =
      options.benchIntent === "explicit" && existing.status === "CONFIRMED";
    // A benched player claiming a spot ("IN") when the squad has room
    // must be PROMOTED — not idempotently ignored. Only for their own
    // claim (promoteFromBench), never a third-party registerFor, and
    // never when a human explicitly asked for bench. An INFERRED bench
    // signal carries no authority to keep someone on the bench when the
    // same call also says they claimed a slot.
    let wantsBenchPromotion = false;
    if (
      existing.status === "BENCH" &&
      options.promoteFromBench === true &&
      options.benchIntent !== "explicit"
    ) {
      const confirmedNow = await db.attendance.count({
        where: { matchId, status: "CONFIRMED" },
      });
      if (await mayTakeFreePlace(confirmedNow, existing)) wantsBenchPromotion = true;
    }
    selfPromoted = wantsBenchPromotion;
    promotedFromBench = wantsBenchPromotion;
    if (!wantsBenchDowngrade && !wantsBenchPromotion) {
      const all = await db.attendance.findMany({
        where: { matchId, status: { in: ["CONFIRMED", "BENCH"] } },
        orderBy: { position: "asc" },
      });
      const confirmed = all.filter((a) => a.status === "CONFIRMED");
      const bench = all.filter((a) => a.status === "BENCH");
      const slot =
        existing.status === "CONFIRMED"
          ? confirmed.findIndex((a) => a.userId === userId) + 1
          : bench.findIndex((a) => a.userId === userId) + 1;
      return {
        status: existing.status,
        position: existing.position,
        slot,
        confirmedCount: confirmed.length,
        maxPlayers: match.maxPlayers,
      };
    }
  }

  // ── THE COUNT, THE DECISION, THE WRITE AND ITS RECORD: ONE TRANSACTION,
  // UNDER THE MATCH'S SQUAD LOCK (2026-11-17) ───────────────────────────
  //
  // The bench fill (`bench-fill.ts`) moves players up under the same
  // per-match lock. Counting outside it let an IN and a fill each see the
  // last place free and overfill the squad, so the capacity count and the
  // write it decides happen inside, together.
  //
  // And not "the write, then the log": a log written NEXT TO the change
  // can disagree with the state, and this log exists to be the evidence
  // §10 step 6 turns on.
  let confirmedCount = 0;
  let benchCount = 0;
  let status = "CONFIRMED" as "CONFIRMED" | "BENCH";
  let heldForOrganisers = false as boolean;
  const attendance = await db.$transaction(async (tx) => {
    await lockSquad(tx, matchId);
    const maxPos = await tx.attendance.aggregate({
      where: { matchId },
      _max: { position: true },
    });
    const nextPosition = (maxPos._max.position ?? 0) + 1;
    confirmedCount = await tx.attendance.count({ where: { matchId, status: "CONFIRMED" } });
    benchCount = await tx.attendance.count({ where: { matchId, status: "BENCH" } });

    // A BENCH row is only ever written for one of two reasons: the squad
    // is FULL (there is no slot to give), or a human EXPLICITLY asked for
    // the bench. An "inferred" bench intent gets no special treatment here
    // and falls through to the ordinary capacity rule, so with slots open
    // the player is CONFIRMED and with the squad full they land on the
    // bench exactly as before. That is what keeps the squad renderable:
    // "N/M confirmed with slots open, plus a bench" can no longer occur.
    const squadHasRoom = await mayTakeFreePlace(confirmedCount, existing);
    /** Room, but an organiser-pick club keeps the place for the admins. */
    heldForOrganisers = !squadHasRoom && confirmedCount < match.maxPlayers;
    status = options.benchIntent === "explicit" || !squadHasRoom ? "BENCH" : "CONFIRMED";
    // ON THE BENCH BY CHOICE: he asked for it while a place was his, or he
    // (or an admin) took him out of the squad onto it. The bench fill
    // never moves him up by itself; his own IN does. A structured flag, so
    // a caller with its own note (a pasted list) is covered too.
    const benchByChoice =
      status === "BENCH" &&
      options.benchIntent === "explicit" &&
      (existing?.status === "CONFIRMED" || confirmedCount < match.maxPlayers);

    // For an existing CONFIRMED row downgrading to BENCH, keep their
    // existing position so we don't shuffle the slot list.
    const positionToWrite =
      existing && status === "BENCH" && existing.status === "CONFIRMED"
        ? existing.position
        : nextPosition;

    const row = await tx.attendance.upsert({
      where: { matchId_userId: { matchId, userId } },
      create: { matchId, userId, status, position: positionToWrite, benchByChoice },
      update: { status, position: positionToWrite, respondedAt: new Date(), benchByChoice },
    });
    await recordAttendanceEvent(
      tx,
      {
        matchId,
        userId,
        orgId: match.activity.orgId,
        fromStatus: existing?.status ?? null,
        toStatus: row.status,
        fromPosition: existing?.position ?? null,
        toPosition: row.position,
      },
      {
        ...eventContext,
        // WHY a player is on the bench is exactly what the August 2026
        // incidents turned on, so it is written down rather than left to
        // be re-derived from capacity months later.
        note:
          eventContext.note ??
          (row.status === "BENCH"
            ? options?.benchIntent === "explicit"
              ? EXPLICIT_BENCH_NOTE
              : heldForOrganisers
                ? ORGANISER_PICK_BENCH_NOTE
                : "squad full, no slot to give"
            : promotedFromBench
              ? "bench player claimed a free slot"
              : null),
      },
    );
    return row;
  });

  // ── A guest back on a game he gave up (player pool, slice L7; review of
  // #404, 7): his guest place for it is booked again, as a partner
  // volunteer's is, so a late cancel he took back is not a miss. One
  // indexed no-op for everyone else. Never fails the registration.
  if (!existing || existing.status === "DROPPED") {
    try {
      await rebookGuestPlace(matchId, userId);
    } catch (err) {
      console.error(`[attendance] ${userId}: guest place not re-booked:`, err instanceof Error ? err.message : "failed");
    }
  }

  // ── Auto-resolve any open BenchSlotOffer for this user (2026-05-26) ──
  // If we just re-CONFIRMED / re-BENCHED a user who was previously
  // DROPPED, any open BenchSlotOffer where they were `replacingUserId`
  // is now stale — the slot they vacated isn't vacant anymore, so
  // asking the bench to step up for it makes no sense. The scheduler
  // keeps emitting bench-prompts for unresolved offers forever; if we
  // don't close them here the bot looks confused (Sutton 2026-05-26:
  // Baki was re-CONFIRMED in admin after his earlier drop, but the
  // open offer for his slot kept firing bench prompts on top of the
  // squad-locked message).
  if (
    existing?.status === "DROPPED" &&
    (status === "CONFIRMED" || status === "BENCH")
  ) {
    try {
      const closed = await db.benchSlotOffer.updateMany({
        where: { matchId, replacingUserId: userId, resolvedAt: null },
        data: { resolvedAt: new Date() },
      });
      if (closed.count > 0) {
        console.log(
          `[attendance] auto-resolved ${closed.count} stale BenchSlotOffer(s) for user ${userId} re-${status} on match ${matchId}`,
        );
      }
    } catch (err) {
      console.error("[attendance] auto-resolve BenchSlotOffer failed:", err);
    }
  }

  // ── Resolve open BenchSlotOffer(s) when this confirm fills the squad ─────
  // Whenever a registration RESULTS IN the squad becoming full (the last open
  // slot is taken), any open offer for this match is now moot — there is no
  // longer a vacant slot for the bench to step up into. Close every open
  // offer so the scheduler stops emitting "asking the bench" prompts and the
  // analyze route's overconfident-promotion rewrite doesn't treat the now-
  // full squad as still short.
  //
  // This must fire for ANY joiner who grabs the last slot — NOT just a bench
  // self-promotion (`selfPromoted`). The original bug (2026-06): a player on
  // NEITHER the squad nor the bench (a general group member, or an auto-
  // provisioned user from an unresolved @lid) says IN, takes the final slot,
  // squad goes full — but the offer-close used to be gated on `selfPromoted`
  // (which requires an existing BENCH row), so an off-list joiner left the
  // offer dangling. We decouple the close from `selfPromoted`: trigger on
  // "this confirm just completed the squad" instead.
  //
  // Guards: only on a GENUINE new confirm (CONFIRMED + not already CONFIRMED)
  // AND only when the squad is now actually full — never on an OUT, never
  // while open slots remain. We re-count CONFIRMED after the write so a
  // partial fill (slots still open) leaves the offer open for the bench.
  const isFreshConfirm = status === "CONFIRMED" && existing?.status !== "CONFIRMED";
  if (isFreshConfirm) {
    try {
      const confirmedNow = await db.attendance.count({
        where: { matchId, status: "CONFIRMED" },
      });
      if (confirmedNow >= match.maxPlayers) {
        // Squad full. Close the OLDEST open offer as "claimed" by this user
        // (mirrors resolveBenchConfirmation — the joiner effectively took the
        // slot the offer was advertising), and close any other stragglers so
        // none dangle. `claimedByUserId` is set only on the one this joiner
        // claimed; extra offers (rare) close without a claimant.
        const now = new Date();
        const oldest = await db.benchSlotOffer.findFirst({
          where: { matchId, resolvedAt: null },
          orderBy: { createdAt: "asc" },
        });
        if (oldest) {
          const claim = await db.benchSlotOffer.updateMany({
            where: { id: oldest.id, resolvedAt: null },
            data: { resolvedAt: now, claimedByUserId: userId, outcome: "claimed" },
          });
          // Sweep any remaining open offers for this now-full match.
          const swept = await db.benchSlotOffer.updateMany({
            where: { matchId, resolvedAt: null },
            data: { resolvedAt: now, outcome: "claimed" },
          });
          if (claim.count > 0 || swept.count > 0) {
            console.log(
              `[attendance] squad-full close: resolved ${claim.count + swept.count} open BenchSlotOffer(s) for match ${matchId} (last slot taken by user ${userId}, selfPromoted=${selfPromoted})`,
            );
          }
        }
      }
    } catch (err) {
      console.error("[attendance] squad-full offer-resolve failed:", err);
    }
  }

  // Friendly "slot" the bot uses for its reaction emoji. If the player
  // made the squad, their slot is their 1-indexed place in the squad
  // (equals the new confirmed count). If they landed on the bench, it's
  // their 1-indexed bench slot.
  const slot =
    status === "CONFIRMED" ? confirmedCount + 1 : benchCount + 1;

  // If we forced BENCH on a previously-confirmed user, slots may have
  // shifted up for others — refresh emojis like cancelAttendance does.
  let benchFill: (() => Promise<void>) | undefined;
  if (existing?.status === "CONFIRMED" && status === "BENCH") {
    // The place he left goes to the first one waiting on the bench, never
    // back to him (he is held: `bench-fill-rules.ts`). A first-come club
    // only; nothing for the others. Never fails this write.
    const fill = async () => {
      try {
        const { fillOpenPlacesFromBench } = await import("./bench-fill");
        await fillOpenPlacesFromBench(matchId, { actorKind: "system", sourceRef: `bench-demote:${userId}`, vacatedByUserId: userId });
      } catch (err) {
        console.error(`[attendance] bench fill after ${userId} moved to the bench failed:`, err instanceof Error ? err.message : err);
      }
    };
    if (options.deferBenchFill) benchFill = fill;
    else await fill();
    await queueSlotEmojiRefresh(matchId);
  }

  // MONTHLY SQUAD (slice 5, 2026-10-06). For a club on "monthly" only:
  // a player who has just come in takes their slot number on the month's
  // list (a fill-in takes the one a regular vacated), and the month's
  // credits are brought in line (a regular who comes back loses the
  // credit for the game they are now playing). Skipped, with no query,
  // for every club on "weekly". Never throws.
  if (match.activity.org?.squadMode === "monthly") {
    const { afterMonthlyAttendanceChange } = await import("./monthly-week");
    await afterMonthlyAttendanceChange(matchId, userId, status === "CONFIRMED" && existing?.status !== "CONFIRMED");
  }

  // The moment this confirm completes the squad, announce it with the
  // full line-up. Idempotent + atomic — safe to call from every
  // confirm path (plain IN, bench promotion, third-party registerFor);
  // it self-dedupes per fill cycle.
  if (status === "CONFIRMED" && existing?.status !== "CONFIRMED") {
    await announceSquadFullIfJustFilled(matchId).catch((err) =>
      console.error("[attendance] squad-full announce failed:", err),
    );
    // AN OPEN SQUAD'S LATE IN (review of #623): with teams already made
    // he joins them, and the group sees the redrawn sheet. Never fails
    // the write; the organiser can remake the teams.
    if (openSquad && options?.seatOnTeams !== false) {
      try {
        const { seatOpenSquadLateIns } = await import("./open-squad-seat");
        await seatOpenSquadLateIns(matchId);
      } catch (err) {
        console.error(`[attendance] seating ${userId} on the teams failed:`, err instanceof Error ? err.message : err);
      }
    }
  }

  return {
    status: attendance.status,
    position: attendance.position,
    slot,
    confirmedCount:
      confirmedCount + (status === "CONFIRMED" && existing?.status !== "CONFIRMED" ? 1 : 0) -
      (existing?.status === "CONFIRMED" && status === "BENCH" ? 1 : 0),
    maxPlayers: match.maxPlayers,
    // Only with `deferBenchFill`, and only when a place was opened.
    ...(benchFill ? { benchFill } : {}),
  };
}

export async function cancelAttendance(
  userId: string,
  matchId: string,
  /** WHY this drop is happening — see `registerAttendance`'s `event` for
   *  why it is required rather than optional. A slot vacated by a bench
   *  claim and a player's own OUT leave an identical row behind; the
   *  replay has to be able to tell them apart. */
  event: AttendanceEventContext,
  options: {
    /**
     * When the player SENT this OUT, for a rolling-squad club's lateness
     * (2026-09-30, plan 1.6): "sorry can't make it" typed at 20:55 and
     * delivered at 21:40 is on time for a 21:00 deadline. Callers that
     * know the WhatsApp send time pass it; the web button and DM paths
     * pass nothing, which means "now". Changes nothing for a club
     * without the rolling squad.
     */
    occurredAt?: Date;
    /**
     * Hand the bench fill back to the caller instead of running it now
     * (2026-11-17). A batch of writes from one message ("Mojib is replacing
     * Najib", "swap Tom for Ben") must land its named replacement BEFORE
     * the bench fills what is left, or the first player on the bench would
     * take Najib's place and Mojib would land on the bench. The caller
     * runs the returned `benchFill` once the batch is written
     * (`attendance-engine.ts`). Absent: the fill runs here, as always.
     */
    deferBenchFill?: boolean;
  } = {},
) {
  const eventContext = event ?? UNATTRIBUTED_ATTENDANCE_CONTEXT;
  const match = await db.match.findUnique({
    where: { id: matchId },
    include: {
      activity: {
        select: {
          orgId: true,
          name: true,
          org: {
            select: {
              rollingSquadEnabled: true,
              language: true,
              // The club's weekly drop-out deadline (slice 3), when set.
              dropOutDeadlineDay: true,
              dropOutDeadlineTime: true,
              benchPickMode: true,
              squadMode: true,
            },
          },
        },
      },
    },
  });
  if (!match) throw new Error("Match not found");

  // Deadline check removed 2026-05-06 — symmetric with
  // registerAttendance. Players can drop all the way to kickoff;
  // late OUTs trigger the bench-promote chain regardless of how
  // close to kickoff the drop happens.

  const attendance = await db.attendance.findUnique({
    where: { matchId_userId: { matchId, userId } },
  });

  // UserFacingErrors: the web "Drop out" action returns them to the page
  // instead of throwing them (lib/action-result.ts).
  if (!attendance) throw new UserFacingError("Not attending this match");

  // ── Rolling squad: an OUT after the drop-out deadline (plan 1.6) ────
  // Still recorded (a squad that lists someone who has told us they are
  // not coming is the worst state this product can be in); the event
  // says it was late and the organisers are told once, below. Only a
  // CONFIRMED player's OUT changes the squad, so only that one is late.
  // Optional chaining: unit-test doubles build the match without its org.
  const rollingClub = match.activity.org?.rollingSquadEnabled === true;
  const dropOutDeadline = rollingClub ? dropOutDeadlineFor(match, match.activity.org) : null;
  const sentAt = options?.occurredAt ?? new Date();
  // A player's own OUT, or a member's "X can't make it". An admin taking
  // a no-show off the squad is roster surgery, not a drop-out, and the
  // admins already know about it.
  const playerDrop =
    eventContext.cause === "self-attendance" || eventContext.cause === "third-party-attendance";

  // One transaction with the record of it — see registerAttendance — and
  // UNDER THE MATCH'S SQUAD LOCK (2026-11-17): the row is read again
  // inside it and written only from the status just read, so a bench
  // player's OUT that races the bench fill moving him up ends with him
  // OUT, and the place he leaves is filled again.
  const dropped = await db.$transaction(async (tx) => {
    await lockSquad(tx, matchId);
    const fresh = (await tx.attendance.findUnique({ where: { matchId_userId: { matchId, userId } } })) ?? attendance;
    const freshConfirmed = fresh.status === "CONFIRMED";
    const late = !!dropOutDeadline && freshConfirmed && playerDrop && isLateDrop(sentAt, dropOutDeadline);
    const note = late ? `after the drop-out deadline (${weekdayTimeLabel("en", dropOutDeadline!)})` : null;
    const { count } = await tx.attendance.updateMany({
      where: { id: fresh.id, status: fresh.status },
      data: { status: "DROPPED", benchByChoice: false },
    });
    if (count === 0) throw new UserFacingError("The squad changed while this drop was being written; nothing was changed");
    await recordAttendanceEvent(
      tx,
      {
        matchId,
        userId,
        orgId: match.activity.orgId,
        fromStatus: fresh.status,
        toStatus: "DROPPED",
        fromPosition: fresh.position,
        toPosition: fresh.position,
      },
      note ? { ...eventContext, note: eventContext.note ? `${eventContext.note}; ${note}` : note } : eventContext,
    );
    return { wasConfirmed: freshConfirmed, lateDrop: late };
  });
  const wasConfirmed = dropped.wasConfirmed;
  const lateDrop = dropped.lateDrop;

  let benchFill: (() => Promise<void>) | undefined;
  // A CONFIRMED player's place opened. In a first-come club the first
  // player on the bench takes it at once and is told by DM (2026-11-17,
  // `bench-fill.ts`; from 2026-04-19 to then the bench was ASKED instead,
  // which left the list at "need 1 more" beside a bench). An
  // organiser-pick club's admins choose. `requestBenchConfirmationOnDrop`
  // decides which.
  if (wasConfirmed) {
    // Re-arm the "squad full" announcement. It dedupes on
    // `<matchId>:squad-locked` (once per match) — but a squad can
    // legitimately go full → drop → re-fill several times in a
    // chaotic week. Without clearing the dedupe, only the FIRST fill
    // ever gets announced and every later re-completion is silent
    // (Kemal 2026-05-19: Enayem completed 14/14 but the group was
    // never told because squad-locked fired days earlier with a
    // different line-up). Deleting it on a confirmed-drop lets the
    // next re-fill announce again.
    await db.sentNotification
      .deleteMany({ where: { key: `${matchId}:squad-locked` } })
      .catch(() => {});
    // Pass the dropped user's id so the bench-prompt knows which team
    // slot is being filled. On 👍 the reaction handler will transfer
    // this user's TeamAssignment to the bench player and announce the
    // swap to the group.
    if (options?.deferBenchFill) benchFill = () => requestBenchConfirmationOnDrop(matchId, userId);
    else await requestBenchConfirmationOnDrop(matchId, userId);
    // Slots have shifted up — queue retroactive react updates so
    // every confirmed player's IN message shows their NEW slot emoji.
    // Idempotent and bounded; bot picks them up on its next 5-min tick.
    await queueSlotEmojiRefresh(matchId);
  }

  // MONTHLY SQUAD (slice 5, 2026-10-06). For a club on "monthly" only: a
  // paid regular who drops is "Paid but can't play", and by the club's
  // credit rule earns a game of credit. Skipped, with no query, for every
  // club on "weekly". Never throws.
  if (match.activity.org?.squadMode === "monthly") {
    const { afterMonthlyAttendanceChange } = await import("./monthly-week");
    await afterMonthlyAttendanceChange(matchId, userId, false);
  }

  // A PARTNER GUEST TAKEN OFF BY THE ASKING CLUB'S ORGANISERS (2026-10-22).
  // Every admin drop comes through here (a group message, the admin group,
  // HQ, a pasted list), with its actor known, so this is the one hook:
  // `tellGuestTakenOffByAdmin` decides whether he is a guest, tells him once
  // and takes him off the ask. Only a live row (a replay drops nothing new).
  // Imported when needed: partner-guest.ts imports this file. Never fails
  // the drop.
  if (eventContext.actorKind === "admin" && (attendance.status === "CONFIRMED" || attendance.status === "BENCH")) {
    try {
      const { tellGuestTakenOffByAdmin } = await import("./partner-guest");
      await tellGuestTakenOffByAdmin({ userId, matchId });
    } catch (err) {
      console.error("[attendance] partner guest check failed:", err instanceof Error ? err.message : "failed");
    }
  }

  // With organiser pick on (slice 2b) and somebody waiting, the late drop
  // is folded into the pick message the admins get next ("Ali dropped out
  // after the deadline."), so they get one message, not two.
  const foldedIntoPick =
    lateDrop &&
    match.activity.org?.benchPickMode === "organiser" &&
    (await db.attendance.count({ where: { matchId, status: "BENCH" } })) > 0;
  if (lateDrop && !foldedIntoPick) {
    await notifyLateDrop({
      orgId: match.activity.orgId,
      matchId,
      userId,
      activityName: match.activity.name,
      matchDate: match.date,
      maxPlayers: match.maxPlayers,
      deadline: dropOutDeadline!,
      sentAt,
      lang: match.activity.org?.language,
    }).catch((err) => console.error("[attendance] late drop-out notice failed:", err));
  }

  return { status: "DROPPED" as const, ...(benchFill ? { benchFill } : {}) };
}

/** R4: one notice to the club's organisers, in the club's language. */
async function notifyLateDrop(p: {
  orgId: string;
  matchId: string;
  userId: string;
  activityName: string;
  matchDate: Date;
  maxPlayers: number;
  deadline: Date;
  sentAt: Date;
  lang: string | null | undefined;
}): Promise<void> {
  // The organisers' label (`organiser-names.ts`), never "?".
  const [names, squad] = await Promise.all([
    loadOrganiserNames(p.orgId, p.lang, [p.userId]),
    loadSquadCount(p.matchId, p.lang),
  ]);
  await sendAdminNotice({
    orgId: p.orgId,
    text: buildLateDropAdminNotice({
      name: names.get(p.userId)?.admin ?? t(p.lang).unnamed,
      activityName: p.activityName,
      whenLabel: dayTimeLabel(p.lang, p.matchDate),
      time: timeLabel(p.sentAt),
      deadline: weekdayTimeLabel(p.lang, p.deadline),
      confirmed: squad.confirmed,
      maxPlayers: p.maxPlayers,
      bench: squad.bench,
      lang: p.lang,
    }),
    now: new Date(),
  });
}

/**
 * Is the person behind this write an owner or admin of the club? For an
 * organiser-pick club only (slice 2b). A replay of a player's own old
 * message after an admin linked their name (`unresolved-link`) is the
 * player's claim, not the admin's, so it is not.
 */
async function isClubAdminActor(event: AttendanceEventContext, orgId: string): Promise<boolean> {
  if (!event.actorUserId || event.cause === "unresolved-link") return false;
  const m = await db.membership.findUnique({
    where: { userId_orgId: { userId: event.actorUserId, orgId } },
    select: { role: true, leftAt: true, guestMatchId: true },
  });
  // A guest is never the club's admin (review of #400, M1).
  return !!m && !m.leftAt && !m.guestMatchId && (m.role === "OWNER" || m.role === "ADMIN");
}

/** A guest place given up (in time or late) and not settled yet, booked
 *  again because he is back on the game (slice L7). Exported for tests. */
export async function rebookGuestPlace(matchId: string, userId: string): Promise<number> {
  const done = await db.guestPlace.updateMany({
    where: { matchId, userId, result: { in: ["withdrawn", "late-cancel"] }, settledAt: null },
    data: { result: "booked", resultAt: null, resultById: null },
  });
  return done.count;
}
