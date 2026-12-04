/**
 * UNRESOLVED MESSAGES: A REFUSAL IS RETURNED, NOT THROWN (2026-12-04).
 *
 * The page toasted `err.message`, which a production build replaces with
 * "An error occurred in the Server Components render"
 * (lib/action-result.ts). A refusal the organiser can meet (a nameless
 * sender, a name too short to link, a player who has left, a name already
 * linked to somebody else) now comes back as `{ ok: false, error }`,
 * before the alias or anything else is written.
 *
 * auth / db / org / next-cache are mocked: no live DB, no model.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const requireOrgAdmin = vi.hoisted(() => vi.fn());
const m = vi.hoisted(() => ({
  membershipFindUnique: vi.fn(),
  aliasFindUnique: vi.fn(),
  aliasCreate: vi.fn(),
  messageFindMany: vi.fn(),
  messageUpdateMany: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/org", () => ({ requireOrgAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/attendance", () => ({ registerAttendance: vi.fn(), cancelAttendance: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    membership: { findUnique: m.membershipFindUnique },
    userAlias: { findUnique: m.aliasFindUnique, create: m.aliasCreate },
    analyzedMessage: { findMany: m.messageFindMany, updateMany: m.messageUpdateMany },
    match: { findFirst: vi.fn(async () => null) },
  },
}));

import { assignUnresolvedToPlayer } from "../unresolved";
import { UNKNOWN_SENDER_KEY } from "@/lib/unresolved-grouping";

const ARGS = { orgId: "org-a", pushname: "Patty", userId: "u-p", applyLatestIntent: false };

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u-admin" } });
  requireOrgAdmin.mockResolvedValue(undefined);
  m.membershipFindUnique.mockResolvedValue({ userId: "u-p" });
  m.aliasFindUnique.mockResolvedValue(null);
  m.messageFindMany.mockResolvedValue([]);
});

describe("assignUnresolvedToPlayer", () => {
  it("a link comes back with ok: true", async () => {
    await expect(assignUnresolvedToPlayer(ARGS)).resolves.toEqual({ ok: true, aliasCreated: true, applied: null });
    expect(m.aliasCreate).toHaveBeenCalledOnce();
  });

  it("the nameless bucket is a refusal, and no alias is written", async () => {
    const res = await assignUnresolvedToPlayer({ ...ARGS, pushname: UNKNOWN_SENDER_KEY });
    expect(res.ok).toBe(false);
    expect((res as { error: string }).error).toMatch(/no name at all/);
    expect(m.aliasCreate).not.toHaveBeenCalled();
  });

  it("a name too short to link is a refusal", async () => {
    await expect(assignUnresolvedToPlayer({ ...ARGS, pushname: "P" })).resolves.toEqual({ ok: false, error: "That WhatsApp name is too short to link." });
    expect(m.aliasCreate).not.toHaveBeenCalled();
  });

  it("a player who has left the club is a refusal", async () => {
    m.membershipFindUnique.mockResolvedValue(null);
    await expect(assignUnresolvedToPlayer(ARGS)).resolves.toEqual({ ok: false, error: "Player is not a member of this organisation" });
    expect(m.aliasCreate).not.toHaveBeenCalled();
  });

  it("a name already linked to another player is a refusal, and nothing is written", async () => {
    m.aliasFindUnique.mockResolvedValue({ userId: "u-other" });
    await expect(assignUnresolvedToPlayer(ARGS)).resolves.toEqual({ ok: false, error: '"patty" is already linked to a different player' });
    expect(m.aliasCreate).not.toHaveBeenCalled();
    expect(m.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("not an admin is still thrown", async () => {
    requireOrgAdmin.mockRejectedValue(new Error("Admin access required"));
    await expect(assignUnresolvedToPlayer(ARGS)).rejects.toThrow("Admin access required");
  });
});
