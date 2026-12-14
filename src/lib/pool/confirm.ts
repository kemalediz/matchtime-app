/**
 * THE /play CONFIRM DM HANDLER (slice L2, 2026-10-24): the thin I/O half of
 * `confirm-rules.ts`. Runs at the TOP of /api/whatsapp/dm-reply, before the
 * sender lookup (a stranger has no User yet) and before every model path.
 * DETERMINISTIC: no model call anywhere in here.
 *
 * Returns null, and the DM goes on to today's handling untouched, when the
 * message carries no code, or a code that names no sign-up in words that
 * are not our confirm message ("what's the code then?"). Otherwise the DM
 * is this handler's, whatever it decides, and nothing below reads it.
 *
 * A CODE BELONGS TO THE SIGN-UP THAT MADE IT; the first number with no
 * profile of its own to send it verifies it (plan 3.1, point 4: the number
 * that reached us is the one recorded). A number that already has a
 * profile, of any status, never gets another sign-up attached: he is told
 * how to manage his own, and the attempt counts against him.
 *
 * Confirming, in ONE transaction with a compare-and-set on the waiting row:
 * the User is found by the number, or a User is created (a member keeps his one
 * identity; two first messages at once from a new number resolve to one
 * User); the profile turns "active" with its consent (policy version, time,
 * channel "whatsapp", this message's id); the code and the sign-up address
 * are cleared; and the append-only consent record gets its row
 * (`consent-record.ts`). Then ONE welcome DM to that number only.
 *
 * SLICE L3 (manager review): a sign-up a club member with no number started
 * from his profile, sent from a number NO account holds, attaches NOTHING.
 * The number waits on the sign-up as a claim (`confirmTarget`) until he
 * answers on his signed-in page ("a number ending 7041 messaged us with
 * your code: is this your number?", `member-claim.ts`); the number that
 * wrote hears only that the sign-up continues in the app. So a code he
 * forwards can never put someone else's number on his account (their DMs,
 * INs and payments would resolve as him). And a member's sign-up only ever
 * ends on HIS account: from a number of ANOTHER account it is refused, the
 * code dies, and that sender hears one neutral line that names nobody
 * (counted as a failed attempt). Only a stranger's /play sign-up goes to
 * whatever account the number already has.
 *
 * Every failure (wrong code, expired, a number that has a profile) is
 * recorded against the NUMBER, for strangers and members alike, and the
 * lock (too many in 24 hours) comes first for everyone: nobody can guess
 * codes for free (rules.ts POOL_CONFIRM). The "that code did not work"
 * reply goes at most so often, decided and queued under a per-number lock
 * so two at once cannot both pass. A reply never carries a code. MatchTime
 * only ever answers a number that has just written to it.
 */
import { applyStandingPause, type StandingPauseClient } from "./standing-pause";
import { db } from "../db";
import { normaliseLang } from "../i18n/lang";
import { platformPhoneDigits } from "../platform-jobs";
import { queue, queueOnce } from "./queue-once";
import { bookFriend } from "../friend-link/book";
import { loadBookedPlayers, loadOneOffFacts } from "../friend-link/booked-players";
import { friendPlaceholderToClaim, isOneOffPlaceholder } from "../friend-link/placeholder-claim";
import { friendLinkState } from "../friend-link/rules";
import { markClaimedFriendAsPoolGuest } from "../partner-guest";
import { claimFriendCode, confirmFriendWithProfile, friendCodeExpiresAt, friendCodeHandled, friendCodeSeen, releaseFriendCode, retryFriendBooking } from "./friend-confirm";
import {
  codeReplyAllowed,
  confirmTarget,
  confirmWindowStart,
  decidePoolConfirm,
  poolCodeCandidates,
  readPoolConfirmMessage,
  type SenderProfile,
} from "./confirm-rules";
import { recordPoolConsent } from "./consent-record";
import { poolAlreadyText, poolClaimWaitText, poolCodeReplyText, poolDetailsQuestion, poolWelcomeText } from "./copy";
import { detailsQuestionDays } from "./details";
import { isPoolSignupPaused } from "./flags";
import { settlePoolReferral } from "./growth";
import { buildPoolManageLink } from "./links";
import { POOL_CONSENT_VERSION } from "./rules";
import type { PoolConfirmAttemptResult } from "./vocab";
import { recordPoolSignupConfirmed } from "./visits";

export interface PoolConfirmInput {
  text: string;
  /** The sender's phone as the Pi resolved it (JID, or Contact.number for a LID). */
  phone?: string | null;
  senderAltPhone?: string | null;
  waMessageId: string;
  now?: Date;
}

export interface PoolConfirmOutcome {
  handled: "pool-confirm";
  result: string;
  replied: boolean;
}

export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

export async function handlePoolConfirmDm(input: PoolConfirmInput): Promise<PoolConfirmOutcome | null> {
  const candidates = poolCodeCandidates(input.text);
  if (candidates.length === 0) return null;
  const now = input.now ?? new Date();
  const out = (result: string, replied = false): PoolConfirmOutcome => {
    console.log(`[pool-confirm] result=${result} replied=${replied}`);
    return { handled: "pool-confirm", result, replied };
  };

  const rows = await db.poolProfile.findMany({
    where: { status: "pending-verify", confirmCode: { in: candidates } },
    select: { id: true, confirmCode: true, confirmCodeExpiresAt: true, language: true, claimPhone: true, userId: true, friendLinkId: true, referrerUserId: true, createdAt: true },
  });
  const row = candidates.map((c) => rows.find((r) => r.confirmCode === c)).find(Boolean) ?? null;
  // Paused sign-ups: a friend link's code still works (friend link D5).
  if (isPoolSignupPaused() && !row?.friendLinkId) return null;

  // The same WhatsApp message forwarded twice (a Pi retry, a restart replay).
  if (await db.poolConsentRecord.findFirst({ where: { evidence: input.waMessageId }, select: { id: true } })) {
    return out("duplicate");
  }
  if (await friendCodeHandled(input.waMessageId)) return out("duplicate");
  // Slice L3: a member's code that a number has already claimed waits for
  // HIS answer on his page. The same message again (a retry), the code
  // again, or from anyone else: silent, counted for nobody.
  if (row?.claimPhone) return out("claim-waiting");

  const phone = senderPhone(input);
  const sender = phone
    ? await db.user.findUnique({ where: { phoneNumber: `+${phone}` }, select: { id: true, poolProfile: { select: { id: true, status: true, language: true, pausedReason: true, pausedAt: true } } } })
    : null;
  const senderProfile = sender?.poolProfile && sender.poolProfile.status !== "pending-verify" ? sender.poolProfile : null;
  const ownCode =
    !!sender && (await db.poolConsentRecord.count({ where: { userId: sender.id, action: "consent", code: { in: candidates } } })) > 0;
  const failuresToday = phone
    ? await db.poolAttempt.count({ where: { kind: "confirm", key: phone, createdAt: { gte: confirmWindowStart(now) } } })
    : 0;

  // A friend code this number used already (booked, or told why not): a
  // resend is silent, never "that code did not work" (review of #488, 4).
  if (!row && sender && (await friendCodeSeen(sender.id, candidates))) return out("friend-code-again");

  const message = readPoolConfirmMessage(input.text);
  const decision = decidePoolConfirm({
    // A friend link's code follows the game's current kick-off (review 8).
    row: row ? { expiresAt: await friendCodeExpiresAt(row) } : null,
    hasPhone: phone !== null,
    sender: (senderProfile ? { status: senderProfile.status } : null) as SenderProfile,
    ownCode,
    failuresToday,
    looksLikeConfirm: message !== null,
    // Slice L3: a member's sign-up only ever ends on his own account.
    notYours: !!row && confirmTarget({ numberUserId: sender?.id ?? null, starterId: row.userId }).kind === "not-yours",
    friendLink: !!row?.friendLinkId,
    now,
  });

  // A friend link's code is handled once per WhatsApp message: claimed
  // before the work, given back if the work fails (review of #488, 6).
  const friendClaim = !!row?.friendLinkId && (decision.action === "confirm" || decision.action === "friend-existing");
  if (friendClaim && !(await claimFriendCode(input.waMessageId))) return out("duplicate");
  try {
    return await act();
  } catch (err) {
    if (friendClaim) await releaseFriendCode(input.waMessageId);
    throw err;
  }

  async function act(): Promise<PoolConfirmOutcome | null> {
  switch (decision.action) {
    case "pass":
      return null;
    case "ignore":
      // A new friend's own code again after his booking failed: retry it.
      if (decision.reason === "already-in-pool" && sender && phone) {
        const retried = await retryFriendBooking({ userId: sender.id, phone, waMessageId: input.waMessageId, now });
        if (retried) return out(`friend-retry:${retried.booked || retried.reason}`, true);
      }
      return out(decision.reason);
    case "failed": {
      await recordFailure(phone!, decision.reply === "expired" ? "expired" : "wrong");
      if (decision.reply === "not-yours") {
        // The code dies: nothing of the member's sign-up reaches this
        // account, and the line below names nobody. In HIS language or the
        // message's own, never the sign-up's.
        await db.poolProfile.updateMany({ where: { id: row!.id, status: "pending-verify", claimPhone: null }, data: { confirmCodeExpiresAt: now } });
        const lang = normaliseLang(senderProfile?.language ?? message?.lang ?? null);
        return out("not-yours", await replyIfAllowed(phone!, poolCodeReplyText("not-yours", lang), now));
      }
      // His profile's language, else the sign-up's, else the message's own.
      const lang = normaliseLang(senderProfile?.language ?? row?.language ?? message?.lang ?? null);
      return out(decision.reply, await replyIfAllowed(phone!, poolCodeReplyText(decision.reply, lang), now));
    }
    case "already-signed-up": {
      await recordFailure(phone!, "has-profile");
      const text = poolAlreadyText(normaliseLang(senderProfile!.language), decision.status, await buildPoolManageLink(sender!.id));
      return out("already-signed-up", await replyIfAllowed(phone!, text, now));
    }
    case "friend-existing": {
      const r = await confirmFriendWithProfile({ row: row!, userId: sender!.id, profile: senderProfile!, phone: phone!, waMessageId: input.waMessageId, now });
      return out(r.result, r.replied);
    }
    case "confirm":
      break;
  }

  const confirmed = await confirmOnce(row!.id, row!.confirmCode!, phone!, input.waMessageId, now);
  if (!confirmed) {
    if (friendClaim) await releaseFriendCode(input.waMessageId);
    return out("race-lost");
  }
  if (confirmed.kind === "claim") {
    // Nothing attached. One line to the number that wrote: the sign-up
    // goes on in the app. It names no account and no person.
    const text = poolClaimWaitText(normaliseLang(confirmed.language));
    return out("claim-recorded", await queueOnce(phone!, text, "pool-code-reply", `pool-claim:${confirmed.id}`));
  }
  await recordPoolSignupConfirmed(confirmed.id, now); // the funnel's "confirmed" step (visits.ts); never throws
  if (row!.friendLinkId) {
    // His welcome is the booking's DM, which says he joined the pool too.
    // A failed booking is retried by his next code message (retryFriendBooking).
    const r = await bookFriend({ linkId: row!.friendLinkId, userId: confirmed.userId, phone: phone!, waMessageId: input.waMessageId, newToPool: true, now });
    return out(`confirmed:friend-${r.booked || r.reason}`, true);
  }
  return out("confirmed", await queuePoolWelcome(confirmed, phone!));
  }
}

/** The ONE welcome to the number a sign-up was confirmed for. While his
 *  profile holds only the short form's days, it asks his times and formats
 *  (2026-11-04, `details.ts`). */
export async function queuePoolWelcome(
  p: { id: string; userId: string; displayName: string; language: string; earlyList: boolean },
  phone: string,
): Promise<boolean> {
  const lang = normaliseLang(p.language);
  const askDays = await detailsQuestionDays(p.id);
  const text = poolWelcomeText(lang, {
    displayName: p.displayName,
    earlyList: p.earlyList,
    manageLink: await buildPoolManageLink(p.userId),
    details: askDays ? poolDetailsQuestion(lang, askDays) : null,
  });
  return queueOnce(phone, text, "pool-welcome", `pool-welcome:${p.id}`);
}

/** The sender's phone, digits, off the envelope; null for a LID alone. */
function senderPhone(input: PoolConfirmInput): string | null {
  for (const raw of [input.phone, input.senderAltPhone]) {
    const d = typeof raw === "string" && raw.trim() ? platformPhoneDigits(raw) : null;
    if (d) return d;
  }
  return null;
}

function recordFailure(phone: string, result: PoolConfirmAttemptResult) {
  return db.poolAttempt.create({ data: { kind: "confirm", key: phone, result } });
}

const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === "P2002";

/** `confirm`, once more if a first message from a new number lost the race
 *  to create its User (the other one made it: use his). */
async function confirmOnce(profileId: string, code: string, phone: string, waMessageId: string, now: Date) {
  try {
    return await confirm(profileId, code, phone, waMessageId, now);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    try {
      return await confirm(profileId, code, phone, waMessageId, now);
    } catch (again) {
      if (isUniqueViolation(again)) return null;
      throw again;
    }
  }
}

/** Make the waiting sign-up live for this number, or (slice L3) record a
 *  number's claim on a member's sign-up. Null when another message
 *  confirmed it first, or the number got a profile meanwhile. */
async function confirm(profileId: string, code: string, phone: string, waMessageId: string, now: Date) {
  return db.$transaction(async (tx: Tx) => {
    const row = await tx.poolProfile.findUnique({ where: { id: profileId }, select: { status: true, displayName: true, userId: true, language: true, claimPhone: true, friendLinkId: true } });
    if (row?.status !== "pending-verify" || row.claimPhone) return null;

    const existing = await tx.user.findUnique({ where: { phoneNumber: `+${phone}` }, select: { id: true, poolProfile: { select: { id: true } } } });
    // (A member's own number: his waiting sign-up IS his profile row.)
    if (existing?.poolProfile && existing.poolProfile.id !== profileId) return null;
    const target = confirmTarget({ numberUserId: existing?.id ?? null, starterId: row.userId });
    if (target.kind === "not-yours") return null;

    if (target.kind === "member-claim") {
      const { count } = await tx.poolProfile.updateMany({
        where: { id: profileId, status: "pending-verify", claimPhone: null },
        data: { claimPhone: phone, claimMessageId: waMessageId, claimAt: now },
      });
      return count === 1 ? { kind: "claim" as const, id: profileId, language: row.language } : null;
    }

    // A friend link's code from a new number, for the one name-only player
    // an organiser already booked on that match under exactly the link's
    // name (Sutton FC, 14 Dec 2026): that player takes this number, so he
    // is never on the list twice (`friend-link/placeholder-claim.ts`).
    const claimedId = target.kind === "new-account" && row.friendLinkId ? await claimFriendPlaceholder(tx, row.friendLinkId, phone, waMessageId, now) : null;
    const userId =
      target.kind === "number-account"
        ? target.userId
        : claimedId ?? (
            await tx.user.create({
              data: {
                name: row.displayName,
                phoneNumber: `+${phone}`,
                email: `pool+${phone}-${now.getTime().toString(36)}@matchtime.local`,
                // His own WhatsApp message verified the number: a complete
                // handshake, as a phone sign-up is (phone-signup.ts).
                onboarded: true,
                isActive: true,
              },
              select: { id: true },
            })
          ).id;
    const live = await activatePendingProfile(tx, { profileId, userId, phone, code, waMessageId, now });
    // Slice G1: a friend's referral is settled once, now his account is
    // known. (A member's claim, member-claim.ts, is source "profile": no
    // referral to settle.)
    if (live) await settlePoolReferral(tx, profileId, { friendAccountExisted: target.kind === "number-account" });
    return live ? { kind: "confirmed" as const, ...live } : null;
  });
}

/**
 * The placeholder a friend link's code from a new number claims, with the
 * number written on it (as an organiser sets one on the players page), or
 * null for today's new account. Only while it is still phoneless and still
 * holds his place on the link's match.
 *
 * Two outcomes (Kemal, 14 Dec 2026; review of af0bd8de):
 *   - a ONE-OFF (`isOneOffPlaceholder`: no other game or record with the
 *     club) becomes the link's POOL GUEST for this match, as any friend
 *     booking makes him: the link is spent for him here (compare-and-set on
 *     `usedAt`, the fields `book.ts` sets), his guest marks and GuestPlace
 *     written, all in this transaction; the booking that follows reads the
 *     spent link as his booking and tells him once;
 *   - anyone else is a club player the organiser already knew: the number
 *     only, he stays an ordinary member, and the booking confirms his place
 *     (`isLinksNamedFriendOnList`).
 * A step that loses a race undoes the steps before it: no claim, a new account.
 */
async function claimFriendPlaceholder(tx: Tx, linkId: string, phone: string, waMessageId: string, now: Date): Promise<string | null> {
  const link = await tx.friendLink.findUnique({
    where: { id: linkId },
    select: { orgId: true, matchId: true, friendName: true, issuedByUserId: true, usedAt: true, match: { select: { status: true, isHistorical: true, date: true } } },
  });
  if (!link?.friendName || !link.match) return null;
  // Only while the booking that follows can still use this link (review of
  // 1ef9104e, 1): a link spent by somebody else, or a game kicked off,
  // called off or over, writes nobody's number on anybody.
  const state = friendLinkState({ used: !!link.usedAt, matchStatus: link.match.status, isHistorical: link.match.isHistorical, kickoff: link.match.date, now });
  if (state !== "open") return null;
  const booked = await loadBookedPlayers(tx, { orgId: link.orgId, matchId: link.matchId });
  const claimId = friendPlaceholderToClaim({ friendName: link.friendName, issuedByUserId: link.issuedByUserId, booked });
  if (!claimId) return null;
  // His sign-up becomes that player's profile: never a second one on him.
  if ((await tx.poolProfile.count({ where: { userId: claimId } })) > 0) return null;
  // His place on the match, locked until this transaction ends (review of
  // af0bd8de, 4): an organiser who dropped him meanwhile means no claim,
  // and a drop now waits for the claim.
  const place = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS status FROM "Attendance" WHERE "matchId" = ${link.matchId} AND "userId" = ${claimId} FOR UPDATE`;
  const status = place[0]?.status;
  if (status !== "CONFIRMED" && status !== "BENCH") return null;
  const facts = await loadOneOffFacts(tx, { userId: claimId, orgId: link.orgId, matchId: link.matchId });
  const oneOff = !!facts && isOneOffPlaceholder(facts);
  const giveLinkBack = () =>
    tx.friendLink.updateMany({ where: { id: linkId, usedMessageId: waMessageId }, data: { usedAt: null, usedByUserId: null, usedMessageId: null, outcome: null } });
  if (oneOff) {
    const spent = await tx.friendLink.updateMany({
      where: { id: linkId, usedAt: null },
      data: { usedAt: now, usedByUserId: claimId, usedMessageId: waMessageId, outcome: status === "BENCH" ? "bench" : "in" },
    });
    if (spent.count !== 1) return null;
  }
  const { count } = await tx.user.updateMany({ where: { id: claimId, phoneNumber: null }, data: { phoneNumber: `+${phone}` } });
  if (count !== 1) {
    if (oneOff) await giveLinkBack();
    return null;
  }
  if (oneOff && !(await markClaimedFriendAsPoolGuest(tx, { userId: claimId, orgId: link.orgId, matchId: link.matchId, linkId }))) {
    await tx.user.updateMany({ where: { id: claimId, phoneNumber: `+${phone}` }, data: { phoneNumber: null } });
    await giveLinkBack();
    return null;
  }
  console.log(`[pool-confirm] friend link ${linkId}: the code's number goes to the organiser's name-only player ${claimId}${oneOff ? ", now the link's pool guest" : " (a club player: stays a member)"}`);
  return claimId;
}

/**
 * The waiting sign-up turns active for `userId`, with its consent (policy
 * version, time, channel "whatsapp", the message's id) and a row in the
 * consent record; the code, the sign-up address and any claim are cleared.
 * Compare-and-set on "pending-verify". Shared by the WhatsApp confirm and a
 * member's yes to a claim (`member-claim.ts`).
 */
export async function activatePendingProfile(
  tx: Tx,
  a: { profileId: string; userId: string; phone: string; code: string | null; waMessageId: string; now: Date },
): Promise<{ id: string; userId: string; displayName: string; language: string; earlyList: boolean } | null> {
  const { count } = await tx.poolProfile.updateMany({
    where: { id: a.profileId, status: "pending-verify" },
    data: {
      userId: a.userId,
      status: "active",
      confirmCode: null,
      confirmCodeExpiresAt: null,
      signupIp: null,
      claimPhone: null,
      claimMessageId: null,
      claimAt: null,
      consentAt: a.now,
      consentVersion: POOL_CONSENT_VERSION,
      consentChannel: "whatsapp",
      consentEvidence: a.waMessageId,
      lastActiveAt: a.now,
    },
  });
  if (count !== 1) return null;
  await recordPoolConsent(tx, {
    userId: a.userId,
    action: "consent",
    channel: "whatsapp",
    evidence: a.waMessageId,
    version: POOL_CONSENT_VERSION,
    phone: a.phone,
    code: a.code,
    at: a.now,
  });
  // A pause MatchTime decided survives a deleted profile (slice L7).
  await applyStandingPause(tx as unknown as StandingPauseClient, a.userId, a.now);
  return tx.poolProfile.findUniqueOrThrow({
    where: { id: a.profileId },
    select: { id: true, userId: true, displayName: true, language: true, earlyList: true },
  }) as Promise<{ id: string; userId: string; displayName: string; language: string; earlyList: boolean }>;
}

/**
 * A reply to a code that did not work (or to a number that already has a
 * profile), when the per-number rate limit allows it. Decided and queued
 * under one lock per number, so two messages at once cannot both pass.
 */
async function replyIfAllowed(phone: string, text: string, now: Date): Promise<boolean> {
  return db.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pool-code-reply:${phone}`}))`;
    const earlier = await tx.platformJob.findMany({
      where: { purpose: "pool-code-reply", phone, createdAt: { gte: confirmWindowStart(now) } },
      select: { createdAt: true },
    });
    if (!codeReplyAllowed(earlier.map((j) => j.createdAt), now)) return false;
    return queue(phone, text, "pool-code-reply", `pool-code:${phone}`, tx);
  });
}
