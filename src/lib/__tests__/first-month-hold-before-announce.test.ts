/**
 * A club's FIRST monthly month is held for its organiser (`tellMonthHeld`)
 * when its list is due, 10:00 London N days before the month's first game.
 * The group announcement for that first game is due from 09:00 (more than
 * 24 hours ahead, the next game). Found by the Vets sandbox (scenario A2,
 * 14 Dec 2026): Mon 4 Jan 2027 was announced to the group at 09:00 on Mon
 * 28 Dec, an hour before the 10:00 poll held January and told the
 * organiser "Until then I post nothing about January".
 *
 * The scheduler only knew a month was held once the held key existed. A
 * first month that WILL be held (no month before it to carry regulars
 * from, its first game still to come) now counts as held from the start,
 * so nothing goes to the group before the hold decision. The organiser's
 * notice keeps its own time (10:00, list due).
 *
 * Driven through the real `computeDuePosts` and `openDueMonthLists` with
 * Prisma mocked (the proxy of announce-monthly-club.test.ts).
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
  squadMode: "monthly",
};
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ ...features }) }));
vi.mock("@/lib/message-analyzer", () => ({ composeChaseText: async () => null }));
const notices: string[] = [];
vi.mock("@/lib/admin-channel", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-channel")>()),
  loadAdminChannel: async () => null,
  sendAdminNotice: async (a: { text: (link: string, audience: string) => string }) => {
    notices.push(a.text("https://x/t", "dm"));
    return { channel: "dm", queued: 1 };
  },
}));

import { computeDuePosts } from "@/lib/bot-scheduler";
import { openDueMonthLists } from "@/lib/month-signup";

const GROUP = "group-vets@g.us";
const ORG = {
  id: "org-vets",
  whatsappGroupId: GROUP,
  whatsappBotEnabled: true,
  paygPricePence: null,
  squadMode: "monthly",
  monthListOpensDaysBefore: 7,
  seasonBreakMonths: [] as string[],
  language: "en",
  approvalStatus: "approved",
  dormantAt: null,
  billingStatus: null,
};
const VENUE = "Oaks Park High School football field";
const ACTIVITY = { id: "vets-mon", venue: VENUE, dayOfWeek: 1, time: "20:30", deadlineHours: 2, pausedUntil: null, sport: { playersPerTeam: 7 } };

function match(date: Date, id: string) {
  return {
    id,
    date,
    status: "UPCOMING",
    maxPlayers: 14,
    isHistorical: false,
    activityId: "vets-mon",
    attendanceDeadline: new Date(date.getTime() - 2 * 3_600_000),
    rollingSeededAt: null,
    rollingSeededFromMatchId: null,
    attendances: [] as unknown[],
    teamAssignments: [] as unknown[],
    benchConfirmations: [] as unknown[],
    benchSlotOffers: [] as unknown[],
    paymentCredits: [] as unknown[],
    activity: {
      id: "vets-mon",
      orgId: ORG.id,
      name: "Football 7-a-side",
      venue: VENUE,
      dayOfWeek: 1,
      matchDurationMins: 60,
      sport: { name: "Football 7-a-side", playersPerTeam: 7, teamLabels: null },
      org: { paymentCollectionEnabled: false, paymentHolderId: null, teamLabels: null, language: "en" },
    },
  };
}

/** Mon 4 Jan 2027 20:30 London (GMT): January's first game. */
const JAN_4 = new Date("2027-01-04T20:30:00.000Z");
/** Mon 28 Dec 2026, 09:00 London: the announce window opens, the list is not due yet. */
const DEC_28_0900 = new Date("2026-12-28T09:00:00.000Z");
/** Same day, 10:00 London: January's list is due (7 days before), so January is held. */
const DEC_28_1000 = new Date("2026-12-28T10:00:00.000Z");

/** The sent-notification rows, by key (held keys and claimed posts). */
const rows = new Map<string, Date>();
/** A month the fixture had before (a carry source): January is then not the first. */
let priorMonth: { id: string; monthStart: Date; activityId: string; activity: { venue: string; dayOfWeek: number } } | null = null;

function world(matches: unknown[]) {
  overrides.organisation = { findFirst: async () => ORG, findUnique: async () => ORG };
  overrides.match = { findMany: async () => matches };
  overrides.squadMonth = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { status?: unknown; monthStart?: { in?: Date[] } } }).where ?? {};
      // The planner's read (no status filter): the fixture's months.
      if (where.status === undefined && where.monthStart?.in && priorMonth) {
        return where.monthStart.in.some((d) => d.getTime() === priorMonth!.monthStart.getTime()) ? [priorMonth] : [];
      }
      return [];
    },
  };
  overrides.sentNotification = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { key?: { startsWith?: string } } }).where ?? {};
      const p = where.key?.startsWith;
      if (p) return [...rows.keys()].filter((k) => k.startsWith(p)).map((key) => ({ key }));
      return [...rows.entries()].map(([key, createdAt]) => ({ key, targetUser: null, createdAt }));
    },
    findUnique: async (args: unknown) => {
      const key = (args as { where: { key: string } }).where.key;
      return rows.has(key) ? { id: key, createdAt: rows.get(key)! } : null;
    },
    create: async (args: unknown) => {
      const key = (args as { data: { key: string } }).data.key;
      if (rows.has(key)) throw Object.assign(new Error("unique"), { code: "P2002" });
      rows.set(key, new Date());
      return { key };
    },
  };
  overrides.activity = {
    count: async () => 0,
    findMany: async () => [ACTIVITY],
  };
  overrides.membership = { findFirst: async () => ({ userId: "u-owner" }) };
  overrides.user = { findUnique: async () => ({ name: "Davide Rossi" }) };
}

async function poll(now: Date) {
  const res = await computeDuePosts(GROUP, now);
  return res?.instructions ?? [];
}
const groupPosts = (out: Awaited<ReturnType<typeof poll>>) => out.filter((i) => i.kind === "group-message" || i.kind === "group-poll");

beforeEach(() => {
  for (const k of Object.keys(overrides)) delete overrides[k];
  rows.clear();
  notices.length = 0;
  priorMonth = null;
});

describe("a club's first monthly month: the hold comes before any group announcement", () => {
  it("09:00, a week before January's first game, the list not due yet: nothing to the group", async () => {
    world([match(JAN_4, "m-jan-4")]);
    const out = await poll(DEC_28_0900);
    expect(out.find((i) => i.key === "m-jan-4:announce-match")).toBeUndefined();
    expect(groupPosts(out)).toEqual([]);
  });

  it("the same order as the Pi: 09:00 poll, 10:00 hold (one notice to the organiser), 10:30 poll: the group never hears of January", async () => {
    world([match(JAN_4, "m-jan-4")]);
    const at0900 = await poll(DEC_28_0900);
    expect(await openDueMonthLists(ORG.id, DEC_28_1000)).toEqual([]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("January");
    expect([...rows.keys()].some((k) => k.includes(":held:2027-01-01:vets-mon"))).toBe(true);
    const at1030 = await poll(new Date(DEC_28_1000.getTime() + 30 * 60_000));
    expect(groupPosts([...at0900, ...at1030])).toEqual([]);
  });

  it("days before the list is due (a club whose list opens 3 days before): still nothing to the group", async () => {
    world([match(JAN_4, "m-jan-4")]);
    const before = ORG.monthListOpensDaysBefore;
    ORG.monthListOpensDaysBefore = 3;
    try {
      expect(groupPosts(await poll(DEC_28_0900))).toEqual([]);
    } finally {
      ORG.monthListOpensDaysBefore = before;
    }
  });

  it("NOT a first month (the fixture had December): January is not held, so the no-month announcement goes as before", async () => {
    priorMonth = { id: "month-dec", monthStart: new Date("2026-12-01T00:00:00.000Z"), activityId: "vets-mon", activity: { venue: VENUE, dayOfWeek: 1 } };
    world([match(JAN_4, "m-jan-4")]);
    const out = await poll(DEC_28_0900);
    expect(out.find((i) => i.key === "m-jan-4:announce-match")).toBeDefined();
  });

  it("a first month already under way (its first game played before the club went monthly): never held, so the monthly announcement goes (scenario A)", async () => {
    // Mon 11 Jan; polled Tue 5 Jan 09:00, after January's first game (4 Jan).
    world([match(new Date("2027-01-11T20:30:00.000Z"), "m-jan-11")]);
    const out = await poll(new Date("2027-01-05T09:00:00.000Z"));
    const a = out.find((i) => i.key === "m-jan-11:announce-match") as { text: string } | undefined;
    expect(a).toBeDefined();
    expect(a!.text).toContain("Davide will post the month's list");
  });
});
