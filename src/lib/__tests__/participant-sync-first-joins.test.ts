/**
 * The participant sweep reports who joined for the FIRST time in this
 * read (10 Dec 2026), so the new player welcome DM can follow a join whose
 * event was missed: a membership it made, or a guest it made a member.
 * Not a member it restored after leaving, nor one already active.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  membership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  organisation: { update: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/placeholder-link", () => ({ linkJoinerToPlaceholder: vi.fn(async () => ({ kind: "none" })) }));
vi.mock("@/lib/possible-duplicate-notice", () => ({ notifyPossibleDuplicates: vi.fn(async () => 0) }));
const invites = vi.hoisted(() => ({ adoptGuestWhoJoined: vi.fn(async () => true) }));
vi.mock("@/lib/pool/club-invitation", () => invites);

import { importParticipants } from "@/lib/participant-sync";

const P = [{ phone: "447700900123", pushname: "Liam" }];

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: "liam", name: "Liam" });
  db.membership.create.mockResolvedValue({});
  db.membership.update.mockResolvedValue({});
  db.organisation.update.mockResolvedValue({});
});

describe("importParticipants: first joins", () => {
  it("a membership the sweep made is a first join", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    expect((await importParticipants("sutton", P)).firstJoinUserIds).toEqual(["liam"]);
  });

  it("a brand-new number is a first join, and reported as created by this read (the welcome skips it)", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: "u-new", name: "Liam" });
    db.membership.findUnique.mockResolvedValue(null);
    const res = await importParticipants("sutton", P);
    expect(res.firstJoinUserIds).toEqual(["u-new"]);
    expect(res.createdUserIds).toEqual(["u-new"]);
  });

  it("a known user is never reported as created", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    expect((await importParticipants("sutton", P)).createdUserIds).toEqual([]);
  });

  it("a guest made a member is a first join, even one whose guest row had left", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: new Date("2026-11-20"), guestMatchId: "old", guestFromOrgId: null, guestVia: "pool" });
    expect((await importParticipants("sutton", P)).firstJoinUserIds).toEqual(["liam"]);
  });

  it("an ordinary member restored after leaving is not", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: new Date("2026-11-20"), guestMatchId: null, guestFromOrgId: null, guestVia: null });
    expect((await importParticipants("sutton", P)).firstJoinUserIds).toEqual([]);
  });

  it("an already active member is not", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null });
    expect((await importParticipants("sutton", P)).firstJoinUserIds).toEqual([]);
  });
});
