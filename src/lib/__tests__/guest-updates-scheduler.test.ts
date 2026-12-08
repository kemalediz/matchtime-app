/**
 * GUESTS GET THE UPDATES THE GROUP GETS (Kemal, 8 Dec 2026), through the
 * scheduler. Tonight a guest's match-day DM went at 17:00 with no team; the
 * teams were made at 18:48 and nothing followed. Now:
 *   - teams made after his match-day DM: a follow-up DM with the sheet;
 *   - the 2h gear reminder: the group post, plus a DM to each guest;
 *   - the rating DM: a partner guest reads it in his home club's language,
 *     and is not asked when he opted out of rating DMs at home.
 *
 * The real `computeDuePosts`, Prisma mocked (guest-matchday-scheduler.test.ts
 * and rating-dm-skips-players-who-rated.test.ts). No model, no network.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.AUTH_SECRET ??= "test-secret-for-magic-links";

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

const flags = vi.hoisted(() => ({ teamBalancing: true, listAnnouncer: null as string | null }));
vi.mock("@/lib/org-features", () => ({
  getOrgFeatures: async () => ({
    listAnnouncer: flags.listAnnouncer,
    botEnabled: true,
    attendance: true,
    bench: true,
    teamBalancing: flags.teamBalancing,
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
  }),
}));
vi.mock("@/lib/message-analyzer", () => ({ composeChaseText: async () => null }));
vi.mock("@/lib/admin-channel", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin-channel")>()),
  loadAdminChannel: async () => null,
}));
vi.mock("@/lib/guest-dm-out-route", () => ({ dmOutReachesGuestMatch: async () => true }));

import { computeDuePosts } from "@/lib/bot-scheduler";
import { guestTeamsFingerprint } from "@/lib/guest-matchday-rules";

const GROUP = "group-sutton@g.us";
const ORG = { id: "org-sutton", whatsappGroupId: GROUP, whatsappBotEnabled: true, paygPricePence: null };
/** Tue 8 Dec 2026, 21:30 London (GMT). */
const KICKOFF = new Date("2026-12-08T21:30:00.000Z");
const MATCH_ID = "m-tue-8-dec";

function att(userId: string, i: number) {
  return {
    id: `att-${userId}`,
    userId,
    status: "CONFIRMED",
    position: i + 1,
    paidAt: null,
    directPendingAt: null,
    paymentMethod: null,
    user: { id: userId, name: userId.charAt(0).toUpperCase() + userId.slice(1), phoneNumber: `+44770090010${i}` },
  };
}

const TEAMS = [
  { userId: "sidney", team: "RED", user: { id: "sidney", name: "Sidney" } },
  { userId: "bob", team: "YELLOW", user: { id: "bob", name: "Bob" } },
];

function game(over: { status?: string; teams?: typeof TEAMS } = {}) {
  return {
    id: MATCH_ID,
    date: KICKOFF,
    status: over.status ?? "UPCOMING",
    maxPlayers: 14,
    feePerPlayer: 8,
    isHistorical: false,
    activityId: "sutton-tue",
    attendanceDeadline: new Date("2026-12-08T16:30:00.000Z"),
    rollingSeededAt: null,
    rollingSeededFromMatchId: null,
    postMatchEndFlow: true,
    paymentLinksReleasedAt: null,
    feePendingConfirm: null,
    redScore: 3,
    yellowScore: 2,
    attendances: ["sidney", "bob"].map(att),
    teamAssignments: over.teams ?? [],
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
      sport: { name: "Football 7-a-side", playersPerTeam: 7, teamLabels: null, mvpLabel: "Man of the Match" },
      org: { name: "Sutton FC", paymentCollectionEnabled: false, paymentHolderId: null, teamLabels: null, language: "en" },
    },
  };
}

/** Sidney is this match's guest: from FNF (Turkish) unless `pool`; Bob is a member. */
async function run(now: Date, m: unknown, sent: string[] = [], o: { pool?: boolean; homeRatingOptOut?: boolean; history?: Array<{ key: string; createdAt: Date }>; proposal?: string } = {}) {
  overrides.adminTeamProposal = { findUnique: async () => (o.proposal ? { state: o.proposal } : null), findFirst: async () => null, findMany: async () => [] };
  overrides.organisation = {
    findFirst: async () => ORG,
    findUnique: async () => ORG,
    findMany: async (args: unknown) => {
      const ids = (args as { where?: { id?: { in?: string[] } } }).where?.id?.in ?? [];
      return ids.includes("org-fnf") ? [{ id: "org-fnf", language: "tr" }] : [];
    },
  };
  overrides.match = { findMany: async () => [m] };
  overrides.sentNotification = {
    findMany: async (args: unknown) => {
      const where = (args as { where?: { key?: { startsWith?: string } } }).where ?? {};
      if (where.key?.startsWith) return (o.history ?? []).filter((h) => h.key.startsWith(where.key!.startsWith!));
      return sent.map((key) => ({ key, targetUser: null, createdAt: new Date(0) }));
    },
    findFirst: async () => null,
  };
  overrides.sport = { findUnique: async () => ({ name: "Football 7-a-side" }) };
  overrides.activity = { count: async () => 0, findMany: async () => [] };
  overrides.user = { findMany: async () => [] };
  overrides.membership = {
    findFirst: async () => null,
    findMany: async (args: unknown) => {
      const where = (args as { where?: { guestMatchId?: string; orgId?: unknown; subRatingDm?: boolean; userId?: { in?: string[] } } }).where ?? {};
      const home = o.pool ? null : "org-fnf";
      if (where.guestMatchId === MATCH_ID && where.orgId === ORG.id) {
        return [{ userId: "sidney", guestFromOrgId: home, subMatchInviteDm: true }];
      }
      // His home club's row.
      const inHomes = (where.orgId as { in?: string[] } | undefined)?.in;
      if (home && inHomes?.includes(home)) return [{ userId: "sidney", orgId: home, subMatchInviteDm: true, subRatingDm: o.homeRatingOptOut ? false : true }];
      return [];
    },
  };
  const res = await computeDuePosts(GROUP, now);
  return (res?.instructions ?? []) as Array<{ kind: string; key: string; text?: string; targetUser?: string; teamsShown?: unknown }>;
}

beforeEach(() => {
  for (const k of Object.keys(overrides)) delete overrides[k];
  flags.teamBalancing = true;
  flags.listAnnouncer = null;
});

describe("the teams follow-up", () => {
  it("THE 8 DEC CASE: DM at 17:00 without teams, teams made at 18:48: the next poll DMs him the sheet", async () => {
    const out = await run(new Date("2026-12-08T18:49:00.000Z"), game({ status: "TEAMS_GENERATED", teams: TEAMS }), [`${MATCH_ID}:guest-matchday:sidney`], { pool: true });
    const dms = out.filter((i) => i.key.includes(":guest-teams:"));
    expect(dms).toHaveLength(1);
    expect(dms[0]).toMatchObject({ kind: "dm", targetUser: "sidney", key: `${MATCH_ID}:guest-teams:sidney:${guestTeamsFingerprint("sidney", TEAMS, ["Red", "Yellow"])}:1` });
    expect(dms[0].text).toBe(
      "⚽ *Teams for tonight*: 21:30 at Goals Sutton\n\n*Red*:\n1. Sidney\n\n*Yellow*:\n1. Bob\n\nYou're playing for *Sutton FC* on *Red*.",
    );
  });

  it("teams before 17:00: folded into the match-day DM, no follow-up, the sheet recorded on claim", async () => {
    const out = await run(new Date("2026-12-08T17:02:00.000Z"), game({ status: "TEAMS_GENERATED", teams: TEAMS }), [], { pool: true });
    const guestDms = out.filter((i) => i.targetUser === "sidney");
    expect(guestDms.map((i) => i.key)).toEqual([`${MATCH_ID}:guest-matchday:sidney`]);
    expect(guestDms[0].text).toContain("You're on *Red*.");
    expect(guestDms[0].text).toContain("*Yellow*:\n1. Bob");
    expect(guestDms[0].teamsShown).toEqual({ key: `${MATCH_ID}:guest-teams:sidney:${guestTeamsFingerprint("sidney", TEAMS, ["Red", "Yellow"])}:1` });
  });
});

describe("the teams follow-up: gates", () => {
  const AFTER = new Date("2026-12-08T18:49:00.000Z");
  const guestTeams = (out: Awaited<ReturnType<typeof run>>) => out.filter((i) => i.key.includes(":guest-teams:"));

  it("teams proposed in the admin group, no YES yet: nothing to the guest", async () => {
    const out = await run(AFTER, game({ status: "TEAMS_GENERATED", teams: TEAMS }), [`${MATCH_ID}:guest-matchday:sidney`], { pool: true, proposal: "proposed" });
    expect(guestTeams(out)).toEqual([]);
  });

  it("teamBalancing off: the follow-up is gated out", async () => {
    flags.teamBalancing = false;
    const out = await run(AFTER, game({ status: "TEAMS_GENERATED", teams: TEAMS }), [`${MATCH_ID}:guest-matchday:sidney`], { pool: true });
    expect(guestTeams(out)).toEqual([]);
  });

  it("a cancelled or completed match: nothing", async () => {
    for (const status of ["CANCELLED", "COMPLETED"]) {
      const out = await run(AFTER, game({ status, teams: TEAMS }), [`${MATCH_ID}:guest-matchday:sidney`], { pool: true });
      expect(guestTeams(out)).toEqual([]);
    }
  });
});

describe("the gear reminder", () => {
  it("a cancelled match: no gear DM", async () => {
    const out = await run(new Date("2026-12-08T19:35:00.000Z"), game({ status: "CANCELLED" }), [], { pool: true });
    expect(out.filter((i) => i.key.includes("football-gear-reminder"))).toEqual([]);
  });

  it("2h before kickoff: the group post, and the same words to the guest by DM, in his language", async () => {
    const out = await run(new Date("2026-12-08T19:35:00.000Z"), game(), [`${MATCH_ID}:guest-matchday:sidney`]);
    const group = out.find((i) => i.key === `${MATCH_ID}:football-gear-reminder`);
    const dm = out.find((i) => i.key === `${MATCH_ID}:football-gear-reminder:sidney`);
    expect(group?.kind).toBe("group-message");
    expect(dm).toMatchObject({ kind: "dm", targetUser: "sidney" });
    expect(dm?.text).not.toBe(group?.text);
    expect(dm?.text).toMatch(/kaleci eldiveni|eldiven/i);
    // A member gets no DM.
    expect(out.some((i) => i.key === `${MATCH_ID}:football-gear-reminder:bob`)).toBe(false);
  });

  it("the group's went already: the guest still gets his; his claimed: not again", async () => {
    const a = await run(new Date("2026-12-08T19:40:00.000Z"), game(), [`${MATCH_ID}:football-gear-reminder`], { pool: true });
    expect(a.filter((i) => i.key.startsWith(`${MATCH_ID}:football-gear-reminder`)).map((i) => i.key)).toEqual([`${MATCH_ID}:football-gear-reminder:sidney`]);
    const b = await run(new Date("2026-12-08T19:40:00.000Z"), game(), [`${MATCH_ID}:football-gear-reminder`, `${MATCH_ID}:football-gear-reminder:sidney`], { pool: true });
    expect(b.filter((i) => i.key.startsWith(`${MATCH_ID}:football-gear-reminder`))).toEqual([]);
  });

  it("outside the 2h window: nothing", async () => {
    const out = await run(new Date("2026-12-08T18:00:00.000Z"), game(), [], { pool: true });
    expect(out.filter((i) => i.key.includes("football-gear-reminder"))).toEqual([]);
  });
});

describe("the rating DM", () => {
  const MORNING_AFTER = new Date("2026-12-09T08:10:00.000Z");
  const rateDm = (out: Awaited<ReturnType<typeof run>>, u: string) => out.find((i) => i.key === `${MATCH_ID}:rate-dm:${u}`);

  it("a partner guest from a Turkish club reads it in Turkish; the member in the club's language", async () => {
    const out = await run(MORNING_AFTER, game({ status: "COMPLETED" }));
    expect(rateDm(out, "bob")?.text).toMatch(/Rate|rate/);
    const sidney = rateDm(out, "sidney")?.text ?? "";
    expect(sidney).not.toBe("");
    expect(sidney).not.toBe(rateDm(out, "bob")?.text);
    expect(sidney).toMatch(/[çğışöüİ]/);
  });

  it("opted out of rating DMs at his home club: not asked", async () => {
    const out = await run(MORNING_AFTER, game({ status: "COMPLETED" }), [], { homeRatingOptOut: true });
    expect(rateDm(out, "sidney")).toBeUndefined();
    expect(rateDm(out, "bob")).toBeDefined();
  });

  it("a guest opted out at home is no candidate: with everyone else DMed, nothing is outstanding and the engagement is not re-read", async () => {
    let engagementReads = 0;
    const out = await run(MORNING_AFTER, game({ status: "COMPLETED" }), [`${MATCH_ID}:rate-dm:bob`, `${MATCH_ID}:rate-promo`], { homeRatingOptOut: true });
    void out;
    overrides.rating = { findMany: async () => { engagementReads++; return []; } };
    await computeDuePosts(GROUP, MORNING_AFTER);
    expect(engagementReads).toBe(0);
  });

  it("the promo does not wait for a guest who opted out at home", async () => {
    const out = await run(MORNING_AFTER, game({ status: "COMPLETED" }), [`${MATCH_ID}:rate-dm:bob`], { homeRatingOptOut: true });
    expect(out.some((i) => i.key === `${MATCH_ID}:rate-promo`)).toBe(true);
  });

  it("a pool guest: the club's language, as before", async () => {
    const out = await run(MORNING_AFTER, game({ status: "COMPLETED" }), [], { pool: true });
    expect(rateDm(out, "sidney")?.text?.replace(/https?:\S+/g, "")).toBe(rateDm(out, "bob")?.text?.replace(/https?:\S+/g, ""));
  });
});
