/**
 * ADMIN PLAYERS, POSITIONS AND RATINGS PAGES: A REFUSAL IS RETURNED, NOT
 * THROWN (2026-12-04).
 *
 * These pages toasted `err.message`, which a production build replaces
 * with "An error occurred in the Server Components render"
 * (lib/action-result.ts). A refusal the organiser can meet (a seed outside
 * 1 to 10, a player who has since left, an empty name, the same player
 * twice in a merge, an alias that is somebody else's) now comes back as
 * `{ ok: false, error }`, before anything is written. Not signed in and
 * not an admin are still thrown.
 *
 * auth / db / org / next are mocked: no live DB, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/strings.en";

const auth = vi.hoisted(() => vi.fn());
const requireOrgAdmin = vi.hoisted(() => vi.fn());
const m = vi.hoisted(() => ({
  membership: null as Record<string, unknown> | null,
  membershipFindUnique: vi.fn(),
  membershipUpdateMany: vi.fn(),
  userUpdate: vi.fn(),
  transaction: vi.fn(),
  aliasFindUnique: vi.fn(),
  aliasDelete: vi.fn(),
  positionUpsert: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/merge-players-core", () => ({ mergePlayersCore: vi.fn() }));
vi.mock("@/lib/player-account-guard", () => ({
  playerEditContext: vi.fn(async () => ({ s: en, refusal: null })),
  isClubOwnedUser: vi.fn(async () => true),
  loadOwnershipFacts: vi.fn(async () => ({ memberships: [] })),
  clubOwnsUser: vi.fn(() => true),
}));
vi.mock("@/lib/db", () => ({
  db: {
    activity: {
      findUnique: vi.fn(async () => ({ orgId: "org-a", sportId: "s-7", sport: { positions: ["GK", "DEF", "MID", "FWD"] } })),
      findMany: vi.fn(async () => [{ id: "act-1" }]),
    },
    membership: { findUnique: m.membershipFindUnique, updateMany: m.membershipUpdateMany },
    user: { update: m.userUpdate },
    userAlias: { findUnique: m.aliasFindUnique, delete: m.aliasDelete },
    playerActivityPosition: { upsert: m.positionUpsert },
    $transaction: m.transaction,
  },
}));

import { mergePlayers, removePlayerAlias, seedPlayerRating, setPlayerPositions, updatePlayerName } from "../players";

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u-admin" } });
  requireOrgAdmin.mockResolvedValue(undefined);
  m.membershipFindUnique.mockResolvedValue({ userId: "u-p", orgId: "org-a" });
  m.membershipUpdateMany.mockResolvedValue({ count: 1 });
  m.transaction.mockImplementation(async (arg: unknown) => (Array.isArray(arg) ? arg : undefined));
  m.positionUpsert.mockImplementation((x: unknown) => x);
});

describe("seedPlayerRating", () => {
  it("a saved seed comes back as { ok: true }", async () => {
    await expect(seedPlayerRating("u-p", "org-a", 7)).resolves.toEqual({ ok: true });
  });

  it("a seed outside 1 to 10 is a refusal, before any write", async () => {
    await expect(seedPlayerRating("u-p", "org-a", 11)).resolves.toEqual({ ok: false, error: "Rating must be between 1 and 10" });
    expect(m.membershipUpdateMany).not.toHaveBeenCalled();
  });

  it("a player who is not in the club is a refusal (the scoped write matched nothing)", async () => {
    m.membershipUpdateMany.mockResolvedValue({ count: 0 });
    await expect(seedPlayerRating("u-p", "org-a", 7)).resolves.toEqual({ ok: false, error: "That player is not a member of this club" });
  });

  it("not an admin is still thrown", async () => {
    requireOrgAdmin.mockRejectedValue(new Error("Admin access required"));
    await expect(seedPlayerRating("u-p", "org-a", 7)).rejects.toThrow("Admin access required");
  });
});

describe("setPlayerPositions", () => {
  it("saved positions come back with ok: true", async () => {
    await expect(setPlayerPositions("u-p", "act-1", ["GK", "XX"])).resolves.toEqual({ ok: true, positions: ["GK"] });
  });

  it("a player who has left the club is a refusal, before any write", async () => {
    m.membershipFindUnique.mockResolvedValue(null);
    await expect(setPlayerPositions("u-p", "act-1", ["GK"])).resolves.toEqual({
      ok: false,
      error: "Player is not a member of this organisation",
    });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("no valid position picked is a refusal, before any write", async () => {
    await expect(setPlayerPositions("u-p", "act-1", ["XX"])).resolves.toEqual({ ok: false, error: "No valid positions picked" });
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

describe("updatePlayerName", () => {
  it.each([
    ["   ", "Name can't be empty"],
    ["x".repeat(101), "Name too long"],
  ])("a bad name (%j) is a refusal, before any write", async (name, error) => {
    await expect(updatePlayerName("u-p", "org-a", name)).resolves.toEqual({ ok: false, error });
    expect(m.userUpdate).not.toHaveBeenCalled();
  });

  it("a player who has left the club is a refusal", async () => {
    m.membershipFindUnique.mockResolvedValue(null);
    await expect(updatePlayerName("u-p", "org-a", "Michael")).resolves.toEqual({
      ok: false,
      error: "Player is not a member of this organisation",
    });
    expect(m.userUpdate).not.toHaveBeenCalled();
  });
});

describe("mergePlayers", () => {
  it("the same player twice is a refusal, before any write", async () => {
    await expect(mergePlayers("org-a", "u-p", "u-p")).resolves.toEqual({ ok: false, error: "Pick two different players" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("a player not in the club is a refusal, before any write", async () => {
    m.membershipFindUnique.mockResolvedValueOnce({ userId: "u-keep" }).mockResolvedValueOnce(null);
    await expect(mergePlayers("org-a", "u-keep", "u-drop")).resolves.toEqual({
      ok: false,
      error: "Both players must be members of this organisation",
    });
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

describe("removePlayerAlias", () => {
  it("a removed alias comes back with ok: true", async () => {
    m.aliasFindUnique.mockResolvedValue({ id: "al-1", userId: "u-p" });
    await expect(removePlayerAlias("u-p", "org-a", "Pat")).resolves.toEqual({ ok: true, removed: true });
    expect(m.aliasDelete).toHaveBeenCalledOnce();
  });

  it("an alias that is gone already comes back as nothing removed", async () => {
    m.aliasFindUnique.mockResolvedValue(null);
    await expect(removePlayerAlias("u-p", "org-a", "Pat")).resolves.toEqual({ ok: true, removed: false });
  });

  it("another player's alias is a refusal, and nothing is deleted", async () => {
    m.aliasFindUnique.mockResolvedValue({ id: "al-1", userId: "u-other" });
    await expect(removePlayerAlias("u-p", "org-a", "Pat")).resolves.toEqual({ ok: false, error: "Alias belongs to a different player" });
    expect(m.aliasDelete).not.toHaveBeenCalled();
  });
});
