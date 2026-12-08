/**
 * The bot polls this endpoint every ~30s per group. We compute every
 * WhatsApp message that's due right now, CLAIM each one atomically, and
 * return only the claimed instructions for the bot to execute.
 *
 * ── Claim-on-dispatch (2026-07-19 duplicate-send incident) ────────────
 * This endpoint used to just return the due list; the SentNotification
 * row was written later, when the bot ACKed — i.e. AFTER it had composed
 * the text via an LLM and sent it over WhatsApp. When duplicate bot
 * processes existed on the Pi (orphans outside systemd's cgroup, all
 * logged into the same WhatsApp account, all polling), every one of them
 * received the SAME instruction inside that window and every one sent it.
 * A group got 30+ copies of one roster post; all the ACKs upserted into a
 * single row, so the database looked perfectly healthy.
 *
 * Now the row is created HERE, at hand-off, using the existing @unique
 * constraint on SentNotification.key as the arbiter: the first writer
 * wins, concurrent claimants get P2002 and skip the instruction. ACK is
 * demoted to an idempotent update.
 *
 * TRADE-OFF — delivery is now AT-MOST-ONCE. If a bot claims a message and
 * dies before sending it, that message is lost; nothing re-emits it. That
 * is deliberate: a missed roster post is dramatically better than 30
 * duplicates, and the next cycle's post covers the gap. The one exception
 * is DMs the bot's rate limiter deliberately holds back — the bot
 * RELEASES those claims (POST /api/whatsapp/ack with `release: true`) so
 * they are re-emitted next tick, preserving the existing pacing
 * behaviour. Full reasoning in src/lib/dispatch-claim.ts.
 *
 * ── Outbound guards (2026-08-31) ──────────────────────────────────────
 * The blunt "10 group messages per hour" cap added the day after the
 * incident was the wrong shape: it gagged the bot exactly when a match
 * day got busy and every suppressed message was legitimate. It is
 * replaced by a REPETITION guard (the same text to the same group more
 * than MAX_IDENTICAL_GROUP_MESSAGES times inside REPETITION_WINDOW_MS is
 * always a bug) plus a raised sanity ceiling of 40/hour. DMs are gated by
 * neither. Both are best-effort: if the guard's own queries fail we allow
 * the send, because a broken guard must never silence a customer's group.
 *
 * ── Platform DM bridge (self-join slice 3, 2026-09-29) ────────────────
 * Sign-up codes moved off BotJob onto PlatformJob, which a Pi built with
 * slice 3 polls at /api/whatsapp/platform-jobs. A Pi built before it does
 * not, and the server ships on merge while the Pi is deployed by hand. So
 * when a poll arrives WITHOUT the `x-mt-platform-jobs: 1` header, a couple
 * of due platform DMs ride along here as ordinary `dm` instructions keyed
 * `platform-<id>`, claimed on the PlatformJob row (not SentNotification),
 * first in the list so the Pi's DM pacing serves a waiting sign-up first.
 * A new Pi sends the header and gets none. See src/lib/platform-jobs.ts.
 *
 * ── Cap 8: DMs from a new self-join club (slice 7, 2026-09-29) ─────────
 * A club approved through self-join sends its members at most
 * NEW_CLUB_MEMBER_DMS_PER_DAY (20) DMs per London day for its first 28
 * days from its first day: the day it went live out of the setup hold,
 * else its approval (for a club that was never held the two are the same
 * moment). DMs over the allowance are simply not claimed, so
 * they come back on a later poll (tomorrow, once today's are spent). Group
 * posts are untouched. A club that predates self-join (Sutton FC) has a
 * NULL `approvedAt` and is never capped. Fails open, like the guards above.
 *
 * ── Analysis before a group post (Sutton FC, 2026-11-29) ──────────────
 * Every post here is composed from the rows as they are at this poll, but
 * the Pi buffers a group's messages for up to 10 minutes before they are
 * analysed. A Pi that sends `x-mt-analysis-pending: <n>` with n above zero
 * gets no players' group post on this poll (held after the outbound
 * guards, none claimed) and `analysisFirst: true`; it flushes the group and
 * polls again. See src/lib/analysis-hold.ts.
 */
import { NextResponse } from "next/server";
import { poolEnvForApiRequest } from "@/lib/pool/switch-env";
import { db } from "@/lib/db";
import { computeDuePosts, sweepExpiredBenchConfirmations, type DueInstruction } from "@/lib/bot-scheduler";
import { sweepBenchFill } from "@/lib/bench-fill";
import { badgeLedgerOf, claimBadgePost, withoutServerBookkeeping } from "@/lib/badge-announcement-scheduler";
import { momAnnouncedResultOf } from "@/lib/mom-announce-rules";
import type { Prisma } from "@/generated/prisma/client";
import { recordScheduledHqQuestion } from "@/lib/admin-group-log";
import { ROSTER_SHOWN_KIND, rosterShownKey } from "@/lib/roster-shown";
import { GUEST_TEAMS_SHOWN_KIND, teamsShownMarkOf } from "@/lib/guest-matchday-rules";
import { bridgePlatformDmsForLegacyPi } from "@/lib/platform-jobs";
import { clubPostsWhere } from "@/lib/club-posting";
import { sendDueUnpaidLists } from "@/lib/unpaid-list";
import { sweepOrganiserPicks } from "@/lib/organiser-pick";
import { piSendsQuotedIds } from "@/lib/quoted-message";
import { sweepPartnerAsks } from "@/lib/partner-ask";
import { recordWeekListShown, sweepMonthlyWeeks } from "@/lib/monthly-week";
import { sweepMonthSignups } from "@/lib/month-signup";
import { sweepMonthPayments } from "@/lib/month-payment";
import { sweepMonthClose } from "@/lib/month-close";
import { holdDmsOverAllowance, newClubDmCap } from "@/lib/club-decision-rules";
import { londonMidnight } from "@/lib/club-connect-rules";
import { ANALYSIS_PENDING_HEADER, analysisHold, parseAnalysisPending } from "@/lib/analysis-hold";
import { countOrgDmsSince } from "@/lib/org-dm-count";
import { PI_CAPS_HEADER, parsePiCaps } from "@/lib/admin-channel-rules";
import { BOTJOB_PRIORITY_DEFAULT, dmReplyPriorityEnabledForApiRequest } from "@/lib/dm-reply-priority";
import {
  CIRCUIT_BREAKER_WINDOW_MS,
  GROUP_DIRECTED_KINDS,
  MAX_IDENTICAL_GROUP_MESSAGES,
  OUTBOUND_TEXT_LOG_KIND,
  REPETITION_WINDOW_MS,
  claimTextOf,
  outboundTextLogKey,
  outboundTextLogPrefix,
  parseOutboundTextLogKey,
  selectDispatchable,
  type Claimable,
  type RecentOutboundText,
} from "@/lib/dispatch-claim";

/**
 * How many group-directed messages this org has already sent inside the
 * circuit-breaker window.
 *
 * Attribution has to cover every key class this org can emit:
 *   - `<matchId>:…`  → joined via match.activity.orgId
 *   - `org-<orgId>:…` → key prefix
 *   - `botjob-<id>`   → BotJob rows carry orgId; resolve ids then match
 *                       by key (these rows are written with matchId NULL
 *                       and a non-`org-` key, so neither of the other two
 *                       predicates would ever see them).
 * `retro-react-<id>` is an update-reaction (not group-directed) so it
 * never counts against the group budget. Neither do `outbound-text-log`
 * ledger rows — that kind is deliberately absent from
 * GROUP_DIRECTED_KINDS.
 */
async function countRecentGroupSends(orgId: string, since: Date): Promise<number> {
  const orgBotJobs = await db.botJob.findMany({
    where: { orgId, createdAt: { gte: new Date(since.getTime() - CIRCUIT_BREAKER_WINDOW_MS) } },
    select: { id: true },
    take: 500,
  });
  const botJobKeys = orgBotJobs.map((j) => `botjob-${j.id}`);

  return db.sentNotification.count({
    where: {
      createdAt: { gte: since },
      kind: { in: [...GROUP_DIRECTED_KINDS] },
      OR: [
        { match: { activity: { orgId } } },
        { key: { startsWith: `org-${orgId}:` } },
        ...(botJobKeys.length ? [{ key: { in: botJobKeys } }] : []),
      ],
    },
  });
}

/**
 * The group texts this org has sent inside the repetition window.
 *
 * Sourced from the `outbound-text-log` ledger rows this route writes
 * itself (see src/lib/dispatch-claim.ts for why the hash lives in the
 * SentNotification key rather than a new column — no migration). Filtered
 * on the indexed `kind` first, so this is a handful of rows even on a
 * busy day.
 *
 * FAILS OPEN. If this query throws we return no history, the repetition
 * guard sees only within-batch repeats, and the message still goes out.
 * A guard that can silence a customer's group when the database hiccups
 * would be worse than the bug it is guarding against.
 */
async function fetchRecentGroupTexts(orgId: string, now: Date): Promise<RecentOutboundText[]> {
  try {
    const rows = await db.sentNotification.findMany({
      where: {
        kind: OUTBOUND_TEXT_LOG_KIND,
        createdAt: { gte: new Date(now.getTime() - REPETITION_WINDOW_MS) },
        key: { startsWith: outboundTextLogPrefix(orgId) },
      },
      select: { key: true, createdAt: true },
      take: 500,
    });
    const out: RecentOutboundText[] = [];
    for (const row of rows) {
      const parsed = parseOutboundTextLogKey(row.key);
      if (parsed && parsed.orgId === orgId) out.push({ hash: parsed.hash, at: row.createdAt });
    }
    return out;
  } catch (err) {
    console.error(
      `[due-posts] org ${orgId}: could not read the outbound text log — repetition guard ` +
        `degraded to within-batch only for this poll.`,
      err,
    );
    return [];
  }
}

/**
 * The keys of the DM instructions that are conversational replies: BotJob
 * DMs (`botjob-<id>`) queued with priority 1 (src/lib/dm-reply-priority.ts).
 * Read only with DM_REPLY_PRIORITY_ENABLED on and the new-club cap in play.
 */
async function replyDmKeys(instructions: DueInstruction[]): Promise<Set<string>> {
  const ids = instructions.flatMap((i) => (i.kind === "dm" && i.key.startsWith("botjob-") ? [i.key.slice(7)] : []));
  if (ids.length === 0) return new Set();
  const rows = await db.botJob.findMany({
    where: { id: { in: ids }, kind: "dm", priority: { gt: BOTJOB_PRIORITY_DEFAULT } },
    select: { id: true },
  });
  return new Set(rows.map((r) => `botjob-${r.id}`));
}

/** Server-side bookkeeping never reaches the Pi: the badges ledger and
 *  the roster-shown marker, on any kind (badge-announcement-scheduler.ts),
 *  and an HQ post's question ref (L10, `hqQuestionOf`). */
function withoutBadgeLedger(instr: DueInstruction): DueInstruction {
  const out = withoutServerBookkeeping(instr);
  if (!("hqAskRef" in out)) return out;
  const rest = { ...out } as DueInstruction & { hqAskRef?: unknown };
  delete rest.hqAskRef;
  return rest;
}

/**
 * A scheduled HQ post that asks the organisers something (L10: the
 * short-squad notice's MatchTime player pool line) is logged as
 * MatchTime's question once it is claimed, so the safe-YES rule knows a
 * YES next, or one quoting it, is about it. Best effort.
 */
async function recordHqQuestion(orgId: string, instr: Claimable, now: Date): Promise<void> {
  const ask = instr as { kind?: unknown; hqAskRef?: unknown; text?: unknown };
  if (ask.kind !== "admin-group-message" || typeof ask.hqAskRef !== "string" || typeof ask.text !== "string") return;
  await recordScheduledHqQuestion({ orgId, key: instr.key, askRef: ask.hqAskRef, text: ask.text, now });
}

/**
 * A Man of the Match post's result, stored as the group is shown it (Kemal,
 * 2026-11-16, src/lib/mom-announce-rules.ts), once its claim is won: the
 * same tally the scheduler built the words from, in this same request. Only
 * the poller that won the claim gets here, so a lost race records nothing.
 * BEST EFFORT, after the claim: a failure (the table not migrated yet) is
 * logged and the post still goes out; the answer then names nobody for
 * that result (the post has it). A re-claimed key (an operator cleared it to re-post)
 * replaces the record, so it always holds the latest post.
 */
async function recordMomResult(instr: Claimable, now: Date): Promise<void> {
  const result = momAnnouncedResultOf(instr);
  const matchId = instr.matchId;
  if (!result || !matchId || !instr.key.endsWith(":mom-announcement")) return;
  const json = result as unknown as Prisma.InputJsonValue;
  try {
    await db.moMAnnouncement.upsert({
      where: { matchId },
      create: { matchId, result: json, announcedAt: now },
      update: { result: json, announcedAt: now },
    });
  } catch (err) {
    console.error(`[due-posts] MoM result not recorded for match ${matchId} (the post still goes out):`, err);
  }
}

/**
 * A scheduled post that carries the squad roster leaves a marker, so the
 * next one does not list the same squad again inside three hours
 * (`src/lib/roster-shown.ts`, 2026-10-06). Written once the post is
 * claimed, i.e. when it is really going out. Best effort: a failure here
 * costs a repeated roster at worst, never the post.
 */
async function recordRosterShown(instr: Claimable, now: Date): Promise<void> {
  const mark = (instr as { rosterShown?: { fingerprint?: unknown } }).rosterShown;
  const matchId = (instr as { matchId?: unknown }).matchId;
  if (!mark || typeof mark.fingerprint !== "string" || typeof matchId !== "string") return;
  try {
    await db.sentNotification.create({
      data: {
        key: rosterShownKey(matchId, mark.fingerprint, now),
        kind: ROSTER_SHOWN_KIND,
        matchId,
        createdAt: now,
      },
    });
  } catch (err) {
    console.error(`[due-posts] could not record the roster as shown for ${instr.key}:`, err);
  }
}

/**
 * A guest's match-day DM that carries the team sheet (guest-matchday.ts,
 * 8 Dec 2026) records the sheet as his once claimed, under the key the
 * teams follow-up would use, so the follow-up does not send it again and
 * its 15-minute gap counts from here. Best effort: a failure costs one
 * repeated sheet at worst, never the DM.
 */
async function recordTeamsShown(instr: Claimable): Promise<void> {
  const mark = teamsShownMarkOf(instr);
  if (!mark) return;
  try {
    await db.sentNotification.create({
      data: { key: mark.key, kind: GUEST_TEAMS_SHOWN_KIND, matchId: mark.matchId, targetUser: mark.targetUser },
    });
  } catch (err) {
    console.error(`[due-posts] could not record the team sheet as shown for ${instr.key}:`, err);
  }
}

/**
 * The daily 17:00 post of a running month carries the month's list
 * (2026-11-04, `weekListShown`): once claimed it is the list the group last
 * saw, so the list post does not post it again. Best effort, like the
 * roster marker: a failure costs a repeated list at worst, never the post.
 */
async function recordMonthListShown(instr: Claimable): Promise<void> {
  const mark = (instr as { weekListShown?: { hash?: unknown } }).weekListShown;
  const matchId = (instr as { matchId?: unknown }).matchId;
  if (!mark || typeof mark.hash !== "string" || typeof matchId !== "string") return;
  try {
    await recordWeekListShown(matchId, mark.hash, "group-message");
  } catch (err) {
    console.error(`[due-posts] could not record the month's list as shown for ${instr.key}:`, err);
  }
}

export async function GET(request: Request) {
  const apiKey = request.headers.get("x-api-key");
  if (apiKey !== process.env.WHATSAPP_API_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const groupId = searchParams.get("groupId");
  if (!groupId) {
    return NextResponse.json({ error: "groupId required" }, { status: 400 });
  }

  // Find the org first so we can run the bench-confirmation sweep scoped to
  // it. This has to happen before compute so the new prompt that replaces
  // the expired one gets posted in this same cycle.
  // Club fee billing (B1, plan 4.3 point 4): a billing-paused club is
  // refused here too, so a stale Pi that still polls gets a 404 and never
  // a post. `billingQuietWhere()` is empty while BILLING_ENABLED is off.
  const org = await db.organisation.findFirst({
    // The posting gate, shared with the "last Man of the Match" answer so it
    // never promises a post this route would never hand out (`club-posting.ts`).
    where: { whatsappGroupId: groupId, ...clubPostsWhere() },
    // `liveAt`: a club that was approved and held is "new" from the day it
    // went live (cap 8 below, `newClubDmCap`).
    select: { id: true, approvedAt: true, liveAt: true },
  });
  if (!org) {
    return NextResponse.json({ error: "Organisation not found / bot disabled" }, { status: 404 });
  }

  await sweepExpiredBenchConfirmations(org.id);

  // TEST-ONLY clock override (e2e suite): honour x-test-now only when the
  // server was booted with MT_TEST_MODE=1 (never set in prod). Lets tests
  // exercise time-of-day windows (rate-dm from 08:00 London onward,
  // rate-reminder 18-19) deterministically.
  let nowOverride: Date | undefined;
  if (process.env.MT_TEST_MODE === "1") {
    const header = request.headers.get("x-test-now");
    if (header) {
      const d = new Date(header);
      if (!Number.isNaN(d.getTime())) nowOverride = d;
    }
  }

  // TEST-ONLY preview mode, see below. Read here too, so a preview never
  // claims a platform job through the bridge.
  const previewOnly = process.env.MT_TEST_MODE === "1" && request.headers.get("x-no-claim") === "1";

  // ORGANISER PICK (slice 2b, 2026-10-01): open, supersede, close and fall
  // back the club's pick rounds, and queue the pick message through the
  // admin channel, BEFORE compute, so it goes out in this same poll. A
  // side effect, so never in preview mode. A first-come club (Sutton FC)
  // returns at once. Its own try/catch, so a failure here can never cost
  // the group its posts.
  // (D2, the organisers' summary once the drop-out deadline had passed,
  // was removed on 2026-11-05, after the drop-out reminder. Old
  // SentNotification rows for it stay as history.)
  if (!previewOnly) {
    try {
      await sweepOrganiserPicks(org.id, nowOverride ?? new Date());
    } catch (err) {
      console.error(`[due-posts] org ${org.id}: organiser pick sweep failed:`, err);
    }
  }

  // PARTNER CLUBS (cross-club ask, slice S2, 2026-10-16): close the asks
  // this club made or received that should close, with one line to each
  // side. A club with no partner makes one query. Never throws. Nothing
  // asks a partner club or the pool by itself (Kemal, 2026-11-08): the
  // match-day automatic ask was removed; an organiser asks.
  if (!previewOnly) await sweepPartnerAsks(org.id, nowOverride ?? new Date());

  // U1 (2026-10-01): the organisers' unpaid list, 10:00 London two days
  // after a completed match, for clubs on "one-person" or "admin-group"
  // only (Sutton FC, on "each-admin", returns at once). Queued through
  // `sendAdminNotice` like the pick message above; never in preview mode; its
  // own try/catch so it can never cost the group its posts.
  if (!previewOnly) {
    try {
      await sendDueUnpaidLists(org.id, nowOverride ?? new Date());
    } catch (err) {
      console.error(`[due-posts] org ${org.id}: unpaid list failed:`, err);
    }
  }

  // MONTHLY SQUAD (slice 5, 2026-10-06): for a club on "monthly" with a
  // running month, put the regulars onto the next match when that is due
  // (so a mid-month start shows on the next poll), bring the credits in
  // line with who is out, and stage the PAYG price as the fee to confirm.
  // A club on "weekly" (Sutton FC) returns after one read. BEFORE compute,
  // so the list is posted in this same poll. A side effect, so never in
  // preview mode; its own try/catch, so it can never cost the group its
  // posts.
  let runningMonths: Awaited<ReturnType<typeof sweepMonthlyWeeks>> = null;
  // MONTHLY SQUAD (slice 3, 2026-10-06): open a month's list when it is
  // due (N days before its first game), and end a sign-up that has run its
  // day, BEFORE the weekly sweep, so a month whose sign-up has just ended
  // is seeded in this same poll. A club on "weekly" returns after one
  // read. A side effect, so never in preview mode; it never throws.
  let liveMonths: Awaited<ReturnType<typeof sweepMonthSignups>> = null;
  if (!previewOnly) {
    liveMonths = await sweepMonthSignups(org.id, nowOverride ?? new Date());
    // Slice 4: the "set the price" notice, the collector's daily digest of
    // "says paid" claims, and the summary after the pay-by date. The same
    // rules: monthly clubs only, never in preview mode, never throws. It
    // works on the months the sign-up sweep has just read.
    await sweepMonthPayments(org.id, nowOverride ?? new Date(), liveMonths);
  }
  if (!previewOnly) {
    try {
      runningMonths = await sweepMonthlyWeeks(org.id, nowOverride ?? new Date());
    } catch (err) {
      console.error(`[due-posts] org ${org.id}: monthly squad sweep failed:`, err);
    }
  }

  // MONTHLY SQUAD (slice 6, 2026-10-06): called-off games credit the
  // regulars, a regular who paid and left is shown as owed, and a month is
  // closed (with its summary to the organisers) the morning after its
  // last game. At most once a London hour per club. Only for a club the
  // sign-up sweep has just found to be monthly and operational
  // (`liveMonths` is null for a weekly club, which makes no query here);
  // a side effect, so never in preview mode; it never throws. AFTER the
  // weekly sweep, so a month closes on bookkeeping that is up to date.
  if (!previewOnly && liveMonths) {
    const closedNow = await sweepMonthClose(org.id, nowOverride ?? new Date());
    // A month that has just closed must not reach the posts as a live one.
    if (closedNow.length > 0) liveMonths = liveMonths.filter((m) => !closedNow.includes(m.id));
  }

  // THE BENCH FILLS AN OPEN PLACE (2026-11-17, `bench-fill.ts`): the safety
  // net under every path that opens a place. A first-come club with a place
  // open and somebody on the bench moves the first one up now, so no list
  // computed below can say "need 1 more" beside a bench. AFTER the monthly
  // sweeps (seeded rows first), BEFORE compute. Never in preview mode;
  // never throws. A club with nothing to do makes two reads.
  if (!previewOnly) await sweepBenchFill(org.id, nowOverride ?? new Date());

  // Slice 2a: what this Pi can do. Only a Pi that says "admin-group" is
  // ever handed an admin-group post; for any other, admin notices fall
  // back to the owner by DM (src/lib/admin-channel.ts).
  const piCaps = {
    ...parsePiCaps(request.headers.get(PI_CAPS_HEADER)),
    // Cross-club ask (review M3): a partner club's ask is posted only by a Pi
    // that forwards quoted ids, or replies to it could not be told apart.
    quotedIds: piSendsQuotedIds(request.headers.get(PI_CAPS_HEADER)),
  };

  // The sweep's running months are handed on, so a monthly club's month is
  // read once per poll. Null (a weekly club, preview mode, a failed sweep):
  // `computeDuePosts` reads what it needs itself.
  // So are the sign-up's live months (slice 3): one read per poll.
  // Conversational replies first (FNF 2026-10-16, src/lib/dm-reply-priority.ts):
  // only while DM_REPLY_PRIORITY_ENABLED is on. Off, the BotJob read and
  // the order are exactly today's. Everything below keeps list order (the
  // DM cap keeps the first DMs, the claim keeps order), and the Pi sends
  // the first DM it is handed, so the order chosen there is what is sent.
  const replyPriority = dmReplyPriorityEnabledForApiRequest(request);
  // NO GROUP POST WHILE THE GROUP'S MESSAGES ARE STILL UNREAD (Sutton FC,
  // 2026-11-29, `analysis-hold.ts`): the Pi's count of this group's messages
  // it has not yet sent to the analyzer. Null from an older Pi: nothing held.
  const analysisPending = parseAnalysisPending(request.headers.get(ANALYSIS_PENDING_HEADER));
  const result = await computeDuePosts(groupId, nowOverride, piCaps, runningMonths, liveMonths, {
    replyPriority,
    analysisPending: (analysisPending ?? 0) > 0,
    poolEnv: await poolEnvForApiRequest(request),
    // Test-only preview: a pay link no longer owed is held, not deleted.
    ...(previewOnly ? { preview: true } : {}),
  });
  if (!result) {
    return NextResponse.json({ instructions: previewOnly ? [] : await bridgePlatformDmsForLegacyPi(request) });
  }

  // TEST-ONLY preview mode (e2e suite): return the computed list WITHOUT
  // claiming, so specs that assert scheduler *selection* can poll the
  // same window repeatedly. Gated on MT_TEST_MODE exactly like x-test-now
  // — never set in prod. Claim behaviour itself is covered by its own
  // spec (which does not send this header) and by the unit tests.
  if (previewOnly) {
    return NextResponse.json(result);
  }

  const now = nowOverride ?? new Date();
  const recentGroupSends = await countRecentGroupSends(
    org.id,
    new Date(now.getTime() - CIRCUIT_BREAKER_WINDOW_MS),
  );

  const recentTexts = await fetchRecentGroupTexts(org.id, now);

  // Cap 8 (see the header). Only a club approved through self-join, in
  // its first 28 days.
  // With DM_REPLY_PRIORITY_ENABLED on, a conversational reply (BotJob
  // priority 1, src/lib/dm-reply-priority.ts) is never held by the cap and
  // does not count toward it; bulk DMs are capped exactly as before. Off:
  // the same count and the same hold as before, nothing else read.
  let instructions = result.instructions;
  const dmCap = newClubDmCap(org, now);
  if (dmCap !== null && instructions.some((i) => i.kind === "dm")) {
    try {
      const sentToday = await countOrgDmsSince(org.id, londonMidnight(now), replyPriority ? { excludeReplies: true } : {});
      const replyKeys = replyPriority ? await replyDmKeys(instructions) : null;
      const { keep, held } = holdDmsOverAllowance(
        instructions,
        dmCap - sentToday,
        replyKeys ? (i) => replyKeys.has(i.key) : undefined,
      );
      if (held.length > 0) {
        console.warn(
          `[due-posts] org ${org.id}: new-club DM cap (${dmCap} a day) reached with ${sentToday} sent today; ` +
            `${held.length} DM(s) held for a later poll: ${held.map((i) => i.key).join(", ")}`,
        );
      }
      instructions = keep;
    } catch (err) {
      console.error(`[due-posts] org ${org.id}: new-club DM cap could not be read; allowing the DMs:`, err);
    }
  }

  const selection = await selectDispatchable(instructions, {
    // A players' group post waits until the Pi has flushed this group and
    // the analysis has landed (`analysis-hold.ts`): held after the guards,
    // never claimed, so the poll after the flush composes it again from the
    // updated rows. DMs and HQ posts go on.
    hold: analysisHold(analysisPending),
    recentGroupSends,
    recentTexts,
    now,
    // The atomic claim. `create` on a @unique column is the whole guard:
    // the loser gets P2002 and skips. A findFirst-then-create check here
    // would reintroduce exactly the race this fixes.
    claim: async (instr: Claimable) => {
      // A badges post records its badges in the SAME transaction as the
      // claim: only the poller that wins the post writes the ledger, and
      // a claimed post can never leave its badges unrecorded.
      const badgeRows = badgeLedgerOf(instr);
      if (badgeRows) {
        await claimBadgePost(org.id, instr, badgeRows);
        return;
      }
      await db.sentNotification.create({
        data: {
          key: instr.key,
          kind: instr.kind,
          matchId: instr.matchId,
          targetUser: instr.targetUser,
          // The words handed to the Pi (quoted-reply context, slice S0), so
          // a player's swipe-reply to a scheduler DM resolves to what it
          // said. Same row, same write: the P2002 claim is unchanged.
          text: claimTextOf(instr),
        },
      });
      await recordMomResult(instr, now);
      await recordRosterShown(instr, now);
      await recordTeamsShown(instr);
      await recordMonthListShown(instr);
      await recordHqQuestion(org.id, instr, now);
    },
    onBreak: ({ count, cap }) => {
      console.error(
        `CRITICAL: outbound volume ceiling TRIPPED for org ${org.id} (group ${groupId}) — ` +
          `${count} group message(s) in the last hour, ceiling is ${cap}. ` +
          `Suppressing all further group dispatch for this org until the window clears. ` +
          `This ceiling is set far above any legitimate match day, so it firing is an ` +
          `INCIDENT, not a tuning problem: check for duplicate bot processes on the Pi ` +
          `(scripts/deploy-pi.sh) and for a re-emitting scheduler key.`,
      );
    },
    onRepeat: ({ key, repeats, limit, windowMs, text }) => {
      console.error(
        `CRITICAL: outbound repetition guard BLOCKED a group message for org ${org.id} ` +
          `(group ${groupId}, key ${key}) — the same text has already gone out ${repeats} ` +
          `time(s) in the last ${Math.round(windowMs / 60000)} minute(s), limit is ${limit}. ` +
          `Identical repeats at this rate are always a bug: look for a loop emitting new ` +
          `keys for one message, or duplicate bot processes on the Pi (scripts/deploy-pi.sh). ` +
          `Text: ${JSON.stringify(text.slice(0, 160))}`,
      );
    },
    // Best-effort ledger write so the NEXT poll can see this send. Any
    // failure is swallowed by selectDispatchable — the message is already
    // claimed and must still go out.
    recordText: async ({ hash, key }) => {
      await db.sentNotification.create({
        data: {
          key: outboundTextLogKey(org.id, hash, key),
          kind: OUTBOUND_TEXT_LOG_KIND,
          // matchId deliberately left null: that keeps these rows out of
          // the scheduler's dedupe query entirely (it only loads rows
          // joined to this org's matches, or keyed `org-<id>:`).
        },
      });
    },
  });

  if (selection.alreadyClaimed.length > 0) {
    // Expected and harmless when it's a lost race; a persistent stream of
    // these means multiple pollers are live — i.e. the Pi has duplicate
    // processes again.
    console.warn(
      `[due-posts] org ${org.id}: ${selection.alreadyClaimed.length} instruction(s) already ` +
        `claimed by another poller — skipped: ${selection.alreadyClaimed.join(", ")}`,
    );
  }
  if (selection.repetitionBlocked.length > 0) {
    console.error(
      `[due-posts] org ${org.id}: ${selection.repetitionBlocked.length} instruction(s) blocked by ` +
        `the repetition guard (max ${MAX_IDENTICAL_GROUP_MESSAGES} identical group posts per ` +
        `${Math.round(REPETITION_WINDOW_MS / 60000)} min) — not claimed, keys left free: ` +
        `${selection.repetitionBlocked.join(", ")}`,
    );
  }
  if (selection.held.length > 0) {
    console.log(
      `[due-posts] org ${org.id}: ${analysisPending} message(s) in ${groupId} not yet analysed; ` +
        `holding ${selection.held.length} group post(s) until the Pi flushes: ${selection.held.join(", ")}`,
    );
  }
  if (selection.errored.length > 0) {
    console.error(
      `[due-posts] org ${org.id}: claim FAILED (not dispatched) for: ${selection.errored.join(", ")}`,
    );
  }

  const bridged = await bridgePlatformDmsForLegacyPi(request);
  return NextResponse.json({
    ...result,
    // The badges ledger is server-side bookkeeping; the Pi gets the post only.
    instructions: [...bridged, ...selection.dispatch.map(withoutBadgeLedger)],
    // The Pi's cue to flush this group now and poll again (`analysis-hold.ts`).
    ...(selection.held.length > 0 ? { analysisFirst: true } : {}),
  });
}
