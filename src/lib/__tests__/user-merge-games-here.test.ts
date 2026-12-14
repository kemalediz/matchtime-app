/**
 * Review of af0bd8de, 2: the membership combine keeps a pool guest's marks
 * over the organiser's placeholder of him only when that placeholder is a
 * one-off, whose only game at the club is the guest's match. The snapshot
 * (`loadMergeSnapshot`) gives each membership at a club BOTH users belong
 * to its games there (`matchIdsHere`, any status), and leaves it unknown
 * elsewhere.
 */
import { describe, expect, it, vi } from "vitest";
import { loadMergeSnapshot } from "../user-merge";

const S = "src_user_000000000000000001";
const T = "tgt_user_000000000000000002";

function fakeTx() {
  const relation = () => ({ findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), count: vi.fn().mockResolvedValue(0) });
  const mem = (id: string, userId: string, orgId: string) => ({ id, userId, orgId, role: "PLAYER", leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null });
  const games = [
    { userId: S, matchId: "m-guest", match: { activity: { orgId: "sutton" } } },
    { userId: T, matchId: "m-guest", match: { activity: { orgId: "sutton" } } },
    { userId: T, matchId: "m-old", match: { activity: { orgId: "sutton" } } },
  ];
  const special: Record<string, unknown> = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        name: where.id === S ? "Erhan" : "Erhan Duran",
        email: `${where.id}@placeholder.matchtime`,
        phoneNumber: null,
        isActive: true,
        isSuperadmin: false,
        onboarded: false,
        password: null,
        emailVerified: null,
        _count: { accounts: 0, sessions: 0 },
      })),
    },
    membership: { findMany: vi.fn(async () => [mem("mS", S, "sutton"), mem("mT", T, "sutton"), mem("mS2", S, "fnf")]) },
    attendance: {
      findMany: vi.fn(async ({ where }: { where: { match?: { activity: { orgId: { in: string[] } } } } }) =>
        where.match ? games.filter((g) => where.match!.activity.orgId.in.includes(g.match.activity.orgId)) : [],
      ),
    },
    $queryRawUnsafe: vi.fn(async (sql: string) => (sql.includes("to_regclass") ? [{ t: null }] : [])),
  };
  const cache = new Map<string, unknown>();
  return new Proxy({}, { get: (_t, k: string) => special[k] ?? cache.get(k) ?? (cache.set(k, relation()), cache.get(k)) });
}

describe("loadMergeSnapshot: each shared club's games per membership", () => {
  it("a club both are in: every game each has there; a club only one is in: unknown", async () => {
    const snap = await loadMergeSnapshot(fakeTx() as never, S, T);
    const by = (id: string) => snap.memberships.find((m) => m.id === id);
    expect(by("mS")?.matchIdsHere).toEqual(["m-guest"]);
    expect(by("mT")?.matchIdsHere).toEqual(["m-guest", "m-old"]);
    expect(by("mS2")?.matchIdsHere).toBeUndefined();
  });
});
