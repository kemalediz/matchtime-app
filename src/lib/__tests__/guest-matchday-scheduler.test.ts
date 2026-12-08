/**
 * THE GUEST'S MATCH-DAY DM, THROUGH THE SCHEDULER (Kemal, 8 Dec 2026).
 *
 * Driven through the real `computeDuePosts` with Prisma mocked (the harness
 * of format-up-scheduler.test.ts). The scheduler emits one DM per confirmed
 * guest at 17:00 London on match day, keyed `<matchId>:guest-matchday:<id>`,
 * and never again once the key is claimed. No model, no network.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Overrides = Record<string, Record<string, (...a: unknown[]) => unknown>>;
const overrides: Overrides = {};

function defaultFor(method: string) {
  if (method === "findMany" || method === "groupBy") return async () => [];
  if (method === "count") return async () => 0;
  if (method === "findFirst" || method === "findUnique") return async () => null;
  return async () => ({});
}

vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy({}, { get: (_t2, method: string) => overrides[model]?.[method] ?? defaultFor(method) }),
    },
  ),
}));

const features: Record<string, unknown> = {
  botEnabled: true,
  attendance: true,
  bench: true,
  teamBalancing: true,
  momVoting: true,
  playerRating: true,
  reminders: true,
  statsQa: true,
  paymentTracking: false,
  paymentCollection: false,
  squadFromList: false,
  language: "en",
  rollingSquad: false,
  benchPickMode: "first-come",
  badgeAnnouncements: false,
  squadMode: "weekly",
};
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ ...features }) }));
vi.mock("@/lib/message-analyzer", () => ({ composeChaseText: async () => null }));
vi.mock("@/lib/admin-channel", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-channel")>()),
  loadAdminChannel: async () => null,
}));
// Where his DM OUT goes is guest-dm-out-route.test.ts's; here it reaches the match.
vi.mock("@/lib/guest-dm-out-route", () => ({ dmOutReachesGuestMatch: async () => true }));

import { computeDuePosts } from "@/lib/bot-scheduler";

const GROUP = "group-sutton@g.us";
const ORG = { id: "org-sutton", whatsappGroupId: GROUP, whatsappBotEnabled: true, paygPricePence: null };
/** Tue 8 Dec 2026, 21:30 London (GMT). */
const KICKOFF = new Date("2026-12-08T21:30:00.000Z");
const MATCH_ID = "m-tue-8-dec";
const KEY = `${MATCH_ID}:guest-matchday:sidney`;

function att(userId: string, i: number) {
  return {
    id: `att-${userId}`,
    userId,
    status: "CONFIRMED",
    position: i + 1,
    paidAt: null,
    directPendingAt: null,
    paymentMethod: null,
    user: { id: userId, name: userId, phoneNumber: `+44770090010${i}` },
  };
}

function game(status = "UPCOMING") {
  return {
    id: MATCH_ID,
    date: KICKOFF,
    status,
    maxPlayers: 14,
    feePerPlayer: 8,
    isHistorical: false,
    activityId: "sutton-tue",
    attendanceDeadline: new Date("2026-12-08T16:30:00.000Z"),
    rollingSeededAt: null,
    rollingSeededFromMatchId: null,
    attendances: ["sidney", "bob"].map(att),
    teamAssignments: [],
    benchConfirmations: [],
    benchSlotOffers: [],
    paymentCredits: [],
    activity: {
      id: "sutton-tue",
      orgId: ORG.id,
      sportId: "sport-7s",
      name: "Football 7-a-side",
      venue: "Goals Sutton",
      feePerPlayer: null,
      feeSplitTotal: false,
      dayOfWeek: 2,
      matchDurationMins: 60,
      minPlayers: 12,
      maxPlayers: null,
      sport: { name: "Football 7-a-side", playersPerTeam: 7, teamLabels: null },
      org: { name: "Sutton FC", paymentCollectionEnabled: false, paymentHolderId: null, teamLabels: null, language: "en" },
    },
  };
}

async function run(now: Date, m: unknown = game(), sent: string[] = []) {
  overrides.organisation = { findFirst: async () => ORG, findUnique: async () => ORG, findMany: async () => [] };
  overrides.match = { findMany: async () => [m] };
  overrides.sentNotification = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { key?: { startsWith?: string } } }).where ?? {};
      if (where.key?.startsWith) return [];
      return sent.map((key) => ({ key, targetUser: null, createdAt: new Date(0) }));
    },
  };
  overrides.sport = { findUnique: async () => ({ name: "Football 7-a-side" }) };
  overrides.activity = { count: async () => 0, findMany: async () => [] };
  overrides.membership = {
    findFirst: async () => null,
    // Sidney is this match's pool guest; Bob is a member.
    findMany: async (args: unknown) => {
      // Honours the club filter: a guest row is read for THIS club only, so
      // dropping `orgId` from the read would find nothing here and fail.
      const where = (args as { where?: { guestMatchId?: string; orgId?: string } }).where ?? {};
      return where.guestMatchId === MATCH_ID && where.orgId === ORG.id ? [{ userId: "sidney", guestFromOrgId: null, subMatchInviteDm: true }] : [];
    },
  };
  const res = await computeDuePosts(GROUP, now);
  return ((res?.instructions ?? []) as Array<{ kind: string; key?: string; text?: string; phone?: string }>).filter((i) => i.key?.includes(":guest-matchday:"));
}

beforeEach(() => {
  for (const k of Object.keys(overrides)) delete overrides[k];
});

describe("the guest's match-day DM in the scheduler", () => {
  it("17:00 London on match day: one DM to the guest, none to the member", async () => {
    const out = await run(new Date("2026-12-08T17:02:00.000Z"));
    expect(out).toEqual([
      {
        kind: "dm",
        key: KEY,
        matchId: MATCH_ID,
        targetUser: "sidney",
        phone: "447700900100",
        text: "⚽ Reminder: you're playing for *Sutton FC*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game. Can't make it after all? Reply *OUT* here.",
      },
    ]);
  });

  it("the morning of match day: not yet", async () => {
    expect(await run(new Date("2026-12-08T10:00:00.000Z"))).toEqual([]);
  });

  it("claimed already: not again", async () => {
    expect(await run(new Date("2026-12-08T18:00:00.000Z"), game(), [KEY])).toEqual([]);
  });

  it("a cancelled match: nothing", async () => {
    expect(await run(new Date("2026-12-08T17:02:00.000Z"), game("CANCELLED"))).toEqual([]);
  });
});
