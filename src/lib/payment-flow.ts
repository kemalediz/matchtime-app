/**
 * Payment flow orchestration (2026-06-03) — server-side, no "use server".
 * The bits the bot/webhook call directly (the user-facing server actions
 * live in src/app/actions/payments.ts).
 *
 *   releaseMatchPayments(matchId)  — once the fee is confirmed, DM every
 *     confirmed player a link to /pay/<matchId> and stamp
 *     paymentLinksReleasedAt (gates the chaser).
 *   applyCheckoutEvent(type, session) — webhook handler: applies a
 *     Stripe Checkout event to that player's Attendance. Only a
 *     genuinely-settled payment marks them paid (Pay by Bank settles
 *     asynchronously and can fail after the session completes).
 */

import { db } from "./db";
import { gameNameFor } from "./match-format-title";
import { buildPayLinkUrl } from "./pay-link";
import { PAY_METHOD_SELECT, availablePayMethods, directPayInstructions, gbp, type PayMethod } from "./payments";
import { payCollectorName } from "./direct-payment";
import { sendAdminNotice } from "./admin-channel";
import { t } from "./i18n/t";
import { dayLabel } from "./i18n/dates";
import {
  buildFeeCancelledAck,
  buildFeeConfirmPrompt,
  buildFeeReleasedAck,
  buildPayLinkDm,
} from "./dm-copy";
import { decideCheckoutEvent } from "./payment-outcome";
import { classifyFeeReply, type FeeReplyRead } from "./fee-confirm";
import { contextMatchLabel, loadDmReplyContext, quoteForMatch, type QuotedBotMessage } from "./reply-context";
import { normaliseLang, type Lang } from "./i18n/lang";
import { withOrgAiBudget } from "./ai-budget";
import { MONTHLY_PAYMENT_METHOD, isMonthlyRow, recordPaygFeeDeclined, stagePaygFeeForReply } from "./monthly-week";
import { isFeeWaived } from "./fee-waiver-rules";
import { payLinkAboutKey } from "./pay-link-job-rules";
import { firstGameFreeOnMatch, firstGameFreeUserIds } from "./first-game-free";
import { waiveMatchFee } from "./fee-waiver";
import { FEE_WAIVER_REASON_FIRST_GAME } from "./fee-waiver-rules";
import type Stripe from "stripe";

/** DM each confirmed player (with a phone) a pay link, once. Idempotent
 *  via per-player BotJob dedupe on a stable text marker isn't reliable,
 *  so we gate on paymentLinksReleasedAt: callers set the fee + call this
 *  exactly once. Returns how many links were queued.
 *
 *  AT ONCE, NEVER HELD (Kemal, 8 Dec 2026, replacing the 2026-10-21 quiet
 *  hours hold): the links go out the moment the collector confirms the
 *  amount, at any hour and whatever the club's quiet hours. His reason:
 *  "people forget to pay in the next morning". `sendAfter` is never set.
 *  The send-time owe check (`pay-link-job.ts`) still drops a link to a
 *  player who no longer owes. `opts.now` is the release clock (tests).
 *
 *  FIRST GAME FREE (Kemal, 8 Dec 2026): at a club that gives it
 *  (first-game-free-rules.ts, Sutton FC), a player on his first game there
 *  gets no pay link and no DM at all; his place is stamped free with reason
 *  `first-game-free`, which the chase, /collect and the pay page read. */
export async function releaseMatchPayments(matchId: string, opts: { now?: Date } = {}): Promise<number> {
  return (await releaseMatchPaymentsDetailed(matchId, opts)).queued;
}

/** What a release did: the links queued, and the names of the players
 *  whose first game it made free (the collector's ack names them). */
export interface ReleaseResult {
  queued: number;
  firstGameNames: string[];
}

/** `releaseMatchPayments`, also reporting the first games made free. */
export async function releaseMatchPaymentsDetailed(matchId: string, opts: { now?: Date } = {}): Promise<ReleaseResult> {
  const now = opts.now ?? new Date();
  const match = await db.match.findUnique({
    where: { id: matchId },
    include: {
      activity: {
        select: {
          name: true,
          orgId: true,
          // `language`: the pay links are written in the match's org language.
          // The pay-method switches and the Stripe account: the link names
          // only the ways `availablePayMethods` allows (FNF, 2026-10-16).
          // `paymentInstructions`: the club's own words on paying the
          // collector directly, one line when direct is offered (2026-10-16);
          // `squadMode`: a monthly club's PAYG link stays as it was.
          org: {
            select: {
              paymentHolderId: true,
              openSquad: true,
              language: true,
              paymentInstructions: true,
              squadMode: true,
              ...PAY_METHOD_SELECT,
            },
          },
        },
      },
      attendances: {
        where: { status: "CONFIRMED" },
        include: { user: { select: { id: true, name: true, phoneNumber: true } } },
      },
    },
  });
  if (!match || match.feePerPlayer == null) return { queued: 0, firstGameNames: [] };

  const orgId = match.activity.orgId;
  // The money collector doesn't pay themselves — never DM them a pay link.
  const collectorId = match.activity.org.paymentHolderId;
  const methods = availablePayMethods(match.activity.org);
  const instructions = directPayInstructions(match.activity.org);
  // The collector's name, from the squad when they played, else looked
  // up. A failed lookup only costs the name ("the organiser"), never the
  // pay links.
  const collectorName =
    match.attendances.find((a) => a.user.id === collectorId)?.user.name?.trim() ||
    (await payCollectorName(collectorId).catch(() => null));
  // First game free (Kemal, 8 Dec 2026): who among those who would owe is
  // on his first game here. A failed read costs nobody a link; the
  // send-time check (pay-link-job.ts) asks again before each one goes.
  const owing = match.attendances.filter((a) => a.user.id !== collectorId && !isMonthlyRow(a) && !a.paidAt && !isFeeWaived(a));
  const firstGame = await firstGameFreeUserIds({
    orgId,
    matchId,
    matchDate: match.date,
    userIds: owing.map((a) => a.user.id),
  }).catch((err) => {
    console.error(`[payments] match ${matchId}: first game check failed, links go as usual:`, err instanceof Error ? err.message : "failed");
    return new Set<string>();
  });
  let queued = 0;
  const firstGameNames: string[] = [];
  for (const a of match.attendances) {
    if (a.user.id === collectorId) continue; // collector collects, doesn't pay
    // Monthly squad (slice 5, plan 5.6): a regular's place is paid for by
    // the month, so they never get a per-match pay link. No club on
    // "weekly" has such a row.
    if (isMonthlyRow(a)) continue;
    // Already settled before the links went out: an organiser or the
    // collector marked them paid on /collect/<match> ("Mark received",
    // the FNF stopgap of #299). No pay link; the chase skips paidAt too.
    if (a.paidAt) continue;
    // A free place (fee-waiver.ts): they owe nothing, whenever the fee is
    // set. The chase and the fee headcount skip it on the same column.
    if (isFeeWaived(a)) continue;
    // His first game at a club that gives it: free, and he is sent nothing.
    if (firstGame.has(a.user.id)) {
      await waiveMatchFee({ matchId, userId: a.user.id, byUserId: null, reason: FEE_WAIVER_REASON_FIRST_GAME, now, notify: false }).catch((err) =>
        console.error(`[payments] match ${matchId}: could not stamp ${a.user.id}'s first game free:`, err instanceof Error ? err.message : "failed"),
      );
      const name = a.user.name?.trim();
      if (name) firstGameNames.push(name);
      continue;
    }
    if (!a.user.phoneNumber) continue;
    await db.botJob.create({
      data: {
        orgId,
        kind: "dm",
        phone: a.user.phoneNumber.replace(/^\+/, ""),
        text: buildPayLinkDm({
          playerName: a.user.name,
          activityName: gameNameFor(match.activity.name, match.maxPlayers, match.activity.org.openSquad),
          fee: match.feePerPlayer,
          url: await buildPayLinkUrl(a.user.id, matchId),
          methods,
          collectorName,
          instructions,
          lang: match.activity.org.language,
        }),
        // Who and what it is for, so the scheduler checks again at send
        // time that they still owe (Sutton, 2026-11-17: 8 players marked
        // paid overnight still got the 09:00 link; pay-link-job-rules.ts).
        // `matchId` is left unset on purpose: it would change what a
        // swipe-reply to the link resolves to (reply-context.ts).
        aboutKey: payLinkAboutKey(matchId, a.user.id),
      },
    });
    queued++;
  }
  await db.match.update({
    where: { id: matchId },
    data: { paymentLinksReleasedAt: now },
  });
  return { queued, firstGameNames };
}

/** What `applyCheckoutEvent` did, for logs + tests. */
export type CheckoutApplyResult =
  | { action: "ignored"; reason: string }
  | { action: "marked-paid" }
  | { action: "already-settled" }
  | { action: "awaiting-settlement" }
  | { action: "reversed" }
  | { action: "nothing-to-reverse" };

/**
 * Webhook: apply a Stripe Checkout Session event to the player's
 * attendance. The session carries matchId + userId + quantity in
 * metadata.
 *
 * The decision of WHETHER this event means "paid" is pure and lives in
 * lib/payment-outcome.ts — see the long note there on why
 * `checkout.session.completed` is NOT proof of payment for Pay by Bank.
 *
 * Idempotent + order-independent, because Stripe retries events and can
 * deliver them more than once and out of order:
 *   - marking paid only touches rows that are still unpaid, so a repeat
 *     delivery never re-stamps `paidAt` and never overwrites a payment
 *     the collector already confirmed by hand;
 *   - a reversal only touches a row still carrying THIS session id, so a
 *     stale failure can't un-pay a later, genuine payment.
 */
export async function applyCheckoutEvent(
  eventType: string,
  session: Stripe.Checkout.Session,
): Promise<CheckoutApplyResult> {
  const matchId = session.metadata?.matchId;
  const userId = session.metadata?.userId;
  if (!matchId || !userId) {
    console.warn(`[payments] ${eventType} without matchId/userId metadata`, session.id);
    return { action: "ignored", reason: "no-metadata" };
  }

  const decision = decideCheckoutEvent(eventType, session.payment_status);
  const who = `match ${matchId} user ${userId} session ${session.id}`;

  if (decision === "ignore") return { action: "ignored", reason: eventType };

  if (decision === "reverse-unpaid") {
    // The delayed (bank) debit failed after the fact. Undo the paid mark
    // IF this exact session is the one that set it. No message is sent
    // from here on purpose: the player is now unpaid + not
    // direct-pending, so the existing daily chaser picks them back up
    // (bot-scheduler §pay chase) — no new outbound path, no flood risk.
    const res = await db.attendance.updateMany({
      where: { matchId, userId, stripeSessionId: session.id, paidAt: { not: null } },
      data: { paidAt: null },
    });
    if (res.count > 0) {
      console.warn(`[payments] payment FAILED after completion — un-paid ${who}`);
      return { action: "reversed" };
    }
    console.warn(`[payments] payment failed, nothing to reverse (already unpaid): ${who}`);
    return { action: "nothing-to-reverse" };
  }

  const amount = session.amount_total != null ? session.amount_total / 100 : null;
  const quantity = Number(session.metadata?.quantity ?? "1") || 1;

  if (decision === "await-settlement") {
    // Session finished but the money has NOT landed (Pay by Bank in
    // flight). Record which session we're waiting on so a later
    // async_payment_failed can be attributed to it — but leave paidAt
    // alone: as far as the club is concerned this player still owes.
    await db.attendance.updateMany({
      where: { matchId, userId, paidAt: null },
      data: { stripeSessionId: session.id },
    });
    console.log(
      `[payments] checkout complete but payment_status=${session.payment_status ?? "?"} — NOT marking paid, awaiting settlement: ${who}`,
    );
    return { action: "awaiting-settlement" };
  }

  // decision === "mark-paid"
  const res = await db.attendance.updateMany({
    where: { matchId, userId, paidAt: null },
    data: {
      paidAt: new Date(),
      paymentAmount: amount,
      paymentQuantity: quantity,
      stripeSessionId: session.id,
      directPendingAt: null,
    },
  });
  if (res.count > 0) {
    console.log(`[payments] marked paid: ${who} (£${amount}, x${quantity})`);
    await noticePaidWhileFree(matchId, userId, amount).catch((err) =>
      console.error(`[payments] paid-while-free notice failed: ${who}`, err instanceof Error ? err.message : "failed"),
    );
    return { action: "marked-paid" };
  }
  // Nothing to update: either a duplicate delivery of this same event, or
  // the row was already settled another way (collector marked it
  // received). Never re-stamp — but shout if a DIFFERENT session paid for
  // an already-paid attendance, which would mean a genuine double charge.
  const existing = await db.attendance.findUnique({
    where: { matchId_userId: { matchId, userId } },
    select: { stripeSessionId: true, paidAt: true },
  });
  if (!existing) {
    console.warn(`[payments] paid event for an attendance that no longer exists: ${who}`);
  } else if (existing.paidAt && existing.stripeSessionId !== session.id) {
    console.warn(
      `[payments] POSSIBLE DOUBLE PAYMENT — ${who} but attendance already settled by ${existing.stripeSessionId ?? "another method"}`,
    );
  }
  return { action: "already-settled" };
}

/**
 * Money arrived for a player on a free place (review of #301, item 6): a
 * checkout started before the free place was given settled after it. The
 * row is paid (money moved, paid wins); the organisers are told once, in
 * their admin channel, so the collector can refund it if they want.
 * MatchTime never refunds by itself. Only called on the write that marked
 * the row paid, so a repeat delivery says nothing again.
 */
async function noticePaidWhileFree(matchId: string, userId: string, amount: number | null): Promise<void> {
  const row = await db.attendance.findUnique({
    where: { matchId_userId: { matchId, userId } },
    select: { feeWaivedAt: true },
  });
  if (!row || !isFeeWaived(row)) return;
  const [match, user] = await Promise.all([
    db.match.findUnique({
      where: { id: matchId },
      select: { date: true, activity: { select: { orgId: true, org: { select: { language: true } } } } },
    }),
    db.user.findUnique({ where: { id: userId }, select: { name: true } }),
  ]);
  if (!match) return;
  const lang = match.activity.org.language;
  console.warn(`[payments] money arrived for a free place: match ${matchId} user ${userId}`);
  await sendAdminNotice({
    orgId: match.activity.orgId,
    text: t(lang).admin_fee_paid_while_free({
      name: user?.name ?? "A player",
      amount: amount != null ? gbp(amount) : "",
      day: dayLabel(lang, match.date),
    }),
  });
}

// ─── Collector chat fee-capture (2026-06-04) ──────────────────────────
//   After a match MatchTime asks the money collector
//   (Organisation.paymentHolderId) for the per-player fee; his answer is
//   echoed back as a confirm step, and on his yes the per-player pay links
//   go out. Every reply is READ BY THE MODEL (`fee-confirm.ts`, 2026-10-30:
//   no word lists, no amount regex); code acts only on facts. All gated
//   on paymentCollectionEnabled so non-paying orgs are untouched.

/** Window after a match within which the collector's "how much?" reply is
 *  attributed to it. Long enough to cover "I'll sort it tonight". */
const FEE_CAPTURE_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;

/** Find the single most relevant match for which `userId` (a money
 *  collector) might be setting/confirming a fee: a recently-played match
 *  in a payment-collecting org they collect for, not yet released.
 *  Prefers one already awaiting confirmation. */
async function findCollectorPendingMatch(
  userId: string,
  quoted?: QuotedBotMessage | null,
) {
  const orgs = await db.organisation.findMany({
    where: { paymentHolderId: userId, paymentCollectionEnabled: true },
    select: { id: true },
  });
  if (orgs.length === 0) return null;
  const orgIds = orgs.map((o) => o.id);

  const where = {
    activity: { orgId: { in: orgIds } },
    isHistorical: false,
    status: { not: "CANCELLED" as const },
    paymentLinksReleasedAt: null,
    date: { gte: new Date(Date.now() - FEE_CAPTURE_WINDOW_MS), lte: new Date() },
    OR: [{ feePendingConfirm: { not: null } }, { feePerPlayer: null }],
  };
  const include = {
    activity: {
      select: { name: true, orgId: true, org: { select: { language: true, openSquad: true, ...PAY_METHOD_SELECT } } },
    },
  };
  // A swipe-reply to a message about one match acts on THAT match, when it
  // is still one this collector may set or confirm a fee for (quoted-reply
  // context S3; the rule payment-claim and the tentative follow-up follow,
  // review of #336).
  if (quoted?.matchId) {
    const quotedMatch = await db.match.findFirst({ where: { ...where, id: quoted.matchId }, include });
    if (quotedMatch) return quotedMatch;
    // A message we KNOW (one of our sends to him) about a match with
    // nothing to set or release: the reply answers that, so it is never
    // read as a yes to ANOTHER match's fee (review of #339, H1). Only a
    // quote known from the Pi's word alone (no key) falls back.
    if (quoted.key) return null;
  }
  // The NEWEST match awaiting his yes (review of #339, H3: this used to
  // order by the amount, so an older £10 beat a newer £8); else the newest
  // with no fee yet.
  return (
    (await db.match.findFirst({ where: { ...where, feePendingConfirm: { not: null } }, orderBy: { date: "desc" }, include })) ??
    (await db.match.findFirst({ where: { ...where, feePerPlayer: null }, orderBy: { date: "desc" }, include }))
  );
}

export interface CollectorReplyResult {
  /** Text MatchTime should DM back to the collector. */
  reply: string;
  /** Number of pay links released (set when the fee was just confirmed). */
  released?: number;
  /** The match the reply was about, and its club: the ack is queued under
   *  that club (review of #339), and a staged question is tagged with the
   *  match so a swipe-reply to it resolves to it. */
  matchId?: string;
  orgId?: string;
  /** The reply is the confirm question (an amount was staged). */
  asked?: boolean;
}

/** The one match this collector might be setting or confirming a fee
 *  for, reduced to the three fields the decision actually uses. */
export interface CollectorPendingMatch {
  id: string;
  name: string;
  /** An amount awaiting a yes/no. NULL means nothing has been proposed,
   *  and a "yes" is therefore meaningless. */
  feePendingConfirm: number | null;
  /** The match's org language (`Organisation.language`): the replies are
   *  written in it. English when absent. */
  lang?: Lang;
  /** The match's club and kickoff: the ack's club and its date. Absent in
   *  a test double. */
  orgId?: string;
  date?: Date;
  /** `availablePayMethods(org)`: the "links sent" ack names only these.
   *  The database wiring always sets it; absent (a test double) reads as
   *  all three, the ack as it was before 2026-10-16. */
  payMethods?: PayMethod[];
}

/**
 * Every piece of I/O the collector fee flow performs, injected — the
 * shape `dm-intent.ts` uses, and for the same reason: a write path that
 * can only be exercised against a live database is a write path nobody
 * tests, and this one charges a real club.
 */
export interface CollectorFeeDeps {
  /** A recently-played, unreleased match in an org this sender collects
   *  for. Null means "not ours" and nothing below runs. */
  pendingMatch: () => Promise<CollectorPendingMatch | null>;
  /** Confirmed squad MINUS the collector — they collect the pot, they
   *  do not pay into it. */
  headcount: (matchId: string) => Promise<number>;
  /** Players on a free place (fee-waiver.ts), already left out of
   *  `headcount`; the confirm says how many. Absent means none. */
  freeCount?: (matchId: string) => Promise<number>;
  /** The model's reading of the reply (`classifyFeeReply`), told what
   *  is waiting (`pending`, or null: MatchTime asked how much). Asked only
   *  once the facts above say a question is open. A throw is `neither`. */
  judge: (text: string, ask: { pending: number | null; matchName: string; lang: Lang }) => Promise<FeeReplyRead>;
  /** ⚠️ THE MONEY. Sets the fee and DMs a pay link to the whole
   *  confirmed squad. Returns how many went out, or null when another reply
   *  already released this match (a second "yes", a Pi redelivery): then
   *  nothing is sent and nothing is acked. */
  release: (matchId: string, amount: number) => Promise<number | ReleaseResult | null>;
  /** Monthly squad (slice 5): his yes to a PAYG fee question whose amount
   *  was never staged (its ack was lost). Stages the PAYG price when
   *  `mayStagePaygFeeOnReply` allows it and returns it, else null. Absent
   *  (a weekly club's test double): null. */
  stageAskedFee?: (matchId: string) => Promise<number | null>;
  /** Clears the pending amount. Sends nothing to anybody. */
  cancel: (matchId: string) => Promise<void>;
  /** Stages an amount for confirmation. Sends nothing to anybody. False
   *  when it was not staged (the links went out meanwhile): then no
   *  confirm prompt is sent. */
  stage: (matchId: string, perPlayer: number) => Promise<boolean | void>;
  /** The clock `release` uses, so the ack names the hold the links got.
   *  Absent: the real one. */
  now?: () => Date;
}

/** Two amounts are the same fee to the penny. */
function sameFee(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}

/**
 * The collector fee flow, as a pure function of its callbacks. The MODEL
 * reads his words; CODE decides on facts, in this order:
 *
 *   1. IS THERE A MATCH HE COLLECTS FOR? (`pendingMatch`: he is the club's
 *      money collector, the match is recent and its links are not out.)
 *      No → null, and the model is never asked.
 *      `findCollectorPendingMatch` also requires the match to be played,
 *      within the window, and with no price set yet (an amount may be
 *      waiting for his yes). An amount typed before the fee ask went out
 *      (quiet hours, the end-of-match flow off) is read too, and only ever
 *      staged (review of #470).
 *   2. WHAT DOES HE SAY? One model call (`judge`), failing closed to
 *      `neither`.
 *   3. THE ACT, from the reading and the facts:
 *      - "yes" releases ONLY the amount waiting. A yes naming a different
 *        amount releases nothing: that amount is staged and asked again.
 *        A yes with nothing waiting releases nothing (a monthly PAYG
 *        question whose amount was never staged aside: `stageAskedFee`).
 *      - "no" clears the waiting amount; with nothing waiting it is nothing.
 *      - "amount" is STAGED and repeated back for a separate yes. A total
 *        is split across the players who pay; with nobody to charge it is
 *        nothing.
 *      - "neither" (and every failure) is nothing.
 *
 * A null return means "not a fee interaction"; the caller falls through
 * to the handlers below it, exactly as it always has.
 */
export async function runCollectorFeeReply(
  text: string,
  deps: CollectorFeeDeps,
): Promise<CollectorReplyResult | null> {
  const match = await deps.pendingMatch();
  if (!match) return null;
  const pending = match.feePendingConfirm;

  const lang: Lang = match.lang ?? "en";
  let read: FeeReplyRead;
  try {
    read = await deps.judge(text, { pending, matchName: match.name, lang });
  } catch (err) {
    // FAIL CLOSED. `classifyFeeReply` already swallows its own failures;
    // this covers a caller that wires in something else.
    console.error("[fee-confirm] judge threw; treating the reply as `neither`:", err);
    return null;
  }
  console.info(
    `[fee-confirm] verdict match=${match.id} pending=${pending ?? "none"} intent=${read.intent} ` +
      `amount=${read.amount ?? "-"} amountIs=${read.amountIs ?? "-"} confidence=${read.confidence.toFixed(2)}`,
  );
  if (read.intent === "neither") return null;

  const headcount = await deps.headcount(match.id);
  const freeCount = deps.freeCount ? await deps.freeCount(match.id) : 0;
  const about = { matchId: match.id, ...(match.orgId ? { orgId: match.orgId } : {}) };

  /** The per-player fee his stated amount means, or null when it cannot
   *  be one (a total with nobody to charge). */
  const perPlayerOf = (r: FeeReplyRead): number | null => {
    if (r.amount == null || r.amountIs == null) return null;
    if (r.amountIs === "each") return r.amount;
    if (headcount <= 0) return null;
    return Math.round((r.amount / headcount) * 100) / 100;
  };

  const releaseNow = async (amount: number): Promise<CollectorReplyResult | null> => {
    const result = await deps.release(match.id, amount);
    // Another reply got there first: say nothing, send nothing more.
    if (result === null) return null;
    const released = typeof result === "number" ? result : result.queued;
    const firstGameNames = typeof result === "number" ? [] : result.firstGameNames;
    const methods = match.payMethods ?? ["pay_by_bank", "card", "direct"];
    const matchWhen = match.date ? dayLabel(lang, match.date) : null;
    return {
      ...about,
      released,
      reply: buildFeeReleasedAck({ released, fee: amount, matchName: match.name, matchWhen, methods, firstGameNames, lang }),
    };
  };
  const cancelNow = async (): Promise<CollectorReplyResult> => {
    await deps.cancel(match.id);
    return { ...about, reply: buildFeeCancelledAck(lang) };
  };
  const stageNow = async (r: FeeReplyRead): Promise<CollectorReplyResult | null> => {
    const perPlayer = perPlayerOf(r);
    if (perPlayer == null || perPlayer <= 0) return null;
    if ((await deps.stage(match.id, perPlayer)) === false) return null;
    return {
      ...about,
      asked: true,
      reply: buildFeeConfirmPrompt({
        perPlayer,
        headcount,
        matchName: match.name,
        wasTotal: r.amountIs === "total",
        freeCount,
        lang,
      }),
    };
  };

  switch (read.intent) {
    case "no":
      return pending != null ? cancelNow() : null;
    case "amount":
      return stageNow(read);
    case "yes": {
      // He named an amount: only the one waiting releases. Any other is a
      // new fee, staged and asked again (never charged off this message).
      if (read.amount != null) {
        const stated = perPlayerOf(read);
        if (pending != null && stated != null && sameFee(stated, pending)) return releaseNow(pending);
        return stageNow(read);
      }
      if (pending != null) return releaseNow(pending);
      const asked = deps.stageAskedFee ? await deps.stageAskedFee(match.id) : null;
      return asked != null ? releaseNow(asked) : null;
    }
  }
}

/**
 * Handle a DM from a money collector that may be setting or confirming a
 * per-match fee. Returns null when the message isn't a fee
 * interaction (caller then falls through to survey / Q&A handling).
 *
 * This is the DATABASE WIRING for `runCollectorFeeReply` and nothing
 * else: the decision lives there so it can be tested without one.
 */
export async function handleCollectorFeeReply(
  userId: string,
  text: string,
  opts: {
    /** The MatchTime message this DM swipe-replies to, resolved once by
     *  the route (`resolveQuotedBotMessage`), or null. */
    quoted?: QuotedBotMessage | null;
    /** Where DMs to the collector are queued (digits, no "+"): the chat
     *  context's recent messages are read by it. */
    phone?: string | null;
    /** The release clock (the e2e suite's `x-test-now`
     *  under MT_TEST_MODE). Absent: the real one. */
    now?: Date;
  } = {},
): Promise<CollectorReplyResult | null> {
  // The club the fee is for pays for reading the reply (the daily AI cap,
  // lib/ai-budget.ts). Known once the pending match is found, which
  // `runCollectorFeeReply` does before it ever asks the model.
  let feeOrgId: string | null = null;
  // The match the reply is about, for the model's chat context.
  let feeMatch: { id: string; date: Date } | null = null;
  // One clock for the release and its ack, so the ack names the hold the
  // links actually got.
  const now = opts.now ?? new Date();
  // Read once per reply: the headcount and the free count come together.
  const counts = new Map<string, Promise<{ headcount: number; freeCount: number }>>();
  const countsFor = (matchId: string) => {
    if (!counts.has(matchId)) counts.set(matchId, collectorFeeCounts(matchId, userId));
    return counts.get(matchId)!;
  };
  return runCollectorFeeReply(text, {
    now: () => now,
    pendingMatch: async () => {
      const m = await findCollectorPendingMatch(userId, opts.quoted);
      feeOrgId = m?.activity.orgId ?? null;
      feeMatch = m ? { id: m.id, date: m.date } : null;
      if (!m) return null;
      return {
        id: m.id,
        name: gameNameFor(m.activity.name, m.maxPlayers, m.activity.org.openSquad),
        feePendingConfirm: m.feePendingConfirm,
        orgId: m.activity.orgId,
        date: m.date,
        lang: normaliseLang(m.activity.org.language),
        payMethods: availablePayMethods(m.activity.org),
      };
    },
    // Monthly squad (slice 5): the collector was asked "£8 each, yes?"
    // but the amount was never staged (the Pi's ack was lost, or carried
    // no message id). The model read his reply as a yes, so the PAYG price
    // is staged now and released, instead of being dropped. Null for every
    // weekly club. Only right after the question, with no other DM from
    // MatchTime in between, never after a "no" and never for a question
    // known not to have sent (`mayStagePaygFeeOnReply`).
    stageAskedFee: (matchId) =>
      stagePaygFeeForReply({ matchId, collectorUserId: userId, reply: "yes" }).catch(() => null),
    // Monthly squad (slice 5): a regular's row is paid for by the month
    // and is not part of the per-match headcount. No club on "weekly" has
    // such a row, so its count is what it always was. A free place
    // (2026-10-16) is not either: neither counted nor part of a total's
    // split, and the confirm says how many were left out. A free place
    // that was paid anyway (money moved) still counts.
    // A first game made free (Kemal, 8 Dec 2026) is left out the same way,
    // before release stamps it (`collectorFeeCounts`).
    headcount: async (matchId) => (await countsFor(matchId)).headcount,
    freeCount: async (matchId) => (await countsFor(matchId)).freeCount,
    judge: async (reply, ask) => {
      // What MatchTime said to them: the quote, read only when it is about
      // this match (`quoteForMatch`), or else the recent messages, among
      // which the fee question itself normally is the newest.
      const fm = feeMatch as { id: string; date: Date } | null;
      const replyContext = fm
        ? await loadDmReplyContext(db, { userId, phone: opts.phone ?? null, quoted: quoteForMatch(opts.quoted, fm.id) })
        : null;
      const ctx = {
        pending: ask.pending,
        matchName: fm ? contextMatchLabel(ask.matchName, fm.date) : ask.matchName,
        lang: ask.lang,
        replyContext,
      };
      return feeOrgId ? withOrgAiBudget(feeOrgId, () => classifyFeeReply(reply, ctx)) : classifyFeeReply(reply, ctx);
    },
    release: (matchId, amount) => claimAndReleaseFeeDetailed(userId, matchId, amount, now),
    cancel: async (matchId) => {
      await db.match.update({ where: { id: matchId }, data: { feePendingConfirm: null } });
      // Monthly squad: the "no" is remembered, so the PAYG price is never
      // staged again for this match. Nothing for a weekly club.
      await recordPaygFeeDeclined(matchId).catch((err) => console.error("[fee-confirm] recording the decline failed:", err));
    },
    stage: (matchId, perPlayer) => stageFee(userId, matchId, perPlayer),
  });
}

/**
 * Stage an amount for the collector's yes, only while the links have not
 * gone out (review of #470): a "make it £10" read while a yes released the
 * links must never send a "reply ✅" prompt for a released match. True
 * when staged.
 */
export async function stageFee(userId: string, matchId: string, perPlayer: number): Promise<boolean> {
  const res = await db.match.updateMany({
    where: { id: matchId, paymentLinksReleasedAt: null },
    data: { feePendingConfirm: perPlayer, feeSetByUserId: userId },
  });
  return res.count > 0;
}

/**
 * ⚠️ THE MONEY: set the fee and DM the squad their pay links, once.
 *
 * COMPARE-AND-SET (review of #339, tightened in review of #470): the fee
 * and the release stamp are written together, only while the links have
 * not gone out AND the amount waiting is still the one this yes read. Two
 * quick "yes"es, a typed yes and a ✅ reaction, or a Pi redelivery: only
 * the first claims the match. A yes read at £8 while "make it £10" (or a
 * "no") was being written releases nothing. Null when nothing was claimed.
 */
/**
 * The numbers the collector's fee confirm and a total's split read: the
 * players who pay (`headcount`) and those left out on a free place
 * (`freeCount`). Not the collector (`collectorUserId`), not a monthly
 * regular. A free place does not count unless it was paid anyway (money
 * moved). A newcomer's first game at a club that gives it free (Kemal,
 * 8 Dec 2026) is left out too, although its free place is only stamped at
 * release, so nobody's share of a total comes out wrong. A failed first
 * game read leaves the counts as they were before it.
 */
export async function collectorFeeCounts(matchId: string, collectorUserId: string): Promise<{ headcount: number; freeCount: number }> {
  const [headcount, freeCount, firstGame] = await Promise.all([
    db.attendance.count({
      where: {
        matchId,
        status: "CONFIRMED",
        userId: { not: collectorUserId },
        AND: [
          { OR: [{ paymentMethod: null }, { paymentMethod: { not: MONTHLY_PAYMENT_METHOD } }] },
          { OR: [{ feeWaivedAt: null }, { paidAt: { not: null } }] },
        ],
      },
    }),
    db.attendance.count({
      where: {
        matchId,
        status: "CONFIRMED",
        userId: { not: collectorUserId },
        feeWaivedAt: { not: null },
        paidAt: null,
        OR: [{ paymentMethod: null }, { paymentMethod: { not: MONTHLY_PAYMENT_METHOD } }],
      },
    }),
    firstGameFreeOnMatch(matchId, collectorUserId).catch((err) => {
      console.error(`[payments] match ${matchId}: first game check failed, the split counts everyone:`, err instanceof Error ? err.message : "failed");
      return new Set<string>();
    }),
  ]);
  return { headcount: Math.max(0, headcount - firstGame.size), freeCount: freeCount + firstGame.size };
}

export async function claimAndReleaseFee(userId: string, matchId: string, amount: number, now: Date = new Date()): Promise<number | null> {
  return (await claimAndReleaseFeeDetailed(userId, matchId, amount, now))?.queued ?? null;
}

/** `claimAndReleaseFee`, also reporting the first games made free. */
export async function claimAndReleaseFeeDetailed(
  userId: string,
  matchId: string,
  amount: number,
  now: Date = new Date(),
): Promise<ReleaseResult | null> {
  const claimed = await db.match.updateMany({
    where: { id: matchId, paymentLinksReleasedAt: null, feePendingConfirm: amount },
    data: {
      feePerPlayer: amount,
      feePendingConfirm: null,
      feeSetByUserId: userId,
      feeSetAt: new Date(),
      paymentLinksReleasedAt: new Date(),
    },
  });
  if (claimed.count === 0) return null;
  // `now`: the release clock (the e2e suite's `x-test-now`).
  return releaseMatchPaymentsDetailed(matchId, { now });
}

/**
 * The collector's ✅ or 👍 REACTION on a fee question for `matchId`
 * (Sutton FC, 2026-10-21): the same as typing "yes" to it. `askKey` is the
 * key of the message reacted to: `<matchId>:fee-confirm` for the prompt a
 * typed amount queued, `<matchId>:fee-ask[:again]` for the monthly-squad
 * PAYG question the scheduler sent.
 *
 * `src/lib/fee-confirm-reaction.ts` has already joined the reaction to
 * that message by its id and checked it is the latest fee question, sent
 * to this collector. Here the match must still be one this user collects
 * for, unreleased and inside the fee window (the scope a typed swipe-reply
 * to the question gets). Then the typed yes's own steps: the monthly
 * staging rules (`stagePaygFeeForReply`, exactly as `handleCollectorFeeReply`
 * runs them for an explicit yes) may stage the PAYG price when nothing is
 * pending yet; an amount must then await his yes; then the typed yes's
 * release and ack. Null when there is nothing to confirm, or another yes
 * already released it: nothing is sent.
 */
export async function confirmCollectorFeeByReaction(
  userId: string,
  matchId: string,
  askKey: string,
  /** `now`: the release clock (tests). Absent: the real one. */
  opts: { now?: Date } = {},
): Promise<CollectorReplyResult | null> {
  const now = opts.now ?? new Date();
  // A known message about this match (key set): no fallback to another
  // match when this one is not open.
  const m = await findCollectorPendingMatch(userId, {
    key: askKey,
    sentAt: null,
    text: null,
    topic: "feeQuestion",
    matchId,
  });
  if (!m || m.id !== matchId) return null;
  let pending = m.feePendingConfirm;
  if (pending == null && m.feePerPlayer == null) {
    pending = await stagePaygFeeForReply({ matchId: m.id, collectorUserId: userId, reply: "yes" }).catch(() => null);
  }
  if (pending == null) return null;
  const amount = pending;
  const result = await claimAndReleaseFeeDetailed(userId, m.id, amount, now);
  if (result === null) return null;
  const released = result.queued;
  const lang = normaliseLang(m.activity.org.language);
  return {
    matchId: m.id,
    orgId: m.activity.orgId,
    released,
    reply: buildFeeReleasedAck({
      released,
      fee: amount,
      matchName: gameNameFor(m.activity.name, m.maxPlayers, m.activity.org.openSquad),
      matchWhen: dayLabel(lang, m.date),
      methods: availablePayMethods(m.activity.org),
      firstGameNames: result.firstGameNames,
      lang,
    }),
  };
}
