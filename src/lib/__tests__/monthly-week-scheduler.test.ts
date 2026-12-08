/**
 * Monthly squad, slice 5, in the scheduler
 * (MDs/monthly-squad-plan-2026-10-05.md, 5.3, 5.4 and 5.6), driven through
 * the real `computeDuePosts` with Prisma mocked (the proxy pattern of
 * rolling-squad-scheduler.test.ts).
 *
 * TWO HALVES, and the first is the one that protects a live club:
 *
 *   WEEKLY  a club on "weekly" (Sutton FC's shape) reads no month, and
 *           every branch slice 5 touched still does what it did: the
 *           17:00 post, the composed chase, the payment poll, the fee
 *           question with the whole squad as headcount, the pay chase to
 *           everyone unpaid, and no PAYG offer for a drop with no bench.
 *   MONTHLY the list post and its limits, the 17:00 post as the month's list
 *           (2026-11-04, never a weekly roster), no composer,
 *           no payment poll, no pay link chase for a regular, the PAYG
 *           pool offer, and the PAYG fee to confirm.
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
  paymentTracking: true,
  paymentCollection: true,
  squadFromList: false,
  language: "en",
  rollingSquad: false,
  benchPickMode: "first-come",
  badgeAnnouncements: false,
};
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ ...features }) }));
// First game free (8 Dec 2026): the rule's reads are pinned in
// first-game-free*.test.ts; here only that the fee question uses the set.
const firstGames = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock("@/lib/first-game-free", () => ({
  firstGameFreeAmong: async () => firstGames.ids,
  firstGameFreeUserIds: async () => new Set<string>(),
  firstGameFreeOnMatch: async () => new Set<string>(),
}));

const composeChaseText = vi.fn(async () => "MODEL TEXT");
vi.mock("@/lib/message-analyzer", () => ({
  composeChaseText: (...a: unknown[]) => composeChaseText(...(a as [])),
}));
vi.mock("@/lib/short-link", () => ({ buildShortMagicLinkUrl: async () => "https://mt.test/l/abc" }));
vi.mock("@/lib/magic-link", () => ({
  signMagicLinkToken: () => "token",
  MAGIC_LINK_TTL: { bookmark: 1, actionNudge: 1 },
}));

import { computeDuePosts } from "@/lib/bot-scheduler";
import { buildWeekList, weekListHash, type WeekMember } from "@/lib/monthly-week-rules";
import { buildPaygPoolDm, buildPaygPoolGroupPost, buildWeekListPost } from "@/lib/monthly-week-copy";
import { buildFeeAskDm, buildFeeConfirmPrompt } from "@/lib/dm-copy";
import { buildSquadCompleteBenchInvite } from "@/lib/bench-offer-copy";

const GROUP = "group-vets@g.us";
const ORG = { id: "org-vets", whatsappGroupId: GROUP, whatsappBotEnabled: true, paygPricePence: 800 };

/** Mon 12 Oct 2026, 20:00 London (19:00 UTC, BST). */
const KICKOFF = new Date("2026-10-12T19:00:00.000Z");
const MONTH_CREATED = new Date("2026-10-06T09:00:00.000Z");
const SEEDED_AT = new Date("2026-10-06T09:05:00.000Z");
/** Thu 8 Oct 2026, 10:00 London. */
const THU_10AM = new Date("2026-10-08T09:00:00.000Z");
/** Thu 8 Oct 2026, 17:05 London. */
const THU_5PM = new Date("2026-10-08T16:05:00.000Z");
/** Mon 12 Oct 2026, 21:30 London: after the final whistle. */
const AFTER_MATCH = new Date("2026-10-12T20:30:00.000Z");

const REGULARS = ["Alex", "Bilal", "Chris", "Dave"];

function att(name: string, i: number, over: Record<string, unknown> = {}) {
  return {
    id: `att-${name}`,
    userId: `u-${name.toLowerCase()}`,
    status: "CONFIRMED",
    position: i + 1,
    paidAt: null,
    directPendingAt: null,
    paymentMethod: "monthly" as string | null,
    user: { id: `u-${name.toLowerCase()}`, name, phoneNumber: `+44770090010${i}` },
    ...over,
  };
}

function match(over: Record<string, unknown> = {}) {
  return {
    id: "m-mon-12-oct",
    date: KICKOFF,
    status: "UPCOMING",
    maxPlayers: 6,
    isHistorical: false,
    activityId: "mon-7",
    attendanceDeadline: new Date(KICKOFF.getTime() - 5 * 60 * 60 * 1000),
    rollingSeededAt: SEEDED_AT,
    rollingSeededFromMatchId: null,
    postMatchEndFlow: true,
    feePerPlayer: null as number | null,
    feePendingConfirm: null as number | null,
    paymentLinksReleasedAt: null as Date | null,
    redScore: null,
    yellowScore: null,
    attendances: REGULARS.map((n, i) => att(n, i)),
    teamAssignments: [] as unknown[],
    benchConfirmations: [] as unknown[],
    benchSlotOffers: [] as Array<{ id: string; replacingUserId: string | null; createdAt: Date }>,
    paymentCredits: [] as unknown[],
    activity: {
      id: "mon-7",
      orgId: ORG.id,
      name: "Monday 3-a-side",
      venue: "Goals",
      dayOfWeek: 1,
      matchDurationMins: 60,
      sport: { name: "Basketball", playersPerTeam: 3, teamLabels: null },
      org: {
        paymentCollectionEnabled: true,
        paymentHolderId: "u-sam",
        paymentTrackingEnabled: true,
        teamLabels: null,
        language: "en",
      },
    },
    ...over,
  };
}

const MEMBERS: WeekMember[] = REGULARS.map((name, i) => ({
  userId: `u-${name.toLowerCase()}`,
  name,
  kind: "regular",
  slot: i + 1,
  paid: i === 2 ? "none" : "claimed",
  absent: false,
  paygDated: false,
}));

function monthRow() {
  return {
    id: "month-oct",
    monthStart: new Date("2026-10-01T00:00:00.000Z"),
    createdAt: MONTH_CREATED,
    startedMidMonthAt: monthStartedAt,
    activity: { orgId: ORG.id, venue: "Goals", dayOfWeek: 1 },
    members: MEMBERS.map((m) => ({
      userId: m.userId,
      kind: m.kind,
      slot: m.slot,
      paidAt: null,
      paidClaimedAt: m.paid === "claimed" ? MONTH_CREATED : null,
      absentMatchIds: [],
      paygMatchIds: [],
      user: { name: m.name },
    })),
  };
}

/** When the organiser started the month here (null: MatchTime opened it). */
let monthStartedAt: Date | null = null;

/** Regulars who have left the group. */
const left = new Set<string>();

interface Shown {
  key: string;
  kind: string;
  createdAt: Date;
}

const monthReads = vi.fn();
const signupReads = vi.fn();
const opsAlerts: Array<Record<string, unknown>> = [];

function setWorld(
  m: ReturnType<typeof match>,
  opts: {
    monthly: boolean;
    sent?: string[];
    shown?: Shown[];
    pool?: Array<{ userId: string; name: string; phone: string | null }>;
    paygPricePence?: number | null;
    monthsThrow?: boolean;
    /** Pool group lines already sent for the match. */
    poolLines?: Date[];
    /** The first fee question's row, as the ack left it. */
    feeAsk?: { waMessageId: string | null; createdAt: Date } | null;
    /** A month of the club still in sign-up (slice 3). */
    signupMonth?: Record<string, unknown>;
    /** A month of the club with a price (slice 4). */
    pricedMonth?: Record<string, unknown>;
  },
) {
  for (const k of Object.keys(overrides)) delete overrides[k];
  features.squadMode = opts.monthly ? "monthly" : undefined;
  monthReads.mockClear();
  signupReads.mockClear();
  overrides.organisation = {
    findFirst: async () => ({ ...ORG, paygPricePence: opts.paygPricePence === undefined ? 800 : opts.paygPricePence }),
  };
  overrides.opsAlert = {
    findFirst: async () => null,
    create: async (a: unknown) => {
      opsAlerts.push((a as { data: Record<string, unknown> }).data);
      return {};
    },
  };
  overrides.match = { findMany: async () => [m] };
  overrides.squadMonth = {
    findMany: async (args: unknown) => {
      // Slices 3 and 4 read the club's live months (`status: { in: [...] }`)
      // ONCE per poll, for a monthly club only. The month in this world is
      // a running one, read by the weekly flow (`status: "running"`).
      const status = (args as { where?: { status?: unknown } }).where?.status;
      if (status && typeof status === "object") {
        signupReads();
        return [opts.signupMonth, opts.pricedMonth].filter(Boolean);
      }
      monthReads();
      if (opts.monthsThrow) throw new Error("the database hiccuped");
      return [monthRow()];
    },
  };
  overrides.sentNotification = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { kind?: string; key?: { startsWith?: string } } }).where ?? {};
      if (where.key?.startsWith?.includes("payg-pool-line")) {
        return [...(opts.poolLines ?? [])].sort((a, b) => b.getTime() - a.getTime()).map((createdAt) => ({ createdAt }));
      }
      if (where.key?.startsWith) {
        return [...(opts.shown ?? [])].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }
      if (where.kind) return [];
      return (opts.sent ?? []).map((key) => ({ key }));
    },
    findUnique: async () => opts.feeAsk ?? null,
  };
  overrides.membership = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { userId?: { in: string[] } } }).where ?? {};
      if (!where.userId) return [];
      const pool = (opts.pool ?? [])
        .filter((p) => where.userId!.in.includes(p.userId))
        .map((p) => ({
          userId: p.userId,
          leftAt: null,
          subMatchInviteDm: true,
          user: { name: p.name, phoneNumber: p.phone, isActive: true },
        }));
      // The month's members who are still in the group (everyone but `left`).
      const regulars = MEMBERS.filter((mm) => where.userId!.in.includes(mm.userId) && !left.has(mm.userId)).map((mm) => ({ userId: mm.userId }));
      return [...pool, ...regulars];
    },
  };
  overrides.attendance = {
    // The PAYG pool's "played per game lately" read.
    findMany: async () => (opts.pool ?? []).map((p) => ({ userId: p.userId })),
  };
  overrides.user = { findUnique: async () => ({ name: "Sam Collector", phoneNumber: "+447700900999" }) };
  overrides.activity = { count: async () => 0 };
}

async function instructions(now: Date) {
  const res = await computeDuePosts(GROUP, now);
  return res?.instructions ?? [];
}

function listText(m: ReturnType<typeof match>, nextSizePerSide: number | null = null): string {
  return buildWeekListPost({
    list: buildWeekList({
      members: MEMBERS,
      rows: m.attendances.map((a) => ({
        userId: a.userId,
        name: a.user.name,
        status: a.status as "CONFIRMED" | "BENCH" | "DROPPED",
        position: a.position,
      })),
      maxPlayers: m.maxPlayers,
    }),
    matchDate: m.date,
    title: m.activity.name,
    paygPricePence: 800,
    nextSizePerSide,
    lang: "en",
  });
}

beforeEach(() => {
  composeChaseText.mockClear();
  left.clear();
  opsAlerts.length = 0;
  monthStartedAt = null;
});

describe("WEEKLY: a club on weekly mode is untouched on every branch slice 5 changed", () => {
  const weekly = (over: Record<string, unknown> = {}) =>
    match({ attendances: REGULARS.map((n, i) => att(n, i, { paymentMethod: null })), rollingSeededAt: null, ...over });

  it("reads no month, and posts no list", async () => {
    setWorld(weekly(), { monthly: false });
    const out = await instructions(THU_10AM);
    expect(monthReads).not.toHaveBeenCalled();
    expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
  });

  it("the 17:00 post still goes out, composed by the model as before", async () => {
    const m = weekly();
    setWorld(m, { monthly: false });
    const out = await instructions(THU_5PM);
    const evening = out.filter((i) => i.key.startsWith(`${m.id}:evening-update:`));
    expect(evening).toHaveLength(1);
    expect((evening[0] as { text: string }).text).toBe("MODEL TEXT");
    expect(composeChaseText).toHaveBeenCalledTimes(1);
  });

  it("the payment poll still goes out when the match ends", async () => {
    const m = weekly();
    setWorld(m, { monthly: false });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key === `${m.id}:payment-poll`)).toBe(true);
  });

  it("the collector is still asked 'how much?', with the whole squad as headcount", async () => {
    const m = weekly();
    setWorld(m, { monthly: false });
    const ask = (await instructions(AFTER_MATCH)).find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
    expect(ask.text).toBe(
      buildFeeAskDm({ collectorName: "Sam Collector", activityName: "Monday 3-a-side", headcount: 4, lang: "en" }),
    );
  });

  it("a free place (2026-10-16): out of the fee question's count, which says how many are free", async () => {
    const m = weekly();
    (m.attendances[1] as Record<string, unknown>).feeWaivedAt = new Date("2026-10-12T19:00:00.000Z");
    setWorld(m, { monthly: false });
    const ask = (await instructions(AFTER_MATCH)).find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
    expect(ask.text).toBe(
      buildFeeAskDm({ collectorName: "Sam Collector", activityName: "Monday 3-a-side", headcount: 3, freeCount: 1, lang: "en" }),
    );
    expect(ask.text).toContain("(3 played)");
    expect(ask.text).toContain("(1 player is on a free place and not counted.)");
  });

  it("a newcomer's first game made free (8 Dec 2026): out of the fee question's count, and counted as free", async () => {
    const m = weekly();
    firstGames.ids = new Set(["u-bilal"]);
    try {
      setWorld(m, { monthly: false });
      const ask = (await instructions(AFTER_MATCH)).find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
      expect(ask.text).toBe(
        buildFeeAskDm({ collectorName: "Sam Collector", activityName: "Monday 3-a-side", headcount: 3, freeCount: 1, lang: "en" }),
      );
    } finally {
      firstGames.ids = new Set();
    }
  });

  it("a free place is never chased; everyone else unpaid still is", async () => {
    const m = weekly({
      status: "COMPLETED",
      feePerPlayer: 8,
      paymentLinksReleasedAt: new Date("2026-10-12T21:00:00.000Z"),
    });
    const free = m.attendances.find((a) => (a as { userId: string }).userId === "u-bilal") as Record<string, unknown>;
    free.feeWaivedAt = new Date("2026-10-12T22:00:00.000Z");
    setWorld(m, { monthly: false });
    const out = await instructions(new Date("2026-10-13T17:05:00.000Z"));
    expect(out.filter((i) => i.key.includes(":pay-chase:")).map((i) => (i as { targetUser: string }).targetUser)).toEqual([
      "u-alex",
      "u-chris",
      "u-dave",
    ]);
  });

  it("the daily pay chase still goes to everyone unpaid", async () => {
    const m = weekly({
      status: "COMPLETED",
      feePerPlayer: 8,
      paymentLinksReleasedAt: new Date("2026-10-12T21:00:00.000Z"),
    });
    setWorld(m, { monthly: false });
    // Tue 13 Oct, 18:05 London.
    const out = await instructions(new Date("2026-10-13T17:05:00.000Z"));
    expect(out.filter((i) => i.key.includes(":pay-chase:")).map((i) => (i as { targetUser: string }).targetUser)).toEqual([
      "u-alex",
      "u-bilal",
      "u-chris",
      "u-dave",
    ]);
  });

  it("the daily pay chase skips a newcomer on his first game, even if his free place was never stamped (8 Dec 2026)", async () => {
    const m = weekly({
      status: "COMPLETED",
      feePerPlayer: 8,
      paymentLinksReleasedAt: new Date("2026-10-12T21:00:00.000Z"),
    });
    firstGames.ids = new Set(["u-bilal"]);
    try {
      setWorld(m, { monthly: false });
      const out = await instructions(new Date("2026-10-13T17:05:00.000Z"));
      expect(out.filter((i) => i.key.includes(":pay-chase:")).map((i) => (i as { targetUser: string }).targetUser)).toEqual([
        "u-alex",
        "u-chris",
        "u-dave",
      ]);
    } finally {
      firstGames.ids = new Set();
    }
  });

  it("an open offer with nobody on the bench posts nothing, as before (the chase covers it)", async () => {
    const m = weekly({ benchSlotOffers: [{ id: "o1", replacingUserId: "u-bilal" }] });
    setWorld(m, { monthly: false, pool: [{ userId: "u-omar", name: "Omar Khan", phone: "+447700900201" }] });
    expect((await instructions(THU_10AM)).some((i) => i.key.startsWith("offer-"))).toBe(false);
  });

  it("a monthly club's match with NO running month gets no list and no weekly 17:00 post either", async () => {
    // The month is for a Monday fixture at "Goals"; this match is elsewhere.
    // Until 2026-11-03 such a match ran the weekly way, 17:00 roster and
    // chase included. Kemal, 2026-11-03: in a monthly club the squad starts
    // from the posted monthly list and IN is only for pay as you go players
    // or a named guest, so a post counting whoever said IN and asking for
    // more would ask the paid-up regulars to say IN.
    const m = weekly();
    m.activity.venue = "Powerleague";
    setWorld(m, { monthly: true });
    const out = await instructions(THU_5PM);
    expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
    expect(out.some((i) => i.key.startsWith(`${m.id}:evening-update:`))).toBe(false);
  });
});

describe("MONTHLY: the list post names the size the game is played at (2026-11-16)", () => {
  // The Vets: "switch to 8side" made the game 16 places, and the list was
  // still headed with the activity's own "Football 7-a-side".
  it("a 3-a-side game switched to 4 a side is headed \"Monday 4-a-side\"", async () => {
    const m = match({ maxPlayers: 8 });
    setWorld(m, { monthly: true });
    const out = await instructions(THU_10AM);
    const posts = out.filter((i) => i.key.startsWith(`${m.id}:month-list:`));
    expect(posts).toHaveLength(1);
    const text = "text" in posts[0] ? posts[0].text : "";
    expect(text.split("\n")[0]).toBe("📋 *Monday 4-a-side, Mon 12 Oct at 20:00*");
  });
});

describe("MONTHLY: the list post (plan 5.4)", () => {
  it("is posted once the regulars are on the match, in the group's format, keyed by its hash", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    const out = await instructions(THU_10AM);
    const posts = out.filter((i) => i.key.startsWith(`${m.id}:month-list:`));
    expect(posts).toHaveLength(1);
    const text = listText(m);
    expect(posts[0]).toMatchObject({ kind: "group-message", matchId: m.id, key: `${m.id}:month-list:${weekListHash(text)}:0`, text });
    expect(text).toBe(
      [
        "📋 *Monday 3-a-side, Mon 12 Oct at 20:00*",
        "",
        "*October squad:*",
        "1. Alex",
        "2. Bilal",
        "3. Chris",
        "4. Dave",
        "",
        "*Pay as you go:* 2 places open, £8. Say *IN* to take one.",
        "",
        "You're all in, no need to say anything. Can't make it? Say *Out* and your place opens up.",
      ].join("\n"),
    );
  });

  it("not before the regulars are on the match", async () => {
    const m = match({ rollingSeededAt: null });
    setWorld(m, { monthly: true });
    expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(false);
  });

  it("not again while the group has already seen this list (a post, or a member's matching paste)", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    for (const kind of ["group-message", "month-list-seen"]) {
      setWorld(m, {
        monthly: true,
        shown: [{ key: `${m.id}:month-list:${hash}:0`, kind, createdAt: new Date("2026-10-07T09:00:00.000Z") }],
      });
      expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(false);
    }
  });

  it("re-posted once when it changes, with the next number, and 'Can't play'", async () => {
    const m = match();
    const before = weekListHash(listText(m));
    m.attendances[1].status = "DROPPED";
    setWorld(m, {
      monthly: true,
      shown: [{ key: `${m.id}:month-list:${before}:0`, kind: "group-message", createdAt: new Date("2026-10-07T09:00:00.000Z") }],
    });
    const posts = (await instructions(THU_10AM)).filter((i) => i.key.includes("month-list"));
    expect(posts).toHaveLength(1);
    expect(posts[0].key).toBe(`${m.id}:month-list:${weekListHash(listText(m))}:1`);
    expect((posts[0] as { text: string }).text).toContain("1. Alex\n2. Chris\n");
    expect((posts[0] as { text: string }).text).toContain("*Can't play:*\n1. Bilal");
  });

  it("a list that returns to an earlier state is posted again", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    setWorld(m, {
      monthly: true,
      shown: [
        { key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date("2026-10-06T10:00:00.000Z") },
        { key: `${m.id}:month-list:someotherhash0000:1`, kind: "group-message", createdAt: new Date("2026-10-07T10:00:00.000Z") },
      ],
    });
    const posts = (await instructions(THU_10AM)).filter((i) => i.key.includes("month-list"));
    expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${hash}:2`]);
  });

  it("never within 30 minutes of the last list post; a member's paste does not start that clock", async () => {
    const m = match();
    const recent = new Date(THU_10AM.getTime() - 10 * 60 * 1000);
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:old0000000000000:0`, kind: "group-message", createdAt: recent }] });
    expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(false);
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:old0000000000000:0`, kind: "month-list-seen", createdAt: recent }] });
    expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(true);
  });

  it("never in quiet hours, and never once the teams are out", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    // Thu 8 Oct, 23:30 London, and 08:30 London the same morning.
    expect((await instructions(new Date("2026-10-08T22:30:00.000Z"))).some((i) => i.key.includes("month-list"))).toBe(false);
    expect((await instructions(new Date("2026-10-08T07:30:00.000Z"))).some((i) => i.key.includes("month-list"))).toBe(false);
    // 22:30 London was quiet until 2026-10-13; it is daytime now.
    expect((await instructions(new Date("2026-10-08T21:30:00.000Z"))).some((i) => i.key.includes("month-list"))).toBe(true);
    const withTeams = match({ teamAssignments: [{ userId: "u-alex", team: "RED", user: { id: "u-alex", name: "Alex" } }] });
    setWorld(withTeams, { monthly: true });
    expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(false);
  });

  it("once on match morning, even with nothing changed (when no morning message went out yet)", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    setWorld(m, {
      monthly: true,
      shown: [{ key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date("2026-10-07T09:00:00.000Z") }],
    });
    // Mon 12 Oct, 08:30 London: not yet.
    expect((await instructions(new Date("2026-10-12T07:30:00.000Z"))).filter((i) => i.key.includes("month-list"))).toEqual([]);
    // Mon 12 Oct, 09:30 London.
    const posts = (await instructions(new Date("2026-10-12T08:30:00.000Z"))).filter((i) => i.key.includes("month-list"));
    expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${hash}:1`]);
  });

  it("match morning: the list a reply showed at 08:30 is not posted again at 09:00 (2026-10-06)", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    // Mon 12 Oct, 08:30 London: "who's in?" was answered with the list
    // (`recordWeekListShown`, kind "group-message").
    const shown = [
      { key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date("2026-10-07T09:00:00.000Z") },
      { key: `${m.id}:month-list:${hash}:1`, kind: "group-message", createdAt: new Date("2026-10-12T07:30:00.000Z") },
    ];
    setWorld(m, { monthly: true, shown });
    const lists = async (iso: string) => (await instructions(new Date(iso))).filter((i) => i.key.includes("month-list")).map((i) => i.key);
    expect(await lists("2026-10-12T08:00:00.000Z")).toEqual([]); // 09:00
    expect(await lists("2026-10-12T10:29:00.000Z")).toEqual([]); // 11:29, still inside three hours
    // Three hours after it was shown it is no longer a repeat.
    expect(await lists("2026-10-12T10:31:00.000Z")).toEqual([`${m.id}:month-list:${hash}:2`]); // 11:31
  });

  it("match morning: nor straight after a member pasted the same list", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    setWorld(m, {
      monthly: true,
      shown: [
        { key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date("2026-10-07T09:00:00.000Z") },
        { key: `${m.id}:month-list:${hash}:1`, kind: "month-list-seen", createdAt: new Date("2026-10-12T07:50:00.000Z") },
      ],
    });
    // 09:00 London, ten minutes after the paste.
    expect((await instructions(new Date("2026-10-12T08:00:00.000Z"))).some((i) => i.key.includes("month-list"))).toBe(false);
  });

  it("match morning: a list that CHANGED after the 08:30 reply is posted at 09:00", async () => {
    const m = match();
    const before = weekListHash(listText(m));
    m.attendances[1] = att("Bilal", 1, { status: "DROPPED" });
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${before}:0`, kind: "group-message", createdAt: new Date("2026-10-12T07:30:00.000Z") }] });
    const posts = (await instructions(new Date("2026-10-12T08:00:00.000Z"))).filter((i) => i.key.includes("month-list"));
    expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${weekListHash(listText(m))}:1`]);
  });

  describe("ONE morning message on match day (Vets, Mon 9 Nov 2026)", () => {
    // 08:00 "Still 3 short ... Any takers?", then 09:00 the same list as the
    // night before. Owner: "no need to repeat yourself, you already said 3
    // needed at 8am." Here: Mon 12 Oct, two places open.
    const CHASE_KEY = (id: string) => `${id}:chase-match-day-morning:2026-10-12`;
    const isChase = (k: string) => k.includes(":chase-match-day-morning:");
    const nightBefore = (id: string, hash: string) => ({
      key: `${id}:month-list:${hash}:0`,
      kind: "group-message",
      createdAt: new Date("2026-10-11T20:15:00.000Z"), // Sun 21:15 London
    });
    const withQuiet = async <T,>(to: string, fn: () => Promise<T>): Promise<T> => {
      features.quietHours = { enabled: true, from: "23:00", to };
      try {
        return await fn();
      } finally {
        delete features.quietHours;
      }
    };

    it("THE INCIDENT: the 08:00 chase went out, so the unchanged list is not posted at 09:00", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      setWorld(m, { monthly: true, sent: [CHASE_KEY(m.id)], shown: [nightBefore(m.id, hash)] });
      const lists = async (iso: string) => (await instructions(new Date(iso))).filter((i) => i.key.includes("month-list"));
      expect(await lists("2026-10-12T08:00:00.000Z")).toEqual([]); // 09:00
      expect(await lists("2026-10-12T10:30:00.000Z")).toEqual([]); // 11:30
    });

    it("REGRESSION GUARD: without the chase (squad full or none sent) the morning list still goes at 09:00", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      setWorld(m, { monthly: true, shown: [nightBefore(m.id, hash)] });
      const posts = (await instructions(new Date("2026-10-12T08:00:00.000Z"))).filter((i) => i.key.includes("month-list"));
      expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${hash}:1`]);
    });

    it("organisers announce: the chase key is the admin group's notice, so the players' morning list still goes", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      features.listAnnouncer = "organisers";
      try {
        setWorld(m, { monthly: true, sent: [CHASE_KEY(m.id)], shown: [nightBefore(m.id, hash)] });
        const posts = (await instructions(new Date("2026-10-12T08:00:00.000Z"))).filter((i) => i.key.includes("month-list"));
        expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${hash}:1`]);
      } finally {
        delete features.listAnnouncer;
      }
    });

    it("a list that CHANGED after the chase is still posted", async () => {
      const m = match();
      const before = weekListHash(listText(m));
      m.attendances[1] = att("Bilal", 1, { status: "DROPPED" });
      setWorld(m, { monthly: true, sent: [CHASE_KEY(m.id)], shown: [nightBefore(m.id, before)] });
      const posts = (await instructions(new Date("2026-10-12T08:00:00.000Z"))).filter((i) => i.key.includes("month-list"));
      expect(posts.map((p) => p.key)).toEqual([`${m.id}:month-list:${weekListHash(listText(m))}:1`]);
    });

    it("REGRESSION GUARD: the 08:00 chase still goes when the group last saw the list the night before", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      setWorld(m, { monthly: true, shown: [nightBefore(m.id, hash)] });
      const out = await instructions(new Date("2026-10-12T07:05:00.000Z")); // 08:05
      expect(out.filter((i) => isChase(i.key)).map((i) => i.key)).toEqual([CHASE_KEY(m.id)]);
      expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
    });

    it("the reverse: a club whose day starts at 07:00 got the list at 07:00, so no 'still short' chase at 08:00", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      await withQuiet("07:00", async () => {
        setWorld(m, { monthly: true, shown: [nightBefore(m.id, hash)] });
        // 07:05 London: the morning list.
        const first = await instructions(new Date("2026-10-12T06:05:00.000Z"));
        expect(first.filter((i) => i.key.includes("month-list")).map((i) => i.key)).toEqual([`${m.id}:month-list:${hash}:1`]);
        // 08:05 London, the list's row now written: no chase, and no second list.
        setWorld(m, {
          monthly: true,
          shown: [
            nightBefore(m.id, hash),
            { key: `${m.id}:month-list:${hash}:1`, kind: "group-message", createdAt: new Date("2026-10-12T06:05:00.000Z") },
          ],
        });
        const later = await instructions(new Date("2026-10-12T07:05:00.000Z"));
        expect(later.filter((i) => isChase(i.key) || i.key.includes("month-list"))).toEqual([]);
      });
    });

    it("both due on the same poll (a day that starts at 08:00): the list goes, the chase does not", async () => {
      const m = match();
      const hash = weekListHash(listText(m));
      await withQuiet("08:00", async () => {
        setWorld(m, { monthly: true, shown: [nightBefore(m.id, hash)] });
        const out = await instructions(new Date("2026-10-12T07:05:00.000Z")); // 08:05
        expect(out.filter((i) => i.key.includes("month-list")).map((i) => i.key)).toEqual([`${m.id}:month-list:${hash}:1`]);
        expect(out.filter((i) => isChase(i.key))).toEqual([]);
      });
    });
  });

  it("with the attendance feature off, no list", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    features.attendance = false;
    try {
      expect((await instructions(THU_10AM)).some((i) => i.key.includes("month-list"))).toBe(false);
    } finally {
      features.attendance = true;
    }
  });
});

describe("MONTHLY: the daily 17:00 post is the month's list (2026-11-04)", () => {
  // Kemal, 2026-11-04: one rule for every club. A monthly club gets the
  // daily post too, as the month's list in the group's own format (never a
  // second, weekly-shaped list), with the open places for pay as you go
  // players and, once full, the bench ask while the bench is below 3.
  const EVENING = "m-mon-12-oct:evening-update:2026-10-08";
  const evening = (out: Awaited<ReturnType<typeof instructions>>) =>
    out.filter((i) => i.key.startsWith("m-mon-12-oct:evening-update:")) as Array<{ key: string; text: string; weekListShown?: { hash: string } }>;
  const payg = (name: string, i: number, over: Record<string, unknown> = {}) => att(name, i, { paymentMethod: null, ...over });
  const full = (benchers: string[]) =>
    match({
      attendances: [
        ...REGULARS.map((n, i) => att(n, i)),
        payg("Omar", 4),
        payg("Will", 5),
        ...benchers.map((n, i) => payg(n, 6 + i, { status: "BENCH" })),
      ],
    });
  const invite = buildSquadCompleteBenchInvite({ lang: "en" });

  it("places open: the month's list with its open places, once, fixed text, the model never asked", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    const out = await instructions(THU_5PM);
    const posts = evening(out);
    expect(posts).toHaveLength(1);
    expect(posts[0].key).toBe(EVENING);
    expect(posts[0].text).toBe(listText(m));
    expect(posts[0].text).toContain("*Pay as you go:* 2 places open, £8. Say *IN* to take one.");
    expect(posts[0].text).not.toContain(invite);
    // It is the list the group sees, so it is recorded as shown.
    expect(posts[0].weekListShown).toEqual({ hash: weekListHash(listText(m)) });
    // One list in the poll: the daily post takes the place of the list post.
    expect(out.filter((i) => i.key.includes("month-list"))).toEqual([]);
    expect(composeChaseText).not.toHaveBeenCalled();
  });

  it("the list changed since the group last saw it: still ONE list, the daily post", async () => {
    const m = match();
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:old0000000000000:0`, kind: "group-message", createdAt: new Date("2026-10-07T09:00:00.000Z") }] });
    const out = await instructions(THU_5PM);
    expect(evening(out)).toHaveLength(1);
    expect(out.filter((i) => i.key.includes("month-list"))).toEqual([]);
  });

  it("full, empty bench: the list and the bench ask", async () => {
    const m = full([]);
    setWorld(m, { monthly: true });
    const posts = evening(await instructions(THU_5PM));
    expect(posts.map((p) => p.text)).toEqual([`${listText(m)}\n\n${invite}`]);
    expect(posts[0].text).toContain("The squad is full.");
  });

  it("full, 2 on the bench: the list (with the bench) and the ask", async () => {
    const m = full(["Zed", "Yusuf"]);
    setWorld(m, { monthly: true });
    const [post] = evening(await instructions(THU_5PM));
    expect(post.text).toContain("*Bench:*\n1. Zed\n2. Yusuf");
    expect(post.text.endsWith(invite)).toBe(true);
  });

  it("full, 3 on the bench: no daily post", async () => {
    const m = full(["Zed", "Yusuf", "Xavi"]);
    setWorld(m, { monthly: true });
    expect(evening(await instructions(THU_5PM))).toEqual([]);
  });

  it("a drop after stopping: back the same evening, with the open place", async () => {
    const m = full(["Zed", "Yusuf", "Xavi"]);
    m.attendances[1].status = "DROPPED";
    setWorld(m, { monthly: true });
    const [post] = evening(await instructions(THU_5PM));
    expect(post.text).toBe(listText(m));
    expect(post.text).toContain("1 place open, £8. Say *IN* to take it.");
  });

  it("with the bench feature off, full: the list without the ask", async () => {
    const m = full([]);
    setWorld(m, { monthly: true });
    features.bench = false;
    try {
      expect(evening(await instructions(THU_5PM)).map((p) => p.text)).toEqual([listText(m)]);
    } finally {
      features.bench = true;
    }
  });

  it("the same list seen in the last three hours: the title and the places line, no names again", async () => {
    const m = match();
    const hash = weekListHash(listText(m));
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date(THU_5PM.getTime() - 90 * 60_000) }] });
    const [post] = evening(await instructions(THU_5PM));
    expect(post.text).toBe(["📋 *Monday 3-a-side, Mon 12 Oct at 20:00*", "", "*Pay as you go:* 2 places open, £8. Say *IN* to take one."].join("\n"));
    expect(post.weekListShown).toBeUndefined();
  });

  it("held while a list post went out in the last 30 minutes (the list's own floor), and the model is not asked", async () => {
    const m = match();
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:x:0`, kind: "group-message", createdAt: new Date(THU_5PM.getTime() - 60_000) }] });
    const out = await instructions(THU_5PM);
    expect(evening(out)).toEqual([]);
    expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
    expect(composeChaseText).not.toHaveBeenCalled();
  });

  it("once a day: already sent, nothing again", async () => {
    const m = match();
    setWorld(m, { monthly: true, sent: [EVENING] });
    expect(evening(await instructions(THU_5PM))).toEqual([]);
  });

  it("not before the regulars are on the match", async () => {
    const m = match({ rollingSeededAt: null });
    setWorld(m, { monthly: true });
    expect(evening(await instructions(THU_5PM))).toEqual([]);
  });

  describe("ONE MORE FOR THE NEXT SIZE (Kemal, 2026-11-09): a game that can go up a size", () => {
    // This world's game is 3 a side (6 places); its range lets it go to 4 a
    // side (8). The list's line is read in `weekListPostText` from the match
    // (`db.match.findUnique`), the one renderer every list goes through.
    const LINE = "One more on the bench and the organisers can make it 4-a-side.";
    const withRange = (max: number | null) => {
      overrides.match = {
        ...overrides.match,
        findUnique: async () => ({
          status: "UPCOMING",
          date: KICKOFF,
          maxPlayers: 6,
          _count: { teamAssignments: 0 },
          activity: { minPlayers: 6, maxPlayers: max, sport: { playersPerTeam: 3 }, org: { listAnnouncer: "matchtime" } },
        }),
      };
    };

    it("full, one on the bench: the 17:00 post's list ends with the line, then the bench ask", async () => {
      const m = full(["Zed"]);
      setWorld(m, { monthly: true });
      withRange(8);
      const [post] = evening(await instructions(THU_5PM));
      expect(post.text).toBe(`${listText(m, 4)}\n\n${invite}`);
      expect(post.text).toContain(`*Bench:*\n1. Zed\n\n${LINE}\n\n${invite}`);
      expect(post.weekListShown).toEqual({ hash: weekListHash(listText(m, 4)) });
    });

    it("the list post on change carries it too, keyed by the hash of the list WITH the line", async () => {
      const m = full(["Zed"]);
      setWorld(m, { monthly: true });
      withRange(8);
      const posts = (await instructions(THU_10AM)).filter((i) => i.key.startsWith(`${m.id}:month-list:`)) as Array<{ key: string; text: string }>;
      expect(posts).toHaveLength(1);
      expect(posts[0].text).toBe(listText(m, 4));
      expect(posts[0].key).toBe(`${m.id}:month-list:${weekListHash(listText(m, 4))}:0`);
    });

    it("NO REPOST: the group last saw this same list with the line, so nothing posts on the next poll", async () => {
      const m = full(["Zed"]);
      const hash = weekListHash(listText(m, 4));
      setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date(THU_10AM.getTime() - 60 * 60_000) }] });
      withRange(8);
      expect((await instructions(THU_10AM)).filter((i) => i.key.includes("month-list"))).toEqual([]);
    });

    it("the compact 17:00 post (same list seen in the last three hours) keeps the line", async () => {
      const m = full(["Zed"]);
      const hash = weekListHash(listText(m, 4));
      setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: new Date(THU_5PM.getTime() - 90 * 60_000) }] });
      withRange(8);
      const [post] = evening(await instructions(THU_5PM));
      expect(post.text).toBe(["📋 *Monday 3-a-side, Mon 12 Oct at 20:00*", "", "The squad is full.", LINE, "", invite].join("\n"));
    });

    it("two on the bench: no line (the suggestion is the scheduler's own post)", async () => {
      const m = full(["Zed", "Yusuf"]);
      setWorld(m, { monthly: true });
      withRange(8);
      const [post] = evening(await instructions(THU_5PM));
      expect(post.text).not.toContain("One more on the bench");
    });

    it("no maximum above the places: the list exactly as before", async () => {
      const m = full(["Zed"]);
      setWorld(m, { monthly: true });
      withRange(null);
      const [post] = evening(await instructions(THU_5PM));
      expect(post.text).toBe(`${listText(m)}\n\n${invite}`);
    });
  });
});

describe("MONTHLY: what a running month switches off (plan 5.4, 5.6)", () => {

  it("no payment poll when the match ends", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key === `${m.id}:payment-poll`)).toBe(false);
  });

  it("no fee question when only regulars played", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key === `${m.id}:fee-ask`)).toBe(false);
  });

  it("with a PAYG player, the collector is asked to confirm the club's PAYG price for the PAYG players only", async () => {
    // Nothing is staged on the match yet: the amount is only staged once
    // this very question has been SENT (the ack), as the weekly flow only
    // stages an amount the collector has been shown.
    const m = match({ attendances: [...REGULARS.map((n, i) => att(n, i)), att("Omar", 4, { paymentMethod: null })] });
    expect(m.feePendingConfirm).toBeNull();
    setWorld(m, { monthly: true });
    const ask = (await instructions(AFTER_MATCH)).find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
    expect(ask.text).toBe(buildFeeConfirmPrompt({ perPlayer: 8, headcount: 1, matchName: "Monday 3-a-side", wasTotal: false, lang: "en" }));
  });

  it("once the amount is staged (the question was sent), the collector is not asked again", async () => {
    const m = match({
      attendances: [...REGULARS.map((n, i) => att(n, i)), att("Omar", 4, { paymentMethod: null })],
      feePendingConfirm: 8,
    });
    setWorld(m, { monthly: true, sent: [`${m.id}:fee-ask`] });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key === `${m.id}:fee-ask`)).toBe(false);
  });

  it("with a PAYG player and no price set, 'how much?' counts the PAYG players only", async () => {
    const m = match({ attendances: [...REGULARS.map((n, i) => att(n, i)), att("Omar", 4, { paymentMethod: null })] });
    setWorld(m, { monthly: true, paygPricePence: null });
    const ask = (await instructions(AFTER_MATCH)).find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
    expect(ask.text).toBe(
      buildFeeAskDm({ collectorName: "Sam Collector", activityName: "Monday 3-a-side", headcount: 1, lang: "en" }),
    );
  });

  it("the pay chase goes to the PAYG player and never to a regular", async () => {
    const m = match({
      status: "COMPLETED",
      feePerPlayer: 8,
      paymentLinksReleasedAt: new Date("2026-10-12T21:00:00.000Z"),
      attendances: [...REGULARS.map((n, i) => att(n, i)), att("Omar", 4, { paymentMethod: null })],
    });
    setWorld(m, { monthly: true });
    const out = await instructions(new Date("2026-10-13T17:05:00.000Z"));
    expect(out.filter((i) => i.key.includes(":pay-chase:")).map((i) => (i as { targetUser: string }).targetUser)).toEqual(["u-omar"]);
  });
});

describe("WEEKLY DEADLINE POSTS: not beside the month's list (found by the manual test script, 2026-10-06)", () => {
  // A club that set both weekly deadlines (drop-out Sunday 18:00, the list
  // Monday 10:00) and then went monthly. Plan section 8 lists what a
  // monthly club's group gets: the month's list, never a weekly roster.
  const DEADLINES = { dropOutDeadlineDay: 0, dropOutDeadlineTime: "18:00", listPublishDay: 1, listPublishTime: "10:00" };
  const withDeadlines = (m: ReturnType<typeof match>) => {
    Object.assign(m.activity.org, DEADLINES);
    return m;
  };
  /** Sun 11 Oct 2026, 15:30 London: the afternoon of the deadline day. */
  const SUN_REMINDER = new Date("2026-10-11T14:30:00.000Z");
  /** Mon 12 Oct 2026, 10:05 London: the list's publish time has passed. */
  const MON_PUBLISH = new Date("2026-10-12T09:05:00.000Z");
  /** Wed 14 Oct 2026, 10:05 London: two days after the game. */
  const WED_UNPAID = new Date("2026-10-14T09:05:00.000Z");
  const weeklyRows = () => REGULARS.map((n, i) => att(n, i, { paymentMethod: null }));
  /** Played, with two per-game players: Omar has paid, Will has not. */
  const played = (regulars: ReturnType<typeof att>[]) => ({
    status: "COMPLETED",
    attendances: [...regulars, att("Omar", 4, { paymentMethod: null, paidAt: new Date("2026-10-13T09:00:00.000Z") }), att("Will", 5, { paymentMethod: null })],
  });

  it("WEEKLY: the list and the unpaid reminder still go out (the drop-out reminder is gone for every club, 2026-11-05)", async () => {
    const m = withDeadlines(match({ attendances: weeklyRows(), rollingSeededAt: null }));
    setWorld(m, { monthly: false });
    expect((await instructions(SUN_REMINDER)).some((i) => i.key.includes("dropout-reminder"))).toBe(false);
    expect((await instructions(MON_PUBLISH)).filter((i) => i.key === `${m.id}:list-published`)).toHaveLength(1);
    const done = withDeadlines(match({ ...played(weeklyRows()), rollingSeededAt: null }));
    setWorld(done, { monthly: false });
    expect((await instructions(WED_UNPAID)).filter((i) => i.key === `${done.id}:unpaid-group`)).toHaveLength(1);
  });

  it("MONTHLY: no 'List published' roster; the match-morning month list is the list", async () => {
    const m = withDeadlines(match());
    setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${weekListHash(listText(m))}:0`, kind: "group-message", createdAt: THU_10AM }] });
    const out = await instructions(MON_PUBLISH);
    expect(out.some((i) => i.key === `${m.id}:list-published`)).toBe(false);
    expect(out.filter((i) => i.key.startsWith(`${m.id}:month-list:`))).toHaveLength(1);
  });

  it("MONTHLY: no 'tick the payment poll' reminder, because a month's game has no payment poll", async () => {
    const m = withDeadlines(match(played(REGULARS.map((n, i) => att(n, i)))));
    setWorld(m, { monthly: true });
    expect((await instructions(WED_UNPAID)).some((i) => i.key === `${m.id}:unpaid-group`)).toBe(false);
  });

  it("MONTHLY, a game from before the month started here: no weekly roster posts (2026-11-03), unlike the poll and the fee", async () => {
    // Until 2026-11-03 this game got "List published" with the weekly
    // roster (and the drop-out reminder, removed for every club on
    // 2026-11-05). A monthly club's squad is the organiser's posted
    // list, so a roster of whoever said IN is not it
    // (announce-monthly-club.test.ts has the reasoning).
    monthStartedAt = new Date("2026-10-13T09:00:00.000Z");
    const m = withDeadlines(match({ attendances: weeklyRows(), rollingSeededAt: null }));
    setWorld(m, { monthly: true });
    expect((await instructions(MON_PUBLISH)).some((i) => i.key === `${m.id}:list-published`)).toBe(false);
  });
});

describe("MONTHLY: the PAYG pool offer (plan 5.3)", () => {
  /** When Bilal dropped and the offer for his place was opened. */
  const DROPPED_AT = new Date(THU_10AM.getTime() - 3 * 60 * 1000);
  const dropped = () => {
    const m = match({ benchSlotOffers: [{ id: "o1", replacingUserId: "u-bilal", createdAt: DROPPED_AT }] });
    m.attendances[1].status = "DROPPED";
    return m;
  };
  const POOL = [
    { userId: "u-omar", name: "Omar Khan", phone: "+447700900201" },
    { userId: "u-will", name: "Will Stone", phone: "+447700900202" },
  ];
  /** The group saw a list a few minutes BEFORE the drop, so no list post
   *  is due on this poll (the 30-minute floor) and that list did not
   *  announce this place. */
  const listJustPosted = (m: ReturnType<typeof match>): Shown[] => [
    { key: `${m.id}:month-list:old0000000000000:0`, kind: "group-message", createdAt: new Date(THU_10AM.getTime() - 5 * 60 * 1000) },
  ];
  const poolPosts = (out: Awaited<ReturnType<typeof instructions>>, m: ReturnType<typeof match>) =>
    out.filter((i) => i.key.startsWith("offer-") || i.key.startsWith(`${m.id}:payg-pool-`));

  it("nobody waiting and no list going out: one group line, and one DM to each pay-as-you-go player", async () => {
    const m = dropped();
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m) });
    const out = poolPosts(await instructions(THU_10AM), m);
    expect(out.map((i) => [i.kind, i.key])).toEqual([
      ["group-message", `${m.id}:payg-pool-line:3:0`],
      ["dm", `${m.id}:payg-pool-dm:u-omar`],
      ["dm", `${m.id}:payg-pool-dm:u-will`],
    ]);
    // Three places are free (two from the start, one dropped): one line says so.
    expect((out[0] as { text: string }).text).toBe("🎟 3 places open for *Mon 12 Oct, 20:00*, £8 PAYG. First to say *IN* gets one.");
    expect(out[1]).toMatchObject({ phone: "447700900201", targetUser: "u-omar" });
    expect((out[1] as { text: string }).text).toBe(
      buildPaygPoolDm({ name: "Omar Khan", activityName: "Monday 3-a-side", matchDate: KICKOFF, paygPricePence: 800, lang: "en" }),
    );
  });

  it("SEVERAL offers held back by the list's floor go out as ONE line, never one each", async () => {
    const m = dropped();
    m.benchSlotOffers.push({ id: "o2", replacingUserId: null, createdAt: DROPPED_AT }, { id: "o3", replacingUserId: null, createdAt: DROPPED_AT });
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m) });
    const lines = poolPosts(await instructions(THU_10AM), m).filter((i) => i.kind === "group-message");
    expect(lines.map((i) => i.key)).toEqual([`${m.id}:payg-pool-line:3:0`]);
  });

  it("when the list goes out on the same poll with its 'places open' line, the pool line does not", async () => {
    const m = dropped();
    setWorld(m, { monthly: true, pool: POOL });
    const out = await instructions(THU_10AM);
    const list = out.filter((i) => i.key.includes("month-list"));
    expect(list).toHaveLength(1);
    expect((list[0] as { text: string }).text).toContain("*Pay as you go:* 3 places open, £8. Say *IN* to take one.");
    expect(poolPosts(out, m).map((i) => [i.kind, i.key])).toEqual([
      ["dm", `${m.id}:payg-pool-dm:u-omar`],
      ["dm", `${m.id}:payg-pool-dm:u-will`],
    ]);
  });

  it("an offer the list has ALREADY announced never posts later, even when a newer list is held by the floor", async () => {
    // The list went out AFTER the offer was opened (it carried the open
    // line). Now the list has changed again but is inside its 30 minutes.
    const m = dropped();
    setWorld(m, {
      monthly: true,
      pool: POOL,
      shown: [{ key: `${m.id}:month-list:old0000000000000:0`, kind: "group-message", createdAt: new Date(DROPPED_AT.getTime() + 60 * 1000) }],
      sent: [`${m.id}:payg-pool-dm:u-omar`, `${m.id}:payg-pool-dm:u-will`],
    });
    const out = await instructions(THU_10AM);
    expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
    expect(poolPosts(out, m)).toEqual([]);
  });

  it("nor again once a pool line has told the group; a place opened AFTER it gets one more line", async () => {
    const m = dropped();
    const told = new Date(DROPPED_AT.getTime() + 60 * 1000);
    const sent = [`${m.id}:payg-pool-dm:u-omar`, `${m.id}:payg-pool-dm:u-will`];
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m), poolLines: [told], sent });
    expect(poolPosts(await instructions(THU_10AM), m)).toEqual([]);
    m.benchSlotOffers.push({ id: "o2", replacingUserId: null, createdAt: new Date(told.getTime() + 60 * 1000) });
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m), poolLines: [told], sent });
    expect(poolPosts(await instructions(THU_10AM), m).map((i) => i.key)).toEqual([`${m.id}:payg-pool-line:3:1`]);
  });

  it("a pool player is DMed at most once per match, however many places open", async () => {
    const m = dropped();
    m.benchSlotOffers.push({ id: "o2", replacingUserId: null, createdAt: DROPPED_AT });
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m), sent: [`${m.id}:payg-pool-dm:u-omar`] });
    const out = await instructions(THU_10AM);
    expect(out.filter((i) => i.kind === "dm" && i.key.includes("payg-pool-dm")).map((i) => i.key)).toEqual([`${m.id}:payg-pool-dm:u-will`]);
  });

  it("never overnight", async () => {
    const m = dropped();
    setWorld(m, { monthly: true, pool: POOL });
    expect(poolPosts(await instructions(new Date("2026-10-08T22:30:00.000Z")), m)).toEqual([]);
  });

  it("an organiser-pick club's pool is not asked", async () => {
    const m = dropped();
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m) });
    features.benchPickMode = "organiser";
    try {
      expect(poolPosts(await instructions(THU_10AM), m)).toEqual([]);
    } finally {
      features.benchPickMode = "first-come";
    }
  });

  it("with somebody waiting on the bench: no race and the pool is not asked; the bench fills the place (2026-11-17)", async () => {
    // A first-come club's bench moves Zed up by itself (`bench-fill.ts`,
    // run before the posts by the poll); the posts never race him for it.
    const m = dropped();
    m.attendances.push(att("Zed", 9, { status: "BENCH", paymentMethod: null }));
    setWorld(m, { monthly: true, pool: POOL });
    expect(poolPosts(await instructions(THU_10AM), m).map((i) => [i.kind, i.key])).toEqual([]);
  });

  it("only somebody on the bench BY CHOICE: no race, the pay-as-you-go players are asked in their own words", async () => {
    const m = dropped();
    m.attendances.push(att("Zed", 9, { status: "BENCH", paymentMethod: null, benchByChoice: true }));
    setWorld(m, { monthly: true, pool: POOL, shown: listJustPosted(m) });
    const posts = poolPosts(await instructions(THU_10AM), m);
    expect(posts.some((i) => i.kind === "bench-prompt" || ("text" in i && /first to claim/i.test(i.text ?? "")))).toBe(false);
    expect(posts.some((i) => i.key.includes(":payg-pool-line:"))).toBe(true);
  });
});

describe("MONTHLY: round 2 of the review", () => {
  const withPayg = (over: Record<string, unknown> = {}) =>
    match({ attendances: [...REGULARS.map((n, i) => att(n, i)), att("Omar", 4, { paymentMethod: null })], ...over });
  const prompt = buildFeeConfirmPrompt({ perPlayer: 8, headcount: 1, matchName: "Monday 3-a-side", wasTotal: false, lang: "en" });

  it("D: the fee question is asked ONCE MORE when its first send reported no message id and 30 minutes have passed", async () => {
    const m = withPayg();
    const key = `${m.id}:fee-ask`;
    const asked = (minutesAgo: number, waMessageId: string | null) => ({
      waMessageId,
      createdAt: new Date(AFTER_MATCH.getTime() - minutesAgo * 60 * 1000),
    });
    // Too soon.
    setWorld(m, { monthly: true, sent: [key], feeAsk: asked(10, null) });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key.includes("fee-ask"))).toBe(false);
    // It was sent (the ack carried an id): never asked again, whatever the collector answered.
    setWorld(m, { monthly: true, sent: [key], feeAsk: asked(120, "wa-1") });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key.includes("fee-ask"))).toBe(false);
    // Not sent, and half an hour on: once more, on its own key.
    setWorld(m, { monthly: true, sent: [key], feeAsk: asked(31, null) });
    const again = (await instructions(AFTER_MATCH)).filter((i) => i.key.includes("fee-ask"));
    expect(again.map((i) => [i.key, (i as { text: string }).text])).toEqual([[`${key}:again`, prompt]]);
    // Never after the collector said no: the fee is then his to type.
    setWorld(m, { monthly: true, sent: [key, `${key}:declined`], feeAsk: asked(300, null) });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key.includes("fee-ask"))).toBe(false);
    // And never a third time.
    setWorld(m, { monthly: true, sent: [key, `${key}:again`], feeAsk: asked(300, null) });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key.includes("fee-ask"))).toBe(false);
  });

  it("D: a WEEKLY club's fee question is never asked twice", async () => {
    const m = match({ attendances: REGULARS.map((n, i) => att(n, i, { paymentMethod: null })), rollingSeededAt: null });
    setWorld(m, { monthly: false, sent: [`${m.id}:fee-ask`], feeAsk: { waMessageId: null, createdAt: new Date(AFTER_MATCH.getTime() - 3 * 60 * 60 * 1000) } });
    expect((await instructions(AFTER_MATCH)).some((i) => i.key.includes("fee-ask"))).toBe(false);
  });

  it("E: the running months the poll's sweep already read are not read again", async () => {
    const m = match();
    setWorld(m, { monthly: true });
    const { loadRunningMonths } = await import("@/lib/monthly-week");
    const months = await loadRunningMonths(ORG.id);
    monthReads.mockClear();
    const res = await computeDuePosts(GROUP, THU_10AM, { adminGroup: false }, months);
    expect(monthReads).not.toHaveBeenCalled();
    expect(res!.instructions.some((i) => i.key.includes("month-list"))).toBe(true);
  });
});

describe("MONTHLY: review fixes", () => {
  it("a regular who has left the group frees their slot number and is not on the list", async () => {
    const m = match();
    m.attendances = m.attendances.filter((a) => a.userId !== "u-bilal");
    left.add("u-bilal");
    setWorld(m, { monthly: true });
    const text = ((await instructions(THU_10AM)).find((i) => i.key.includes("month-list")) as { text: string }).text;
    expect(text).toContain("1. Alex\n2. Chris\n");
    expect(text).not.toContain("Bilal");
  });

  it("a game played BEFORE the month was started here is not the month's: its poll, its fee question and its chase are the weekly ones", async () => {
    // The month was started on Tue 13 Oct; this game was Mon 12 Oct.
    monthStartedAt = new Date("2026-10-13T09:00:00.000Z");
    const m = match({ attendances: REGULARS.map((n, i) => att(n, i, { paymentMethod: null })), rollingSeededAt: null });
    setWorld(m, { monthly: true });
    const out = await instructions(AFTER_MATCH);
    expect(out.some((i) => i.key === `${m.id}:payment-poll`)).toBe(true);
    const ask = out.find((i) => i.key === `${m.id}:fee-ask`) as { text: string };
    expect(ask.text).toBe(buildFeeAskDm({ collectorName: "Sam Collector", activityName: "Monday 3-a-side", headcount: 4, lang: "en" }));
    expect(out.some((i) => i.key.includes("month-list"))).toBe(false);
  });

  it("the month's rows cannot be read: the poll does not throw, posts nothing, and records a health event", async () => {
    const m = match();
    setWorld(m, { monthly: true, monthsThrow: true });
    const res = await computeDuePosts(GROUP, THU_5PM);
    expect(res).not.toBeNull();
    expect(res!.instructions).toEqual([]);
    expect(opsAlerts).toHaveLength(1);
    expect(opsAlerts[0]).toMatchObject({ orgId: ORG.id, kind: "monthly-squad" });
  });
});

// ── Slice 3 (2026-10-06): the month's sign-up list ──────────────────────
describe("SIGN-UP: the month's list, and a weekly club untouched by it", () => {
  /** Mon 2 Nov 2026, 20:00 London (GMT). */
  const NOV_KICKOFF = new Date("2026-11-02T20:00:00.000Z");
  /** Tue 27 Oct 2026, 09:30 London: inside the announcement window. */
  const TUE_0930 = new Date("2026-10-27T09:30:00.000Z");
  const OPENED = new Date("2026-10-26T10:00:00.000Z");
  const novMatch = () => match({ id: "m-mon-2-nov", date: NOV_KICKOFF, attendances: [], rollingSeededAt: null });
  const signupMonth = () => ({
    id: "month-nov",
    orgId: ORG.id,
    activityId: "mon-7",
    monthStart: new Date("2026-11-01T00:00:00.000Z"),
    status: "open",
    listOpenedAt: OPENED,
    activity: { name: "Monday 3-a-side", venue: "Goals", dayOfWeek: 1, time: "20:00", sport: { playersPerTeam: 3 } },
    org: { language: "en" },
    members: MEMBERS.map((mm) => ({
      userId: mm.userId,
      kind: "regular",
      tier: "standard",
      slot: mm.slot,
      note: null,
      leftAt: null,
      source: "carry-over",
      paidAt: null,
      paidClaimedAt: null,
      paygMatchIds: [],
      user: { name: mm.name },
    })),
  });
  const PREFIX = `org-${ORG.id}:msu:list:month-nov:`;

  it("WEEKLY: no sign-up month is ever read, and the cold announcement still goes out", async () => {
    const m = novMatch();
    setWorld(m, { monthly: false });
    const out = await instructions(TUE_0930);
    expect(signupReads).not.toHaveBeenCalled();
    expect(monthReads).not.toHaveBeenCalled();
    expect(out.some((i) => i.key === `${m.id}:announce-match`)).toBe(true);
    expect(out.some((i) => i.key.includes(":msu:") || i.key.includes(":mpy:"))).toBe(false);
  });

  it("the months the poll's sweep already read are not read again", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    const { loadLiveMonths } = await import("@/lib/month-signup");
    const live = await loadLiveMonths(ORG.id, TUE_0930);
    signupReads.mockClear();
    const res = await computeDuePosts(GROUP, TUE_0930, { adminGroup: false }, null, live);
    expect(signupReads).not.toHaveBeenCalled();
    expect(res!.instructions.filter((i) => i.key.startsWith(PREFIX))).toHaveLength(1);
  });

  it("MONTHLY, no month for the match: one read, no list, and the MONTHLY announcement, never the weekly one", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true });
    const out = await instructions(TUE_0930);
    expect(signupReads).toHaveBeenCalledTimes(1);
    expect(out.some((i) => i.key.includes(":msu:"))).toBe(false);
    // The Vets incident (3 Nov 2026): the regulars paid for the month and
    // are never asked to sign up again.
    const a = out.find((i) => i.key === `${m.id}:announce-match`) as { text: string } | undefined;
    expect(a).toBeDefined();
    expect(a!.text).not.toContain("Say *IN* to join");
    expect(a!.text).toContain("Paid for the month?");
  });

  it("MONTHLY, sign-up open: the list is posted once, under its own key, with the regulars carried over", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    const out = await instructions(TUE_0930);
    const posts = out.filter((i) => i.key.startsWith(PREFIX));
    expect(posts).toHaveLength(1);
    const post = posts[0] as { kind: string; key: string; text: string; matchId?: string };
    expect(post.kind).toBe("group-message");
    expect(post.key.endsWith(":0")).toBe(true);
    // Not the weekly list's key namespace.
    expect(post.key).not.toContain("month-list");
    expect(post.text.split("\n").slice(0, 6)).toEqual([
      "📋 List for November (5 Mondays: 2, 9, 16, 23, 30)",
      "",
      "1. Alex",
      "2. Bilal",
      "3. Chris",
      "4. Dave",
    ]);
    expect(post.text).toContain("Regulars from October are on already. Not in for November? Say *OUT FOR NOVEMBER*.");
    expect(post.text).toContain("Names in by Sat 31 Oct, 20:00.");
  });

  it("MONTHLY, sign-up open: the match is NOT announced the weekly way beside the list", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    const out = await instructions(TUE_0930);
    expect(out.some((i) => i.key === `${m.id}:announce-match`)).toBe(false);
  });

  it("MONTHLY, sign-up open: no weekly 'List published' for its match either", async () => {
    // Drop-out Thursday 18:00, the list Friday 10:00, for Monday's game.
    const deadlines = { dropOutDeadlineDay: 4, dropOutDeadlineTime: "18:00", listPublishDay: 5, listPublishTime: "10:00" };
    /** Fri 30 Oct, 10:05 London (GMT). */
    const FRI_PUBLISH = new Date("2026-10-30T10:05:00.000Z");
    const m = novMatch();
    Object.assign(m.activity.org, deadlines);
    // The weekly shape of the same week: the list goes out.
    setWorld(m, { monthly: false });
    expect((await instructions(FRI_PUBLISH)).some((i) => i.key === `${m.id}:list-published`)).toBe(true);
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    expect((await instructions(FRI_PUBLISH)).some((i) => i.key === `${m.id}:list-published`)).toBe(false);
  });

  it("the list the group has already seen is not posted again; a changed one waits out the 30 minutes", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    const first = (await instructions(TUE_0930)).find((i) => i.key.startsWith(PREFIX))!;
    const hash = first.key.slice(PREFIX.length).split(":")[0];
    const seen = (minsAgo: number, h = hash): Shown => ({ key: `${PREFIX}${h}:0`, kind: "group-message", createdAt: new Date(TUE_0930.getTime() - minsAgo * 60_000) });

    setWorld(m, { monthly: true, signupMonth: signupMonth(), shown: [seen(120)] });
    expect((await instructions(TUE_0930)).some((i) => i.key.startsWith(PREFIX))).toBe(false);

    setWorld(m, { monthly: true, signupMonth: signupMonth(), shown: [seen(10, "0000000000000000")] });
    expect((await instructions(TUE_0930)).some((i) => i.key.startsWith(PREFIX))).toBe(false);

    setWorld(m, { monthly: true, signupMonth: signupMonth(), shown: [seen(31, "0000000000000000")] });
    const again = (await instructions(TUE_0930)).filter((i) => i.key.startsWith(PREFIX));
    expect(again.map((i) => i.key)).toEqual([`${PREFIX}${hash}:1`]);
  });

  it("never at night, and never once sign-up has ended", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    // Mon 26 Oct, 23:00 London.
    expect((await instructions(new Date("2026-10-26T23:00:00.000Z"))).some((i) => i.key.startsWith(PREFIX))).toBe(false);
    // Sat 31 Oct, 20:00 London, two days before the first game: sign-up ends on the dot.
    expect((await instructions(new Date("2026-10-31T19:59:00.000Z"))).some((i) => i.key.startsWith(PREFIX))).toBe(true);
    expect((await instructions(new Date("2026-10-31T20:00:00.000Z"))).some((i) => i.key.startsWith(PREFIX))).toBe(false);
  });

  it("a club with attendance switched off gets no sign-up list", async () => {
    const m = novMatch();
    setWorld(m, { monthly: true, signupMonth: signupMonth() });
    features.attendance = false;
    try {
      expect((await instructions(TUE_0930)).some((i) => i.key.startsWith(PREFIX))).toBe(false);
    } finally {
      features.attendance = true;
    }
  });
});

// ── Slice 4 (2026-10-06): the month's price, payments and reminders ─────
describe("PAYMENTS: the priced list, the count and the reminder DMs", () => {
  /** Mon 2 Nov 2026, 20:00 London (GMT). */
  const NOV_KICKOFF = new Date("2026-11-02T20:00:00.000Z");
  /** Fri 30 Oct 2026, 21:00 London. */
  const PAY_BY = new Date("2026-10-30T21:00:00.000Z");
  const novMatch = () => match({ id: "m-mon-2-nov", date: NOV_KICKOFF, attendances: [], rollingSeededAt: null });
  const P = `org-${ORG.id}:mpy:`;
  /** Alex confirmed, Bilal says paid, Chris and Dave owe. Sam (the collector) is a regular too. */
  const pricedMonth = (over: Record<string, unknown> = {}) => ({
    id: "month-nov",
    orgId: ORG.id,
    activityId: "mon-7",
    monthStart: new Date("2026-11-01T00:00:00.000Z"),
    status: "running",
    listOpenedAt: new Date("2026-10-26T10:00:00.000Z"),
    sharePerGamePence: 750,
    concessionPerGamePence: null,
    venueCostPence: null,
    payByAt: PAY_BY,
    pricedAt: new Date("2026-10-27T12:00:00.000Z"),
    summarySentAt: null,
    activity: { name: "Monday 3-a-side", venue: "Goals", dayOfWeek: 1, time: "20:00", sport: { playersPerTeam: 3 } },
    org: { language: "en" },
    members: [...MEMBERS, { userId: "u-sam", name: "Sam Collector", slot: 5 }].map((mm) => ({
      userId: mm.userId,
      kind: "regular",
      tier: "standard",
      slot: mm.slot,
      note: null,
      leftAt: null,
      source: "carry-over",
      paidAt: mm.userId === "u-alex" ? new Date("2026-10-28T09:00:00.000Z") : null,
      paidClaimedAt: mm.userId === "u-bilal" ? new Date("2026-10-28T09:00:00.000Z") : null,
      paidAmountPence: mm.userId === "u-alex" ? 3750 : null,
      paidClaimedAmountPence: null,
      gamesCovered: 5,
      creditsApplied: mm.userId === "u-chris" ? 1 : 0,
      amountDuePence: mm.userId === "u-chris" ? 3000 : 3750,
      paygMatchIds: [],
      user: { name: mm.name },
    })),
    ...over,
  });
  const world = (o: { shown?: Shown[]; month?: Record<string, unknown> } = {}) => {
    const m = novMatch();
    setWorld(m, { monthly: true, pricedMonth: o.month ?? pricedMonth(), shown: o.shown });
    // The month's members are all still in the club, and have phones.
    overrides.membership = {
      findMany: async (args: unknown) =>
        ((args as { where?: { userId?: { in: string[] } } }).where?.userId?.in ?? []).map((userId) => ({ userId })),
    };
    overrides.organisation = {
      findFirst: async () => ({ ...ORG }),
      findUnique: async () => ({
        paymentHolderId: "u-sam",
        paymentInstructions: "Bank details are in the group description.",
        squadMode: "monthly",
        approvalStatus: "approved",
        dormantAt: clubDormant ? new Date("2026-10-01T00:00:00.000Z") : null,
        billingStatus: "exempt",
        // The club tracks payments: with both flags off nothing here is sent
        // (2026-11-03, payments-off-scheduler.test.ts).
        paymentTrackingEnabled: true,
      }),
    };
    overrides.user = {
      findUnique: async () => ({ name: "Sam Collector", phoneNumber: "+447700900999" }),
      findMany: async (args: unknown) =>
        ((args as { where: { id: { in: string[] } } }).where.id.in ?? []).map((id) => ({ id, phoneNumber: `+4477009${id.length}${id.charCodeAt(2)}` })),
    };
    return m;
  };
  let clubDormant = false;
  const at = (iso: string) => new Date(iso);
  const pay = async (iso: string) => (await instructions(at(iso))).filter((i) => i.key.startsWith(P));

  it("WEEKLY: nothing of the month's payments is read or sent", async () => {
    setWorld(novMatch(), { monthly: false });
    const out = await instructions(at("2026-10-29T21:30:00.000Z"));
    expect(signupReads).not.toHaveBeenCalled();
    expect(out.some((i) => i.key.includes(":mpy:"))).toBe(false);
  });

  it("PAYMENTS OFF (the Vets, 2026-11-03): neither tracked nor collected, so the priced list, the count and every reminder DM are not sent", async () => {
    world();
    features.paymentTracking = false;
    features.paymentCollection = false;
    try {
      for (const iso of ["2026-10-27T12:30:00.000Z", "2026-10-29T21:30:00.000Z", "2026-10-30T10:00:00.000Z", "2026-11-01T10:00:00.000Z"]) {
        const out = await instructions(at(iso));
        expect(out.filter((i) => i.key.includes(":mpy:")), iso).toEqual([]);
        // The monthly announcement (Kemal's wording, 3 Nov) says who is in
        // ("Paid for the month? You're in every game"): attendance, not a
        // payment message, so it stays.
        const money = out.filter((i) => !i.key.endsWith(":announce-match") && "text" in i && /£|paid|pay /i.test(String((i as { text?: string }).text ?? "")));
        expect(money, iso).toEqual([]);
      }
    } finally {
      features.paymentTracking = true;
      features.paymentCollection = true;
    }
  });

  it("the priced list is posted once per price: amounts, the pay-by date, the club's own instructions", async () => {
    world();
    const out = await pay("2026-10-27T12:30:00.000Z");
    expect(out).toHaveLength(1);
    const post = out[0] as { kind: string; key: string; text: string };
    expect(post.kind).toBe("group-message");
    expect(post.key.startsWith(`${P}priced:month-nov:`)).toBe(true);
    expect(post.text).toBe(
      [
        "📋 List for November: £7.50 a game, pay Sam by Fri 30 Oct, 21:00",
        "(5 games = £37.50. Credits are already taken off.)",
        "",
        "1. Alex (paid £37.50)",
        "2. Bilal (paid £37.50)",
        "3. Chris (£30)",
        "4. Dave (£37.50)",
        "5. Sam Collector (£37.50)",
        "6.",
        "",
        "Payment: Bank details are in the group description.",
        'Paid? Add (paid) after your name and paste the list, or DM me "paid".',
      ].join("\n"),
    );
    // Posted already: not again. (A new price is a new key.)
    world({ shown: [{ key: post.key, kind: "group-message", createdAt: at("2026-10-27T12:30:00.000Z") }] });
    expect(await pay("2026-10-27T15:00:00.000Z")).toEqual([]);
    world({
      shown: [{ key: post.key, kind: "group-message", createdAt: at("2026-10-27T12:30:00.000Z") }],
      month: pricedMonth({ payByAt: at("2026-10-31T21:00:00.000Z") }),
    });
    const again = await pay("2026-10-27T15:00:00.000Z");
    expect(again.map((i) => i.kind)).toEqual(["group-message"]);
    expect(again[0].key).not.toBe(post.key);
  });

  it("a day before the pay-by date: the count in the group, and a DM to each regular who has not paid", async () => {
    const seen = [{ key: `${P}priced:month-nov:x`, kind: "group-message", createdAt: at("2026-10-27T12:30:00.000Z") }];
    world({ shown: seen, month: pricedMonth() });
    // The priced post for THIS price is not in `shown`, so it is due too; look at the rest.
    const out = (await pay("2026-10-29T21:30:00.000Z")).filter((i) => !i.key.startsWith(`${P}priced:`));
    expect(out.map((i) => i.key).sort()).toEqual([`${P}dm:month-nov:u-chris:r1`, `${P}dm:month-nov:u-dave:r1`, `${P}group:month-nov:count`].sort());
    const group = out.find((i) => i.kind === "group-message") as { text: string };
    // Chris and Dave. Not Alex (confirmed), not Bilal (says paid), not Sam (the collector).
    expect(group.text).toBe("💷 2 still to pay for November, by Fri 30 Oct, 21:00.");
    const chris = out.find((i) => i.key.endsWith("u-chris:r1")) as { kind: string; text: string; targetUser: string };
    expect(chris.kind).toBe("dm");
    expect(chris.targetUser).toBe("u-chris");
    expect(chris.text).toBe(
      "👋 Chris, your place for November is £30, to pay by Fri 30 Oct, 21:00. That is 5 games, with 1 credit taken off. Please pay Sam by bank transfer.\n\n" +
        "Bank details are in the group description.\n\nReply *paid* when you have.",
    );
    // Never a pay link: bank transfer only (D5).
    for (const i of out) expect((i as { text: string }).text).not.toMatch(/https?:/);
  });

  it("nothing before the last 24 hours, and nothing at night", async () => {
    world();
    expect((await pay("2026-10-29T20:00:00.000Z")).filter((i) => !i.key.startsWith(`${P}priced:`))).toEqual([]);
    expect(await pay("2026-10-29T23:00:00.000Z")).toEqual([]);
  });

  it("each DM once: the second on the deadline day, then one a day for three days, then silence", async () => {
    const r1 = (u: string) => ({ key: `${P}dm:month-nov:${u}:r1`, kind: "dm", createdAt: at("2026-10-29T21:30:00.000Z") });
    const sent: Shown[] = [{ key: `${P}group:month-nov:count`, kind: "group-message", createdAt: at("2026-10-29T21:30:00.000Z") }, r1("u-chris"), r1("u-dave")];
    const dms = async (iso: string, shown: Shown[]) => {
      world({ shown });
      return (await pay(iso)).filter((i) => i.kind === "dm").map((i) => i.key).sort();
    };
    expect(await dms("2026-10-29T21:45:00.000Z", sent)).toEqual([]);
    expect(await dms("2026-10-30T08:05:00.000Z", sent)).toEqual([]); // 08:05 London: not yet daytime
    expect(await dms("2026-10-30T09:05:00.000Z", sent)).toEqual([`${P}dm:month-nov:u-chris:r2`, `${P}dm:month-nov:u-dave:r2`]);
    const r2 = (u: string) => ({ key: `${P}dm:month-nov:${u}:r2`, kind: "dm", createdAt: at("2026-10-30T09:05:00.000Z") });
    const both = [...sent, r2("u-chris"), r2("u-dave")];
    expect(await dms("2026-10-30T18:00:00.000Z", both)).toEqual([]);
    expect(await dms("2026-10-31T10:00:00.000Z", both)).toEqual([`${P}dm:month-nov:u-chris:late:2026-10-31`, `${P}dm:month-nov:u-dave:late:2026-10-31`]);
    const late = (u: string, day: string) => ({ key: `${P}dm:month-nov:${u}:late:${day}`, kind: "dm", createdAt: at(`${day}T10:00:00.000Z`) });
    const three = [...both, ...["2026-10-31", "2026-11-01", "2026-11-02"].flatMap((d) => [late("u-chris", d), late("u-dave", d)])];
    expect(await dms("2026-11-02T15:00:00.000Z", three)).toEqual([]);
    expect(await dms("2026-11-03T10:00:00.000Z", three)).toEqual([]);
  });

  it("a dormant club is reminded of nothing: the reminders check the club themselves", async () => {
    world();
    clubDormant = true;
    try {
      expect(await pay("2026-10-29T21:30:00.000Z")).toEqual([]);
    } finally {
      clubDormant = false;
    }
  });

  it("somebody the collector said has NOT arrived is chased again", async () => {
    world({ shown: [{ key: `${P}declined:month-nov:u-bilal`, kind: "month-pay-declined", createdAt: at("2026-10-29T10:00:00.000Z") }] });
    const out = (await pay("2026-10-29T21:30:00.000Z")).filter((i) => i.kind === "dm").map((i) => i.key);
    expect(out).toContain(`${P}dm:month-nov:u-bilal:r1`);
  });
});

describe("MONTHLY: WHEN the week's list goes out (Kemal, 2026-11-03: the morning after each game, and when the squad changes)", () => {
  // The game before was Mon 12 Oct; this one is Mon 19 Oct, 20:00 London.
  const NEXT_KICKOFF = new Date("2026-10-19T19:00:00.000Z");
  /** Tue 13 Oct, 08:00 London: the first 08:00 after the last game ended, when the regulars are put on (`seedDueMonthlySquads`). */
  const SEED_0800 = new Date("2026-10-13T07:00:00.000Z");
  const at = (iso: string) => new Date(iso);
  const listKeys = (out: Awaited<ReturnType<typeof instructions>>) => out.filter((i) => i.key.includes("month-list")).map((i) => i.key);

  it("the night of the game: nothing for the next game, whose regulars are not on it yet", async () => {
    const m = match({ id: "m-mon-19-oct", date: NEXT_KICKOFF, rollingSeededAt: null });
    setWorld(m, { monthly: true });
    // Mon 12 Oct, 21:45 London, after the final whistle.
    expect(listKeys(await instructions(at("2026-10-12T20:45:00.000Z")))).toEqual([]);
  });

  it("the morning after: posted once at the start of the club's day, not in the quiet hour after the 08:00 seed", async () => {
    const m = match({ id: "m-mon-19-oct", date: NEXT_KICKOFF, rollingSeededAt: SEED_0800 });
    setWorld(m, { monthly: true });
    // Tue 13 Oct, 08:30 London: seeded, but still the quiet hours.
    expect(listKeys(await instructions(at("2026-10-13T07:30:00.000Z")))).toEqual([]);
    // Tue 13 Oct, 09:00 London: the list, the first of this game.
    const hash = weekListHash(listText(m));
    expect(listKeys(await instructions(at("2026-10-13T08:00:00.000Z")))).toEqual([`${m.id}:month-list:${hash}:0`]);
  });

  it("nothing changed: not posted again that week; one change later: posted again, once", async () => {
    const m = match({ id: "m-mon-19-oct", date: NEXT_KICKOFF, rollingSeededAt: SEED_0800 });
    const hash = weekListHash(listText(m));
    const morningPost = { key: `${m.id}:month-list:${hash}:0`, kind: "group-message", createdAt: at("2026-10-13T08:00:00.000Z") };
    setWorld(m, { monthly: true, shown: [morningPost] });
    for (const iso of ["2026-10-13T08:31:00.000Z", "2026-10-14T12:00:00.000Z", "2026-10-17T16:05:00.000Z"]) {
      expect(listKeys(await instructions(at(iso))), iso).toEqual([]);
    }
    // Wed 14 Oct: Bilal can't make it.
    m.attendances[1].status = "DROPPED";
    setWorld(m, { monthly: true, shown: [morningPost] });
    expect(listKeys(await instructions(at("2026-10-14T12:00:00.000Z")))).toEqual([`${m.id}:month-list:${weekListHash(listText(m))}:1`]);
  });

  it("a member's paste or a reply that showed the same list counts: no second post that morning", async () => {
    const m = match({ id: "m-mon-19-oct", date: NEXT_KICKOFF, rollingSeededAt: SEED_0800 });
    const hash = weekListHash(listText(m));
    for (const kind of ["group-message", "month-list-seen"]) {
      setWorld(m, { monthly: true, shown: [{ key: `${m.id}:month-list:${hash}:0`, kind, createdAt: at("2026-10-13T07:45:00.000Z") }] });
      expect(listKeys(await instructions(at("2026-10-13T08:00:00.000Z"))), kind).toEqual([]);
    }
  });
});

describe("MONTHLY: the names on the week's list", () => {
  it("first names only, and a member with no name is shown by the name MatchTime knows him by (his alias), never '(unnamed)' or a phone", async () => {
    const m = match();
    (m.attendances[3].user as { name: string | null }).name = null;
    setWorld(m, { monthly: true });
    overrides.user = {
      findUnique: async () => ({ name: "Sam Collector", phoneNumber: "+447700900999" }),
      findMany: async () => REGULARS.map((n) => ({ id: `u-${n.toLowerCase()}`, name: n === "Dave" ? null : `${n} Surname` })),
    };
    overrides.userAlias = { findMany: async () => [{ userId: "u-dave", orgId: ORG.id, alias: "davey boy" }] };
    const post = (await instructions(THU_10AM)).find((i) => i.key.includes("month-list")) as { text: string };
    expect(post.text).toContain("*October squad:*\n1. Alex\n2. Bilal\n3. Chris\n4. Davey\n");
    expect(post.text).not.toMatch(/unnamed|\+44|Surname/);
  });
});
