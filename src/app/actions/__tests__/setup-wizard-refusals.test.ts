/**
 * THE SETUP WIZARD AND FINISH-SETUP REFUSALS ARE RETURNED, NOT THROWN
 * (2026-12-04).
 *
 * /onboarding and /finish-setup/<id> toasted (or showed) `err.message`.
 * In a production build Next replaces a thrown server action's message
 * with "An error occurred in the Server Components render", so the
 * organiser never read why. A refusal they can meet now comes back as
 * `{ ok: false, error }` with nothing written; not signed in and anything
 * unexpected still throw, and the page shows its own fallback.
 *
 * db / auth / org / next-cache are mocked. No live DB, no model: $0.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  authed: true,
  admin: true,
  orgBySlug: null as null | { id: string },
  session: null as null | { id: string; orgId: string | null; enrichmentStatus: string },
  transaction: vi.fn(),
  sessionUpdate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => (m.authed ? { user: { id: "owner-a" } } : null) }));
vi.mock("@/lib/org", () => ({
  requireOrgAdmin: async () => {
    if (!m.admin) throw new Error("Admin access required");
  },
  setCurrentOrgId: async () => undefined,
}));
vi.mock("@/lib/self-join-flag", () => ({ selfJoinEnabledForRequest: async () => false }));
vi.mock("@/lib/venue-location", () => ({ dropOrphanPin: vi.fn() }));
vi.mock("@/lib/venue-location-schedule", () => ({ scheduleVenueResolve: vi.fn(), scheduleVenueResolveForOrg: vi.fn() }));
vi.mock("@/lib/ai-budget", () => ({ onboardingUserKey: () => "k", withOrgAiBudget: async () => null }));
vi.mock("@/lib/onboarding-analyzer", () => ({ analyzeForOnboarding: vi.fn() }));
vi.mock("@/app/actions/players", () => ({ updatePlayerPhone: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    organisation: { findUnique: async () => m.orgBySlug },
    user: { findMany: async () => [], findUnique: async () => null },
    onboardingSession: { findUnique: async () => m.session, update: (...a: unknown[]) => m.sessionUpdate(...a) },
    activity: { findFirst: async () => null },
    $transaction: (...a: unknown[]) => m.transaction(...a),
  },
}));

import { createOrgFromWizard, parseChatUpload } from "@/app/actions/onboarding";
import { applyEnrichment } from "@/app/actions/finish-setup";
import { VENUE_TOO_SHORT } from "@/lib/activity-update";

const ACTIVITY = { sportKey: "football-7aside", name: "Tuesday 7s", dayOfWeek: 2, time: "21:30", venue: "Goals Wembley", matchDurationMins: 60 };
const wizard = (over: Record<string, unknown> = {}) => ({
  orgName: "Riverside FC",
  players: [{ name: "Ali" }],
  activity: ACTIVITY,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.authed = true;
  m.admin = true;
  m.orgBySlug = null;
  m.session = { id: "onb", orgId: "club", enrichmentStatus: "proposed" };
  m.transaction.mockRejectedValue(new Error("reached the transaction"));
});

describe("createOrgFromWizard", () => {
  it.each([
    ["a missing club name", wizard({ orgName: " " }), "Organisation name is required"],
    ["no players", wizard({ players: [] }), "Add at least one player"],
    ["a time that is not HH:MM", wizard({ activity: { ...ACTIVITY, time: "9pm" } }), "Time must be HH:MM"],
    ["a one-letter venue", wizard({ activity: { ...ACTIVITY, venue: "G" } }), VENUE_TOO_SHORT],
  ])("returns %s as a refusal and creates nothing", async (_label, input, error) => {
    await expect(createOrgFromWizard(input as never)).resolves.toEqual({ ok: false, error });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("returns a taken name as a refusal and creates nothing", async () => {
    m.orgBySlug = { id: "org-old" };
    await expect(createOrgFromWizard(wizard() as never)).resolves.toEqual({
      ok: false,
      error: '"riverside-fc" is already taken. Pick a different organisation name.',
    });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("still throws when nobody is signed in", async () => {
    m.authed = false;
    await expect(createOrgFromWizard(wizard() as never)).rejects.toThrow(/authenticated/i);
  });
});

describe("parseChatUpload", () => {
  it("returns an oversized export as a refusal", async () => {
    const r = await parseChatUpload("x".repeat(5 * 1024 * 1024 + 1));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/too large/i) });
  });
});

describe("applyEnrichment", () => {
  const input = { sessionId: "onb", players: [], phones: [], schedule: { dayOfWeek: null, time: null, venue: null, playersPerSide: null } };

  // A session id is a guessable path segment: a missing session, one with
  // no club, and somebody else's club's session all fail the SAME way
  // (the admin check's own error), so a signed-in stranger cannot tell
  // which ids exist. The page itself already says "expired or not found"
  // on load; the form shows its fallback for this.
  it("fails a missing session exactly like a session the caller does not administer", async () => {
    m.admin = false;
    const notAdmin = await applyEnrichment(input).catch((e: Error) => e.message);
    m.admin = true;
    m.session = null;
    const missing = await applyEnrichment(input).catch((e: Error) => e.message);
    m.session = { id: "onb", orgId: null, enrichmentStatus: "proposed" };
    const noClub = await applyEnrichment(input).catch((e: Error) => e.message);
    expect(notAdmin).toBe("Admin access required");
    expect(missing).toBe(notAdmin);
    expect(noClub).toBe(notAdmin);
    expect(m.sessionUpdate).not.toHaveBeenCalled();
  });

  it("still throws when nobody is signed in", async () => {
    m.authed = false;
    await expect(applyEnrichment(input)).rejects.toThrow(/authenticated/i);
  });
});
