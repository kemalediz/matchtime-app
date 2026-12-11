/**
 * A guest who joins the club's WhatsApp group becomes an ordinary member,
 * however he got in (Sutton FC, 8 Dec 2026). Sidney was a partner guest
 * from Monday night vets; the organiser added him to the group by hand,
 * with no ClubInvitation. The join event stamped his sighting and left the
 * guest row as it was, because the adopter only acted on an accepted
 * invitation. Here: the route adopts any guest row on a join, and a
 * joiner who is not a guest only has his waiting invitations closed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organisation: { findFirst: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  membership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
const notice = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));
vi.mock("@/lib/admin-channel", () => notice);
vi.mock("@/lib/placeholder-link", () => ({ linkJoinerToPlaceholder: vi.fn(async () => ({ kind: "none" })) }));
const invites = vi.hoisted(() => ({ adoptGuestWhoJoined: vi.fn(), closeInvitationsOnJoin: vi.fn() }));
vi.mock("@/lib/pool/club-invitation", () => invites);

import { POST } from "@/app/api/whatsapp/group-join/route";

const KEY = "test-key";
const PHONE = "+447700900123";

function req(): Request {
  return new Request("http://x/api/whatsapp/group-join", {
    method: "POST",
    headers: { "x-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ groupId: "g@g.us", phones: [PHONE] }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_API_KEY = KEY;
  db.organisation.findFirst.mockResolvedValue({ id: "sutton", name: "Sutton FC", language: "en" });
  db.user.findUnique.mockResolvedValue({ id: "sidney", name: "Sidney", email: "s@x" });
  db.membership.update.mockResolvedValue({});
  // An active member here was already seen in the group (no never-seen claim).
  db.membership.updateMany.mockResolvedValue({ count: 0 });
  invites.adoptGuestWhoJoined.mockResolvedValue(true);
  invites.closeInvitationsOnJoin.mockResolvedValue(0);
});

describe("group-join: a guest who joins is adopted", () => {
  it("RED on main: a current partner guest added by an organiser, no invitation, becomes a member and the admins hear he joined", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: "tonight", guestFromOrgId: "mnv", guestVia: "partner" });
    const res = await POST(req());
    const body = await res.json();
    expect(invites.adoptGuestWhoJoined).toHaveBeenCalledWith("sutton", "sidney", expect.any(Date));
    expect(body.results[0]).toMatchObject({ alreadyActive: false, rejoined: false });
    expect(notice.sendAdminNotice).toHaveBeenCalledTimes(1);
  });

  it("a past guest (left) who comes back through the group is adopted too", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: new Date("2026-11-01"), role: "PLAYER", guestMatchId: "old", guestFromOrgId: null, guestVia: "pool" });
    await POST(req());
    expect(invites.adoptGuestWhoJoined).toHaveBeenCalledWith("sutton", "sidney", expect.any(Date));
  });

  it("an ordinary member's join adopts nothing, but closes any invitation still waiting", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null });
    await POST(req());
    expect(invites.adoptGuestWhoJoined).not.toHaveBeenCalled();
    expect(invites.closeInvitationsOnJoin).toHaveBeenCalledWith("sutton", "sidney", expect.any(Date));
    // Already active, no state change: the admins are not told again.
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("an adoption that changes nothing (returns false) for an active row: no notice, still already active", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: "tonight", guestFromOrgId: "mnv", guestVia: "partner" });
    invites.adoptGuestWhoJoined.mockResolvedValue(false);
    const body = await (await POST(req())).json();
    expect(invites.adoptGuestWhoJoined).toHaveBeenCalledTimes(1);
    expect(body.results[0]).toMatchObject({ alreadyActive: true, rejoined: false });
    expect(notice.sendAdminNotice).not.toHaveBeenCalled();
  });

  it("an adoption that throws is logged; the join itself still answers ok", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: "tonight", guestFromOrgId: "mnv", guestVia: "partner" });
    invites.adoptGuestWhoJoined.mockRejectedValue(new Error("db down"));
    const res = await POST(req());
    expect(res.status).toBe(200);
  });
});
