"use server";

/**
 * Payment server actions (2026-06-03).
 *   Admin:  startCollectorOnboarding, refreshCollectorStatus
 *   Player: payByMethod, payDirect
 *   Collector/admin: confirmDirectPayment
 *
 * Charges are created ON the org's connected account (Connect), so funds
 * settle to the money collector. MatchTime never holds the money.
 */

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { onBillingContactChanged } from "@/lib/club-billing-dms";
import { requireOrgAdmin } from "@/lib/org";
import { revalidatePath } from "next/cache";
import {
  isStripeConfigured,
  createConnectAccount,
  createOnboardingLink,
  createDashboardLoginLink,
  accountChargesEnabled,
  createCheckoutSession,
} from "@/lib/stripe";
import { totalForMethod, platformFeePence, type PayMethod } from "@/lib/payments";
import { markDirectPaymentPending, resolvePayContext } from "@/lib/direct-payment";
import { unwaiveMatchFee, waiveMatchFee } from "@/lib/fee-waiver";
import { formatLondon } from "@/lib/london-time";
import { announcePaymentsLiveIfJustLive, readPaymentLiveState } from "@/lib/payments-live-announce";
import { refusal, type Refusal } from "@/lib/action-result";
import { t } from "@/lib/i18n/t";

/** The club's language, read only on a refusal path (the settings page's
 *  refusals are shown as written, in the club's language). */
async function clubLang(orgId: string): Promise<string | null> {
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { language: true } });
  return org?.language ?? null;
}

// ── Connect onboarding (money collector links their bank) ────────────

export async function startCollectorOnboarding(orgId: string): Promise<{ url: string }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireOrgAdmin(session.user.id, orgId);
  if (!isStripeConfigured()) throw new Error("Stripe is not configured yet");

  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { id: true, name: true, stripeConnectAccountId: true, paymentHolderId: true },
  });
  if (!org) throw new Error("Org not found");

  let accountId = org.stripeConnectAccountId;
  if (!accountId) {
    // Use the collector's real email if we have one (skip synthetic
    // provisional/wa-sync addresses — Stripe will collect it in onboarding).
    let email: string | null = null;
    if (org.paymentHolderId) {
      const holder = await db.user.findUnique({
        where: { id: org.paymentHolderId },
        select: { email: true },
      });
      if (holder?.email && !holder.email.endsWith("@matchtime.local")) email = holder.email;
    }
    accountId = await createConnectAccount({ email, orgName: org.name });
    await db.organisation.update({
      where: { id: orgId },
      data: { stripeConnectAccountId: accountId, stripeChargesEnabled: false },
    });
  }

  const url = await createOnboardingLink(accountId, "/admin/settings");
  return { url };
}

export async function refreshCollectorStatus(orgId: string): Promise<{ chargesEnabled: boolean }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireOrgAdmin(session.user.id, orgId);

  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { stripeConnectAccountId: true },
  });
  if (!org?.stripeConnectAccountId || !isStripeConfigured()) return { chargesEnabled: false };

  const enabled = await accountChargesEnabled(org.stripeConnectAccountId);
  // Read BEFORE the write: if this refresh is what makes the club live
  // (collection already switched on, Stripe only now able to charge),
  // the group is told how payments work, once (2026-09-30). This runs on
  // every settings page load, so a club already live passes `wasLive`
  // and nothing is posted.
  const wasLive = await readPaymentLiveState(orgId).catch(() => true);
  await db.organisation.update({
    where: { id: orgId },
    data: { stripeChargesEnabled: enabled },
  });
  if (enabled) {
    await Promise.resolve(announcePaymentsLiveIfJustLive(orgId, { wasLive })).catch((err) =>
      console.error("[payments] payments-live announcement failed:", err),
    );
  }
  revalidatePath("/admin/settings");
  return { chargesEnabled: enabled };
}

/**
 * Detach the org's Stripe connected account so the collector can start
 * "Connect bank" from scratch — e.g. they onboarded the wrong identity, or
 * a stale test-mode account is bound. This only clears MatchTime's
 * reference (`stripeConnectAccountId` + `stripeChargesEnabled`); the
 * abandoned Stripe account is left as-is (delete it in the Stripe
 * dashboard if desired). The next onboarding creates a fresh account.
 */
/**
 * One-time link to the collector's Stripe Express dashboard so they can
 * CHANGE THEIR PAYOUT BANK or review payouts later, on their existing
 * account — no disconnect, no re-onboarding, history preserved. This is
 * the right tool for "I want the money to go to a different account now"
 * (vs. resetCollectorConnect, which wipes the account entirely).
 */
export async function openCollectorDashboard(orgId: string): Promise<{ url: string } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireOrgAdmin(session.user.id, orgId);
  if (!isStripeConfigured()) throw new Error("Stripe is not configured");

  const org = await db.organisation.findUnique({
    where: { id: orgId },
    select: { stripeConnectAccountId: true, language: true },
  });
  // Returned, not thrown: Next hides a thrown action's message in
  // production (lib/action-result.ts). Never a link from a refusal.
  if (!org?.stripeConnectAccountId) return refusal(t(org?.language).st_bank_none_yet);

  const url = await createDashboardLoginLink(org.stripeConnectAccountId);
  return { url };
}

/**
 * Set which org member is the money collector (`paymentHolderId`) — the
 * person who gets the "how much per player?" prompt, receives the
 * "pay you directly" confirmations, and whose connected bank the Stripe
 * payouts settle to. Does NOT touch the connected Stripe account: that
 * stays as connected. The chosen member must have a phone number, or the
 * post-match collector DMs would have nowhere to go.
 */
export async function setPaymentHolder(
  orgId: string,
  userId: string,
): Promise<{ ok: true; name: string | null } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireOrgAdmin(session.user.id, orgId);

  // The collector must be a member of this org (and have a phone to be DM'd).
  // A refusal is returned, in the club's language, before any write.
  const membership = await db.membership.findUnique({
    where: { userId_orgId: { userId, orgId } },
    select: { user: { select: { name: true, phoneNumber: true } } },
  });
  if (!membership) return refusal(t(await clubLang(orgId)).st_collector_not_member);
  if (!membership.user.phoneNumber) return refusal(t(await clubLang(orgId)).st_collector_no_phone);

  await db.organisation.update({ where: { id: orgId }, data: { paymentHolderId: userId } });
  // Club fee billing (slice B4): a billed club's new collector is told,
  // once, that they now look after the card. Never fails this action.
  await onBillingContactChanged(orgId).catch((err) => console.error(`[payments] ${orgId}: payer-changed DM:`, err));
  revalidatePath("/admin/settings");
  return { ok: true, name: membership.user.name };
}

export async function resetCollectorConnect(orgId: string): Promise<{ ok: true }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireOrgAdmin(session.user.id, orgId);

  await db.organisation.update({
    where: { id: orgId },
    data: { stripeConnectAccountId: null, stripeChargesEnabled: false },
  });
  revalidatePath("/admin/settings");
  return { ok: true };
}

// ── Player pays ──────────────────────────────────────────────────────

/** Card / Pay by Bank → create a Checkout session on the connected
 *  account and return its URL for the client to redirect to.
 *
 *  A refusal the player can meet (the shared pay guards in
 *  lib/direct-payment.ts, a switched-off method, a bank not yet
 *  connected) is RETURNED and the pay page toasts it: Next hides the
 *  message of a thrown server action error in a production build
 *  (lib/action-result.ts). Not being signed in, or Stripe itself
 *  failing, is still thrown; the page shows its own fallback. */
export async function payByMethod(
  matchId: string,
  method: "card" | "pay_by_bank",
  quantity = 1,
): Promise<{ ok: true; url: string } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const userId = session.user.id;
  const ctx = await resolvePayContext(userId, matchId);
  if (!ctx.ok) return refusal(ctx.reason);
  const { match, org, base } = ctx;

  if (method === "card" && !org.payMethodCard) return refusal("Card payments are off");
  if (method === "pay_by_bank" && !org.payMethodPayByBank) return refusal("Pay by Bank is off");
  if (!org.stripeConnectAccountId || !org.stripeChargesEnabled) {
    return refusal("The organiser hasn't finished connecting their bank yet");
  }

  const qty = Math.max(1, Math.min(10, Math.floor(quantity)));
  const total = totalForMethod(base, method as PayMethod, qty);
  // Collector-facing label so they can tell who paid: "Amir - 9th June"
  // (name + match date, no time). +N when paying for guests.
  const payer = await db.user.findUnique({ where: { id: userId }, select: { name: true } });
  const matchDay = formatLondon(match.date, "do MMMM");
  const payerDescription =
    `${payer?.name ?? "Player"}${qty > 1 ? ` +${qty - 1}` : ""} - ${matchDay}`;
  const url = await createCheckoutSession({
    connectedAccountId: org.stripeConnectAccountId,
    amount: total,
    applicationFeePence: platformFeePence(base, method as PayMethod, qty),
    method,
    quantity: qty,
    description: `${match.activity.name}, match fee${qty > 1 ? ` (${qty} players)` : ""}`,
    payerDescription,
    metadata: { matchId, userId, quantity: String(qty), orgId: org.id },
    successPath: `/pay/${matchId}?paid=1`,
    cancelPath: `/pay/${matchId}`,
  });
  await db.attendance.update({
    where: { matchId_userId: { matchId, userId } },
    // Switching to a card/bank method supersedes any earlier "pay directly"
    // intent — clear directPendingAt so the player isn't mislabelled as
    // "paying you directly" (with the card amount) on the collect page if
    // they tapped direct first and then changed their mind.
    data: { paymentMethod: method, paymentAmount: total, paymentQuantity: qty, directPendingAt: null },
  });
  return { ok: true, url };
}

/** "Pay the collector directly" → flag pending + DM the collector to
 *  confirm. The whole behaviour is `markDirectPaymentPending`, shared with
 *  a player who DMs MatchTime "Paid" (lib/payment-claim.ts). Never sets
 *  paidAt: only `confirmDirectPayment` below does, for a direct payment.
 *  Its refusals are returned, as `payByMethod`'s are. */
export async function payDirect(matchId: string, quantity = 1): Promise<{ ok: true } | Refusal> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const r = await markDirectPaymentPending({ userId: session.user.id, matchId, quantity, via: "pay-page" });
  if (!r.ok) return refusal(r.reason);
  return { ok: true };
}

/** Confirm a direct payment was received. Authorised for an org admin OR
 *  the org's money collector (paymentHolderId) — the collector is often
 *  not an admin (e.g. Elvin collects for Sutton, Kemal owns). */
export async function confirmDirectPayment(matchId: string, userId: string): Promise<{ ok: true }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireMatchCollectorOrAdmin(session.user.id, matchId);

  await db.attendance.update({
    where: { matchId_userId: { matchId, userId } },
    data: { paidAt: new Date(), directConfirmedByUserId: session.user.id, directPendingAt: null },
  });
  revalidatePath(`/collect/${matchId}`);
  return { ok: true };
}

/** "Mark free" on /collect (2026-10-16): give this player a free place on
 *  this match. Organiser or money collector only, as "Mark received".
 *  Never touches a paid row; idempotent (`waiveMatchFee`). A refusal the
 *  page can show is returned, not thrown (Next hides thrown messages). */
export async function markFeeWaived(
  matchId: string,
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: "already-paid" | "monthly" | "not-in-squad" | "unchanged" | "collector" }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireMatchCollectorOrAdmin(session.user.id, matchId);
  const outcome = await waiveMatchFee({ matchId, userId, byUserId: session.user.id, now: new Date() });
  revalidatePath(`/collect/${matchId}`);
  return outcome === "waived" || outcome === "already-free" ? { ok: true } : { ok: false, reason: outcome };
}

/** "Undo free" on /collect: take a mistaken free place back. The daily
 *  chase picks the player up again; nothing is sent from here. */
export async function undoFeeWaived(matchId: string, userId: string): Promise<{ ok: boolean }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await requireMatchCollectorOrAdmin(session.user.id, matchId);
  const ok = await unwaiveMatchFee({ matchId, userId });
  revalidatePath(`/collect/${matchId}`);
  return { ok };
}

/** Throws unless `userId` is an org admin or the org's money collector for
 *  the match's org. Shared by the collector-facing confirm flow. */
export async function requireMatchCollectorOrAdmin(userId: string, matchId: string): Promise<string> {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { activity: { select: { org: { select: { id: true, paymentHolderId: true } } } } },
  });
  if (!match) throw new Error("Match not found");
  const org = match.activity.org;
  if (org.paymentHolderId === userId) return org.id; // collector
  await requireOrgAdmin(userId, org.id); // else must be an admin (throws otherwise)
  return org.id;
}
