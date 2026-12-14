/**
 * Kemal, 14 Dec 2026: a friend who books through a member's friend link is a
 * local PLAYER-POOL member booked for that match as a POOL GUEST, exactly as
 * a pool-offer guest is. Tonight's claim (Erhan Duran, Sutton FC) gave the
 * organiser's name-only placeholder his number but left it an ORDINARY club
 * membership: no 17:00 guest DM, no gear reminder, no "(MatchTime player
 * pool)" tag, and treated as a club regular.
 *
 * Here the claim's own write (`markClaimedFriendAsPoolGuest`) runs against an
 * in-memory club, and the readers that hang off guest status run on what it
 * wrote: the match-day DM, the gear reminder, the list's tag, the players
 * page's review list, and the give-back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables = vi.hoisted(() => ({
  membership: [] as Row[],
  guestPlace: [] as Row[],
  attendance: [] as Row[],
  user: [] as Row[],
  match: [] as Row[],
  squadMonthMember: [] as Row[],
  squadCredit: [] as Row[],
  paymentCredit: [] as Row[],
}));

const dbMock = vi.hoisted(() => {
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([k, cond]) => {
      const v = row[k];
      if (cond === null) return v === null || v === undefined;
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as { in?: unknown[]; not?: unknown };
        if (c.in) return c.in.includes(v);
        if ("not" in c) return c.not === null ? v !== null && v !== undefined : v !== c.not;
        // A relation (its row nested here), or a compound unique key (its fields on the row itself).
        return v && typeof v === "object" ? matches(v as Row, cond as Row) : matches(row, cond as Row);
      }
      return v === cond;
    });
  const table = (name: keyof typeof tables) => ({
    findMany: vi.fn(async ({ where }: { where?: Row } = {}) => tables[name].filter((r) => matches(r, where))),
    findUnique: vi.fn(async ({ where }: { where: Row }) => tables[name].find((r) => matches(r, where)) ?? null),
    count: vi.fn(async ({ where }: { where?: Row } = {}) => tables[name].filter((r) => matches(r, where)).length),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = tables[name].filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
    upsert: vi.fn(async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
      const r = tables[name].find((x) => matches(x, where));
      if (r) return Object.assign(r, update);
      const row = { result: "booked", ...create };
      tables[name].push(row);
      return row;
    }),
  });
  return {
    membership: table("membership"),
    guestPlace: table("guestPlace"),
    attendance: table("attendance"),
    user: table("user"),
    match: table("match"),
    squadMonthMember: table("squadMonthMember"),
    squadCredit: table("squadCredit"),
    paymentCredit: table("paymentCredit"),
    organisation: { findMany: vi.fn(async () => []) },
    userAlias: { findMany: vi.fn(async () => []) },
    analyzedMessage: { findMany: vi.fn(async () => []) },
    adminTeamProposal: { findUnique: vi.fn(async () => null) },
    sentNotification: { findMany: vi.fn(async () => []) },
  };
});
vi.mock("../../db", () => ({ db: dbMock }));
const attendance = vi.hoisted(() => ({
  cancelAttendance: vi.fn(async (userId: string, matchId: string) => {
    const r = tables.attendance.find((a) => a.userId === userId && a.matchId === matchId);
    if (r) r.status = "DROPPED";
    return { status: "DROPPED" };
  }),
  registerAttendance: vi.fn(),
}));
vi.mock("../../attendance", () => attendance);
vi.mock("../../pool/after-game-withdraw", () => ({ withdrawAfterGameInvitations: vi.fn(async () => {}) }));
vi.mock("../../guest-dm-out-route", () => ({ dmOutReachesGuestMatch: vi.fn(async () => true) }));

import { markClaimedFriendAsPoolGuest, retirePastGuests, withdrawFriendGuest } from "../../partner-guest";
import { loadOneOffFacts } from "../booked-players";
import { isOneOffPlaceholder } from "../placeholder-claim";
import { guestGearReminderDms, guestMatchdayDms } from "../../guest-matchday";
import { loadPlayerNames } from "../../player-display-name";
import { isGuestMembership } from "../../guest-membership";

const ORG = "org-sutton";
const MATCH = "cmtbrql0h0006009kihhtu153";
const LINK = "cmxmdk9vf000008l5cmqrbpk9";
const ERHAN = "cmxnk16hm001308ldxzcfm689";
const KICKOFF = new Date("2026-12-15T20:00:00Z");
const AT_17 = new Date("2026-12-15T17:05:00Z");

const game = () => ({
  id: MATCH,
  date: KICKOFF,
  status: "UPCOMING",
  feePerPlayer: null,
  teamLabels: [] as string[],
  teamsChangedAt: null,
  attendances: tables.attendance.map((a) => ({ userId: a.userId as string, status: a.status as string, user: { name: "Erhan Duran", phoneNumber: "+447745214974" } })),
  teamAssignments: [],
  activity: {
    orgId: ORG,
    venue: "Goals Sutton",
    feePerPlayer: null,
    feeSplitTotal: false,
    sport: { teamLabels: [] as string[] },
    org: { name: "Sutton FC", language: "en", teamLabels: [] as string[], paymentCollectionEnabled: false, paymentHolderId: null },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  // The organiser's 17:36 "our guest Erhan Duran is IN": a phoneless,
  // provisional, ORDINARY membership, CONFIRMED on the match. The confirm
  // has just written Erhan's number on the user.
  tables.membership = [
    {
      userId: ERHAN,
      orgId: ORG,
      role: "PLAYER",
      leftAt: null,
      removedByOrganiserAt: null,
      provisionallyAddedAt: new Date("2026-12-14T17:36:36Z"),
      lastSeenInGroupAt: null,
      guestMatchId: null,
      guestFromOrgId: null,
      guestVia: null,
      subMatchInviteDm: true,
    },
  ];
  tables.guestPlace = [];
  tables.attendance = [{ matchId: MATCH, userId: ERHAN, status: "CONFIRMED", match: { activity: { orgId: ORG } } }];
  tables.user = [{ id: ERHAN, name: "Erhan Duran", phoneNumber: "+447745214974" }];
  tables.match = [{ id: MATCH, date: KICKOFF, status: "UPCOMING" }];
  tables.squadMonthMember = [];
  tables.squadCredit = [];
  tables.paymentCredit = [];
});

const oneOff = async () => {
  const facts = await loadOneOffFacts(dbMock as never, { userId: ERHAN, orgId: ORG, matchId: MATCH });
  return !!facts && isOneOffPlaceholder(facts);
};

const claim = () => markClaimedFriendAsPoolGuest(dbMock as never, { userId: ERHAN, orgId: ORG, matchId: MATCH, linkId: LINK });

describe("the claimed friend is the link's pool guest", () => {
  it("before the fix's write he is an ordinary member: no guest DM (the incident)", async () => {
    expect(await guestMatchdayDms(game(), { now: AT_17, sentKeys: new Set() })).toEqual([]);
  });

  it("he is a one-off: no other game here, never seen in the group, no monthly or payment record", async () => {
    expect(await oneOff()).toBe(true);
  });

  it("review 1: a manual-placeholder REGULAR with 10 past games is no one-off, stays an ordinary member, and is still a member after retirePastGuests", async () => {
    Object.assign(tables.membership[0], { provisionallyAddedAt: null });
    for (let i = 0; i < 10; i++) {
      tables.attendance.push({ matchId: `past-${i}`, userId: ERHAN, status: "CONFIRMED", match: { activity: { orgId: ORG } } });
      tables.match.push({ id: `past-${i}`, date: new Date(`2026-11-${10 + i}T20:00:00Z`), status: "COMPLETED" });
    }
    expect(await oneOff()).toBe(false);
    // The confirm then claims his number only: no guest marks (pool/confirm.ts).
    expect(isGuestMembership(tables.membership[0])).toBe(false);
    await retirePastGuests(ORG, new Date("2026-12-16T09:00:00Z"));
    expect(tables.membership[0].leftAt).toBeNull();
  });

  it("a game at ANOTHER club does not count against a one-off here", async () => {
    tables.attendance.push({ matchId: "elsewhere", userId: ERHAN, status: "CONFIRMED", match: { activity: { orgId: "org-fnf" } } });
    expect(await oneOff()).toBe(true);
  });

  it("a one-off claimed as the pool guest is retired the morning after, as any pool guest", async () => {
    await claim();
    await retirePastGuests(ORG, new Date("2026-12-16T09:00:00Z"));
    expect(tables.membership[0].leftAt).not.toBeNull();
  });

  it("the claim writes the pool-guest marks, clears the review flag, keeps his place, and records the GuestPlace by the link", async () => {
    expect(await claim()).toBe(true);
    const mem = tables.membership[0];
    expect(mem).toMatchObject({ guestVia: "pool", guestMatchId: MATCH, guestFromOrgId: null, provisionallyAddedAt: null, leftAt: null, role: "PLAYER" });
    expect(isGuestMembership(mem)).toBe(true);
    expect(tables.attendance[0].status).toBe("CONFIRMED");
    expect(tables.guestPlace).toEqual([expect.objectContaining({ orgId: ORG, matchId: MATCH, userId: ERHAN, source: "pool", friendLinkId: LINK, poolOfferId: null, result: "booked" })]);
    expect(attendance.registerAttendance).not.toHaveBeenCalled();
  });

  it("he gets the 17:00 guest DM and the gear reminder", async () => {
    await claim();
    const dms = await guestMatchdayDms(game(), { now: AT_17, sentKeys: new Set() });
    expect(dms.map((d) => d.targetUser)).toEqual([ERHAN]);
    const gear = await guestGearReminderDms(game(), { now: AT_17, sentKeys: new Set(), text: () => "bring shin pads" });
    expect(gear.map((d) => d.targetUser)).toEqual([ERHAN]);
  });

  it("the list shows him with the pool tag", async () => {
    await claim();
    expect((await loadPlayerNames(ORG, [ERHAN], "en")).get(ERHAN)?.display).toBe("Erhan Duran (MatchTime player pool)");
  });

  it("he is not left on the players page's review list (provisionallyAddedAt cleared)", async () => {
    await claim();
    const waiting = await dbMock.membership.findMany({ where: { orgId: ORG, provisionallyAddedAt: { not: null }, leftAt: null } });
    expect(waiting).toEqual([]);
  });

  it("the give-back takes the normal guest path: dropped, GuestPlace withdrawn, a past guest", async () => {
    await claim();
    const done = await withdrawFriendGuest({ userId: ERHAN, matchId: MATCH, orgId: ORG, linkId: LINK, result: "withdrawn", now: AT_17 });
    expect(done).toBe(true);
    expect(attendance.cancelAttendance).toHaveBeenCalledWith(ERHAN, MATCH, expect.objectContaining({ cause: "friend-link" }));
    expect(tables.guestPlace[0]).toMatchObject({ result: "withdrawn", resultAt: AT_17 });
    expect(tables.membership[0].leftAt).toEqual(AT_17);
  });

  it("a row that is already a guest, or has left, is never re-marked: false", async () => {
    tables.membership[0].guestVia = "pool";
    tables.membership[0].guestMatchId = "another-match";
    expect(await claim()).toBe(false);
    expect(tables.guestPlace).toEqual([]);
    tables.membership[0].guestVia = null;
    tables.membership[0].guestMatchId = null;
    tables.membership[0].leftAt = new Date("2026-12-01T00:00:00Z");
    expect(await claim()).toBe(false);
  });
});
