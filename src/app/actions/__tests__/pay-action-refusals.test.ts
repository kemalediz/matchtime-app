/**
 * THE PAY PAGE'S REFUSALS ARE RETURNED, NOT THROWN (2026-12-04).
 *
 * A player opened the pay page of a club whose organiser had not finished
 * connecting their bank. `payByMethod` threw "The organiser hasn't
 * finished connecting their bank yet" and the page toasted `err.message`;
 * in a production build Next replaces a thrown server action message with
 * "An error occurred in the Server Components render", so the player saw
 * that instead. Caught by e2e/web/pay.spec.ts run against `next start`.
 *
 * Every refusal meant for the player now comes back as
 * `{ ok: false, error }`. Internal failures (not signed in, Stripe itself
 * failing) are still thrown: the page shows its own fallback for those.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.fn();
const resolvePayContext = vi.fn();
const markDirectPaymentPending = vi.fn();
const createCheckoutSession = vi.fn();
const attendanceUpdate = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: async () => ({ name: "Pat Player" }) },
    attendance: { update: (...a: unknown[]) => attendanceUpdate(...a) },
  },
}));
vi.mock("@/lib/direct-payment", () => ({
  resolvePayContext: (...a: unknown[]) => resolvePayContext(...a),
  markDirectPaymentPending: (...a: unknown[]) => markDirectPaymentPending(...a),
}));
vi.mock("@/lib/stripe", () => ({
  isStripeConfigured: () => true,
  createConnectAccount: vi.fn(),
  createOnboardingLink: vi.fn(),
  createDashboardLoginLink: vi.fn(),
  accountChargesEnabled: vi.fn(),
  createCheckoutSession: (...a: unknown[]) => createCheckoutSession(...a),
}));
vi.mock("@/lib/club-billing-dms", () => ({ onBillingContactChanged: vi.fn() }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin: vi.fn() }));
vi.mock("@/lib/fee-waiver", () => ({ waiveMatchFee: vi.fn(), unwaiveMatchFee: vi.fn() }));
vi.mock("@/lib/payments-live-announce", () => ({
  announcePaymentsLiveIfJustLive: vi.fn(),
  readPaymentLiveState: vi.fn(),
}));

import { payByMethod, payDirect } from "@/app/actions/payments";

const BANK_NOT_READY = "The organiser hasn't finished connecting their bank yet";

function payCtx(org: Partial<Record<string, unknown>> = {}) {
  return {
    ok: true as const,
    match: { id: "m-1", date: new Date("2026-12-10T19:00:00Z"), activity: { name: "Thursday 7s" } },
    org: {
      id: "org-1",
      payMethodCard: true,
      payMethodPayByBank: true,
      payMethodDirect: true,
      stripeConnectAccountId: "acct_1",
      stripeChargesEnabled: true,
      ...org,
    },
    attendance: {},
    base: 8,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: "u-1" } });
  resolvePayContext.mockResolvedValue(payCtx());
  createCheckoutSession.mockResolvedValue("https://checkout.stripe.test/s/1");
  attendanceUpdate.mockResolvedValue({});
});

describe("payByMethod", () => {
  it("returns the bank-not-connected refusal when the club has charges on but no Connect account", async () => {
    // The e2e pay world: stripeChargesEnabled, no stripeConnectAccountId.
    resolvePayContext.mockResolvedValue(payCtx({ stripeConnectAccountId: null }));
    await expect(payByMethod("m-1", "card")).resolves.toEqual({ ok: false, error: BANK_NOT_READY });
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(attendanceUpdate).not.toHaveBeenCalled();
  });

  it("returns the bank-not-connected refusal while Stripe cannot yet charge", async () => {
    resolvePayContext.mockResolvedValue(payCtx({ stripeChargesEnabled: false }));
    await expect(payByMethod("m-1", "pay_by_bank")).resolves.toEqual({ ok: false, error: BANK_NOT_READY });
  });

  it("returns a refusal when the chosen method is switched off", async () => {
    resolvePayContext.mockResolvedValue(payCtx({ payMethodCard: false }));
    await expect(payByMethod("m-1", "card")).resolves.toEqual({ ok: false, error: "Card payments are off" });
    resolvePayContext.mockResolvedValue(payCtx({ payMethodPayByBank: false }));
    await expect(payByMethod("m-1", "pay_by_bank")).resolves.toEqual({ ok: false, error: "Pay by Bank is off" });
  });

  it("returns the shared guard's sentence (already paid, no fee, not in the squad)", async () => {
    resolvePayContext.mockResolvedValue({ ok: false, reason: "You're already paid for this match, nothing more to do. Thanks!" });
    await expect(payByMethod("m-1", "card")).resolves.toEqual({
      ok: false,
      error: "You're already paid for this match, nothing more to do. Thanks!",
    });
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it("returns { ok: true, url } on success", async () => {
    await expect(payByMethod("m-1", "card", 2)).resolves.toEqual({ ok: true, url: "https://checkout.stripe.test/s/1" });
    expect(attendanceUpdate).toHaveBeenCalledTimes(1);
  });

  it("still throws when not signed in (internal, not a player refusal)", async () => {
    authMock.mockResolvedValue(null);
    await expect(payByMethod("m-1", "card")).rejects.toThrow(/Not authenticated/);
  });

  it("still throws when Stripe itself fails, so the page shows its own fallback", async () => {
    createCheckoutSession.mockRejectedValue(new Error("STRIPE_SECRET_KEY is not set"));
    await expect(payByMethod("m-1", "card")).rejects.toThrow(/STRIPE_SECRET_KEY/);
  });
});

describe("payDirect", () => {
  it("returns the shared guard's refusal instead of throwing it", async () => {
    markDirectPaymentPending.mockResolvedValue({ ok: false, reason: "Direct payment is off" });
    await expect(payDirect("m-1", 1)).resolves.toEqual({ ok: false, error: "Direct payment is off" });
  });

  it("returns { ok: true } on success", async () => {
    markDirectPaymentPending.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      amount: 8,
      quantity: 1,
      collectorNotified: true,
    });
    await expect(payDirect("m-1", 1)).resolves.toEqual({ ok: true });
    expect(markDirectPaymentPending).toHaveBeenCalledWith({ userId: "u-1", matchId: "m-1", quantity: 1, via: "pay-page" });
  });

  it("still throws when not signed in", async () => {
    authMock.mockResolvedValue(null);
    await expect(payDirect("m-1")).rejects.toThrow(/Not authenticated/);
  });
});
