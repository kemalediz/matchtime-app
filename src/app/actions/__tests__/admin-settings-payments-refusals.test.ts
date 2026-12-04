/**
 * THE SETTINGS PAGE'S MONEY REFUSALS ARE RETURNED, NOT THROWN (2026-12-04).
 *
 * In a production build Next replaces a thrown server action's message
 * with "An error occurred in the Server Components render", so the page
 * toasted that line instead of the reason. A refusal the admin can meet
 * (pick a member with a phone, connect a bank first) now comes back as
 * `{ ok: false, error }`, in the club's language, with nothing written.
 * Not signed in, Stripe not configured and Stripe failures still throw;
 * the page shows its own fallback for those. Same pattern as the player
 * pay refusals (pay-action-refusals.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/strings.en";
import { tr } from "@/lib/i18n/strings.tr";

const authMock = vi.fn();
const orgFindUnique = vi.fn();
const orgUpdate = vi.fn();
const membershipFindUnique = vi.fn();
const createDashboardLoginLink = vi.fn();
const onBillingContactChanged = vi.fn();
const stripeConfigured = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    organisation: {
      findUnique: (...a: unknown[]) => orgFindUnique(...a),
      update: (...a: unknown[]) => orgUpdate(...a),
    },
    membership: { findUnique: (...a: unknown[]) => membershipFindUnique(...a) },
  },
}));
vi.mock("@/lib/stripe", () => ({
  isStripeConfigured: () => stripeConfigured(),
  createConnectAccount: vi.fn(),
  createOnboardingLink: vi.fn(),
  createDashboardLoginLink: (...a: unknown[]) => createDashboardLoginLink(...a),
  accountChargesEnabled: vi.fn(),
  createCheckoutSession: vi.fn(),
}));
vi.mock("@/lib/club-billing-dms", () => ({ onBillingContactChanged: (...a: unknown[]) => onBillingContactChanged(...a) }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin: vi.fn() }));
vi.mock("@/lib/fee-waiver", () => ({ waiveMatchFee: vi.fn(), unwaiveMatchFee: vi.fn() }));
vi.mock("@/lib/direct-payment", () => ({ resolvePayContext: vi.fn(), markDirectPaymentPending: vi.fn() }));
vi.mock("@/lib/payments-live-announce", () => ({
  announcePaymentsLiveIfJustLive: vi.fn(),
  readPaymentLiveState: vi.fn(),
}));

import { openCollectorDashboard, setPaymentHolder } from "@/app/actions/payments";

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: "u-admin" } });
  stripeConfigured.mockReturnValue(true);
  orgFindUnique.mockResolvedValue({ language: "en", stripeConnectAccountId: "acct_1" });
  orgUpdate.mockResolvedValue({});
  membershipFindUnique.mockResolvedValue({ user: { name: "Cole", phoneNumber: "+447700900003" } });
  createDashboardLoginLink.mockResolvedValue("https://connect.stripe.test/express/1");
  onBillingContactChanged.mockResolvedValue("queued");
});

describe("setPaymentHolder", () => {
  it("saves a member with a phone", async () => {
    await expect(setPaymentHolder("org-1", "u-cole")).resolves.toEqual({ ok: true, name: "Cole" });
    expect(orgUpdate).toHaveBeenCalledTimes(1);
  });

  it("returns 'not a member' in the club's language and writes nothing", async () => {
    membershipFindUnique.mockResolvedValue(null);
    await expect(setPaymentHolder("org-1", "u-x")).resolves.toEqual({ ok: false, error: en.st_collector_not_member });
    expect(orgUpdate).not.toHaveBeenCalled();
    expect(onBillingContactChanged).not.toHaveBeenCalled();
  });

  it("returns 'no phone' in Turkish for a Turkish club and writes nothing", async () => {
    orgFindUnique.mockResolvedValue({ language: "tr" });
    membershipFindUnique.mockResolvedValue({ user: { name: "Nophone", phoneNumber: null } });
    await expect(setPaymentHolder("org-1", "u-x")).resolves.toEqual({ ok: false, error: tr.st_collector_no_phone });
    expect(orgUpdate).not.toHaveBeenCalled();
    expect(onBillingContactChanged).not.toHaveBeenCalled();
  });

  it("still throws when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);
    await expect(setPaymentHolder("org-1", "u-cole")).rejects.toThrow(/authenticated/i);
    expect(orgUpdate).not.toHaveBeenCalled();
  });
});

describe("openCollectorDashboard", () => {
  it("returns the Stripe dashboard link", async () => {
    await expect(openCollectorDashboard("org-1")).resolves.toEqual({ url: "https://connect.stripe.test/express/1" });
  });

  it("returns 'no connected bank yet' as a refusal, never a link", async () => {
    orgFindUnique.mockResolvedValue({ language: "tr", stripeConnectAccountId: null });
    await expect(openCollectorDashboard("org-1")).resolves.toEqual({ ok: false, error: tr.st_bank_none_yet });
    expect(createDashboardLoginLink).not.toHaveBeenCalled();
  });

  it("still throws when Stripe is not configured or Stripe itself fails", async () => {
    stripeConfigured.mockReturnValue(false);
    await expect(openCollectorDashboard("org-1")).rejects.toThrow();
    stripeConfigured.mockReturnValue(true);
    createDashboardLoginLink.mockRejectedValue(new Error("stripe down"));
    await expect(openCollectorDashboard("org-1")).rejects.toThrow("stripe down");
  });
});
