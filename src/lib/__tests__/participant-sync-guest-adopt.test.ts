/**
 * The participant sweep sees a guest in the club's group (Sutton FC,
 * 8 Dec 2026): the join event may have been missed, but being in the
 * participant list is the same proof. He becomes an ordinary member,
 * exactly as on a group-join. Nobody else is touched, and the sweep sends
 * nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  membership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  organisation: { update: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
const link = vi.hoisted(() => ({ linkJoinerToPlaceholder: vi.fn(async () => ({ kind: "none" })) }));
vi.mock("@/lib/placeholder-link", () => link);
vi.mock("@/lib/possible-duplicate-notice", () => ({ notifyPossibleDuplicates: vi.fn(async () => 0) }));
const invites = vi.hoisted(() => ({ adoptGuestWhoJoined: vi.fn() }));
vi.mock("@/lib/pool/club-invitation", () => invites);

import { importParticipants } from "@/lib/participant-sync";

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: "sidney", name: "Sidney" });
  db.membership.update.mockResolvedValue({});
  db.organisation.update.mockResolvedValue({});
  invites.adoptGuestWhoJoined.mockResolvedValue(true);
});

describe("importParticipants: a guest seen in the group", () => {
  it("RED on main: a current guest row is made an ordinary member", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, guestMatchId: "tonight", guestFromOrgId: "mnv", guestVia: "partner" });
    await importParticipants("sutton", [{ phone: "447700900123", pushname: "Sidney" }]);
    expect(invites.adoptGuestWhoJoined).toHaveBeenCalledWith("sutton", "sidney", expect.any(Date));
    // A first membership as a member: the placeholder link runs, as for any new member.
    expect(link.linkJoinerToPlaceholder).toHaveBeenCalled();
  });

  it("an ordinary member is not adopted", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null });
    await importParticipants("sutton", [{ phone: "447700900123", pushname: "Sidney" }]);
    expect(invites.adoptGuestWhoJoined).not.toHaveBeenCalled();
  });

  it("an adoption that throws never stops the sweep", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, guestMatchId: "tonight", guestFromOrgId: "mnv", guestVia: "partner" });
    invites.adoptGuestWhoJoined.mockRejectedValue(new Error("db down"));
    const res = await importParticipants("sutton", [{ phone: "447700900123", pushname: "Sidney" }]);
    expect(res.alreadyKnown).toBe(1);
    expect(db.organisation.update).toHaveBeenCalled();
  });
});
