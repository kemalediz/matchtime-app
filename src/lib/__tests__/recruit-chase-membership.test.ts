/**
 * Who the 3h recruit chase may follow up (review of e6c02f25, 2026-12-15).
 *
 * The chase reads `recruit-dm` invites from BOTH senders: the recent-players
 * blast (current members only) and "DM these people" (inviteNamedPeople),
 * which deliberately invites someone with NO membership here. So the chase
 * skips only people whose membership HERE exists and says no: left, removed
 * by an organiser, a guest, or opted out. An outsider with no row here stays
 * chaseable, as inviteNamedPeople classifies him.
 *
 * Driven through the real `computeDuePosts` with Prisma mocked (the proxy
 * pattern of rolling-squad-scheduler.test.ts).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { recruitChaseSkippedIds } from "@/lib/recruit-eligibility";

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

vi.mock("@/lib/org-features", () => ({
  getOrgFeatures: async () => ({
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
  }),
}));
vi.mock("@/lib/message-analyzer", () => ({ composeChaseText: async () => "MODEL TEXT" }));

import { computeDuePosts } from "@/lib/bot-scheduler";

const GROUP = "group-sutton@g.us";
const ORG = { id: "org-sutton", whatsappGroupId: GROUP, whatsappBotEnabled: true };
/** Fri 9 Oct 2026, 20:30 London. */
const KICKOFF = new Date("2026-10-09T19:30:00.000Z");
/** Mon 5 Oct 2026, 14:05 London: sociable, well before the deadline. */
const NOW = new Date("2026-10-05T13:05:00.000Z");
const INVITED_AT = new Date(NOW.getTime() - 5 * 60 * 60 * 1000);

const PEOPLE = ["outsider", "current", "leaver", "removed", "guest", "optout"];

const row = (userId: string, extra: Record<string, unknown> = {}) => ({
  userId,
  subMatchInviteDm: true,
  leftAt: null,
  removedByOrganiserAt: null,
  guestMatchId: null,
  ...extra,
});
// This club's membership rows; "outsider" has none here.
const ROWS = [
  row("current"),
  row("leaver", { leftAt: new Date("2026-10-01") }),
  row("removed", { removedByOrganiserAt: new Date("2026-10-01") }),
  row("guest", { guestMatchId: "m-old" }),
  row("optout", { subMatchInviteDm: false }),
];

function setWorld() {
  for (const k of Object.keys(overrides)) delete overrides[k];
  overrides.organisation = { findFirst: async () => ORG };
  overrides.match = {
    findMany: async () => [
      {
        id: "m-fri",
        date: KICKOFF,
        status: "UPCOMING",
        maxPlayers: 14,
        isHistorical: false,
        activityId: "fri",
        attendanceDeadline: new Date(KICKOFF.getTime() - 5 * 60 * 60 * 1000),
        rollingSeededAt: null,
        rollingSeededFromMatchId: null,
        attendances: [],
        teamAssignments: [],
        benchConfirmations: [],
        benchSlotOffers: [],
        activity: {
          id: "fri",
          orgId: ORG.id,
          name: "Friday 7-a-side",
          venue: "Powerleague",
          dayOfWeek: 5,
          matchDurationMins: 60,
          sport: { name: "Football 7-a-side", playersPerTeam: 7, teamLabels: null },
          org: { paymentCollectionEnabled: false, paymentHolderId: null, teamLabels: null, language: "en" },
        },
      },
    ],
  };
  overrides.sentNotification = {
    findMany: async (args: unknown) =>
      (args as { where?: { kind?: string } }).where?.kind === "recruit-dm"
        ? PEOPLE.map((targetUser) => ({ targetUser, createdAt: INVITED_AT }))
        : [],
  };
  overrides.user = {
    findMany: async () => PEOPLE.map((id, i) => ({ id, name: id, phoneNumber: `+44770090000${i}` })),
  };
  overrides.membership = {
    findMany: async (args: unknown) => {
      const w = (args as { where?: { orgId?: string; userId?: { in?: string[] } } }).where ?? {};
      if (w.orgId !== ORG.id || !w.userId?.in) return [];
      return ROWS.filter((r) => w.userId!.in!.includes(r.userId));
    },
  };
  overrides.activity = { count: async () => 0 };
}

beforeEach(() => setWorld());

describe("the recruit chase and this club's memberships", () => {
  it("chases the current member and the named outsider with no row here; not the leaver, removed, guest or opted-out", async () => {
    const res = await computeDuePosts(GROUP, NOW);
    const chased = (res?.instructions ?? [])
      .map((i) => i.key)
      .filter((k) => k.includes(":recruit-chase:"))
      .map((k) => k.split(":recruit-chase:")[1])
      .sort();
    expect(chased).toEqual(["current", "outsider"]);
  });
});

describe("recruitChaseSkippedIds", () => {
  it("skips only a membership here that says no", () => {
    const skipped = recruitChaseSkippedIds(ROWS);
    expect([...skipped].sort()).toEqual(["guest", "leaver", "optout", "removed"]);
    expect(skipped.has("outsider")).toBe(false);
    expect(skipped.has("current")).toBe(false);
  });
});
