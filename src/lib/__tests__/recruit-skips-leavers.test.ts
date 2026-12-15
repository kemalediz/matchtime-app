/**
 * "@Match Time DM the recent players" (inviteRecentPlayers) invites only
 * players with a CURRENT, ordinary membership of this club (2026-12-15:
 * Selim left Sutton on 13 Dec and was DM'd an invite on 15 Dec).
 *
 * Past attendance outlives membership, so a leaver, a player an organiser
 * removed, and someone who never had a membership here at all must not be
 * invited; a current member still is. The counts and names the group reply
 * is built from match who was actually invited.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { recruitInvitableIds } from "@/lib/recruit-eligibility";

const membershipFindMany = vi.fn();
const matchFindFirst = vi.fn();
const matchFindMany = vi.fn();
const sentFindUnique = vi.fn();
const sentCreate = vi.fn();
const botJobCreate = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    match: { findFirst: (...a: unknown[]) => matchFindFirst(...a), findMany: (...a: unknown[]) => matchFindMany(...a) },
    membership: { findMany: (...a: unknown[]) => membershipFindMany(...a) },
    sentNotification: {
      findUnique: (...a: unknown[]) => sentFindUnique(...a),
      create: (...a: unknown[]) => sentCreate(...a),
    },
    botJob: { create: (...a: unknown[]) => botJobCreate(...a) },
  },
}));
vi.mock("@/lib/magic-link", () => ({ signMagicLinkToken: () => "tok", MAGIC_LINK_TTL: { actionNudge: 1 } }));
vi.mock("@/lib/short-link", () => ({ buildShortMagicLinkUrl: async () => "https://s/x" }));
vi.mock("@/lib/org-features", () => ({ getOrgFeatures: async () => ({ attendance: true }) }));

import { inviteRecentPlayers } from "@/lib/recruit";

const ORG = "org-sutton";
const LEFT = new Date("2026-12-13T10:00:00Z");

const member = (userId: string, extra: Record<string, unknown> = {}) => ({
  userId,
  orgId: ORG,
  subMatchInviteDm: true,
  leftAt: null,
  removedByOrganiserAt: null,
  guestMatchId: null,
  ...extra,
});

// This club's membership rows. "p-stranger" has none at all.
const ROWS = [
  member("p-current"),
  member("p-left", { leftAt: LEFT }),
  member("p-removed", { removedByOrganiserAt: LEFT, leftAt: null }),
];

beforeEach(() => {
  vi.clearAllMocks();
  matchFindFirst.mockResolvedValue({
    id: "match-next",
    date: new Date("2026-12-16T20:00:00Z"),
    maxPlayers: 14,
    activity: { name: "Tuesday 7-a-side" },
    attendances: [],
  });
  matchFindMany.mockResolvedValue([
    {
      attendances: [
        { userId: "p-current", user: { id: "p-current", name: "Current", phoneNumber: "+447700900001" } },
        { userId: "p-left", user: { id: "p-left", name: "Selim", phoneNumber: "+447700900002" } },
        { userId: "p-removed", user: { id: "p-removed", name: "Removed", phoneNumber: "+447700900003" } },
        { userId: "p-stranger", user: { id: "p-stranger", name: "Stranger", phoneNumber: "+447700900004" } },
      ],
    },
  ]);
  // Honour the query's own scope, as Postgres would.
  membershipFindMany.mockImplementation(async (args: { where: { orgId?: string; userId?: { in: string[] } } }) =>
    ROWS.filter(
      (r) => (!args.where.orgId || r.orgId === args.where.orgId) && (!args.where.userId || args.where.userId.in.includes(r.userId)),
    ),
  );
  sentFindUnique.mockResolvedValue(null);
  sentCreate.mockResolvedValue({});
  botJobCreate.mockResolvedValue({});
});

describe("inviteRecentPlayers: only current members of this club", () => {
  it("invites the current member, not the leaver, the removed player or the never-member", async () => {
    const res = await inviteRecentPlayers(ORG);

    const phones = botJobCreate.mock.calls.map((c) => (c[0] as { data: { phone: string } }).data.phone);
    expect(phones).toEqual(["447700900001"]);
    expect(res.invited).toBe(1);
    expect(res.invitedNames).toEqual(["Current"]);
    expect(res.alreadyInvited ?? 0).toBe(0);
  });

  it("with only leavers and never-members in the recent games, invites nobody", async () => {
    ROWS[0] = member("p-current", { leftAt: LEFT });
    try {
      const res = await inviteRecentPlayers(ORG);
      expect(botJobCreate).not.toHaveBeenCalled();
      expect(res.invited).toBe(0);
      expect(res.invitedNames).toEqual([]);
    } finally {
      ROWS[0] = member("p-current");
    }
  });
});

describe("recruitInvitableIds", () => {
  it("keeps only current, ordinary, subscribed memberships", () => {
    const ids = recruitInvitableIds([
      member("current"),
      member("left", { leftAt: LEFT }),
      member("removed", { removedByOrganiserAt: LEFT }),
      member("guest", { guestMatchId: "m-1" }),
      member("optout", { subMatchInviteDm: false }),
    ]);
    expect([...ids]).toEqual(["current"]);
  });
});
