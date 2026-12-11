/**
 * The group-join route hands the new player welcome DM (10 Dec 2026) the
 * join it saw: a brand-new number is "new", a known user's first
 * membership (a guest made a member included) is "first", a member coming
 * back is "rejoined" and an already active member is "already-active",
 * which the rules turn away. A join in a group that is not a club's
 * players' group (the admin group, HQ) never reaches it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organisation: { findFirst: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  membership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
const admin = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));
vi.mock("@/lib/admin-channel", () => admin);
vi.mock("@/lib/placeholder-link", () => ({ linkJoinerToPlaceholder: vi.fn(async () => ({ kind: "none" })) }));
const invites = vi.hoisted(() => ({ adoptGuestWhoJoined: vi.fn(async () => true), closeInvitationsOnJoin: vi.fn(async () => 0) }));
vi.mock("@/lib/pool/club-invitation", () => invites);
const welcome = vi.hoisted(() => ({ queueWelcomeDm: vi.fn(async () => "queued") }));
vi.mock("@/lib/welcome-dm", () => welcome);

import { POST } from "@/app/api/whatsapp/group-join/route";

const KEY = "test-key";

function req(groupId = "players@g.us"): Request {
  return new Request("http://x/api/whatsapp/group-join", {
    method: "POST",
    headers: { "x-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ groupId, phones: ["+447700900123"] }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_API_KEY = KEY;
  db.organisation.findFirst.mockImplementation(async ({ where }: { where: { whatsappGroupId: string } }) =>
    where.whatsappGroupId === "players@g.us" ? { id: "sutton", name: "Sutton FC", language: "en" } : null,
  );
  db.user.findUnique.mockResolvedValue({ id: "liam", name: "Liam", email: "l@x" });
  db.membership.create.mockResolvedValue({});
  db.membership.update.mockResolvedValue({});
});

describe("group-join: the welcome DM", () => {
  it("a known user's first membership here: 'first'", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    await POST(req());
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith({ orgId: "sutton", userId: "liam", join: "first", now: expect.any(Date) });
  });

  it("a number MatchTime has never seen: 'new'", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: "u-new", name: null, email: "wa@x" });
    db.membership.findUnique.mockResolvedValue(null);
    await POST(req());
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new", join: "new" }));
  });

  it("a guest made a member by joining (Liam, Sutton FC): 'first'", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: "tue", guestFromOrgId: null, guestVia: "pool" });
    await POST(req());
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith(expect.objectContaining({ join: "first" }));
  });

  it("a member who had left and rejoins: handed over as 'rejoined' (the rules send nothing)", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: new Date("2026-11-01"), role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null });
    await POST(req());
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalledWith(expect.objectContaining({ join: "first" }));
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalledWith(expect.objectContaining({ join: "new" }));
  });

  it("an already active member MatchTime has seen in the group (a repeat event): no welcome, no organiser DM", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: new Date("2026-12-01") });
    const res = await (await POST(req())).json();
    expect(res.results[0].alreadyActive).toBe(true);
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
    expect(admin.sendAdminNotice).not.toHaveBeenCalled();
  });

  // Liam, Sutton FC (11 Dec 2026): a pool club invitation he said yes to,
  // accepted by the organiser, made him a full PLAYER member before he was
  // ever in the group. His join is his FIRST join of the group.
  it("an active member never seen in the group (Liam: invitation accepted, link sent): 'first', and the organisers hear he joined", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: null });
    const res = await (await POST(req())).json();
    expect(res.results[0]).toMatchObject({ created: false, rejoined: false, alreadyActive: false });
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith({ orgId: "sutton", userId: "liam", join: "first", now: expect.any(Date) });
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
    const notice = admin.sendAdminNotice.mock.calls[0][0] as { excludeUserId: string; text: (url: string) => string };
    expect(notice.excludeUserId).toBe("liam");
    expect(notice.text("https://x")).toContain("joined *Sutton FC*'s WhatsApp group");
    // The sighting is stamped, so a repeat event is already-active.
    expect(db.membership.update).toHaveBeenCalledWith({ where: { id: "m1" }, data: { lastSeenInGroupAt: expect.any(Date) } });
  });

  it("the never-seen check reads the sighting before the route stamps it", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: null });
    await POST(req());
    const select = db.membership.findUnique.mock.calls[0][0].select;
    expect(select.lastSeenInGroupAt).toBe(true);
  });

  it("4 never-seen active members in one event (a bulk add): nobody is welcomed", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null, lastSeenInGroupAt: null });
    const phones = ["+447700900201", "+447700900202", "+447700900203", "+447700900204"];
    db.user.findUnique.mockImplementation(async ({ where }: { where: { phoneNumber: string } }) => ({ id: `u-${where.phoneNumber.slice(-3)}`, name: "X", email: "x@x" }));
    await POST(
      new Request("http://x/api/whatsapp/group-join", {
        method: "POST",
        headers: { "x-api-key": KEY, "content-type": "application/json" },
        body: JSON.stringify({ groupId: "players@g.us", phones }),
      }),
    );
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("a join in a group that is not a club's players' group (HQ): ignored, no welcome", async () => {
    const res = await (await POST(req("hq@g.us"))).json();
    expect(res.ignored).toBe("unknown-or-disabled-group");
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("one event carrying more than 3 first-time joiners (a bulk add): nobody is welcomed", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    const phones = ["+447700900201", "+447700900202", "+447700900203", "+447700900204"];
    db.user.findUnique.mockImplementation(async ({ where }: { where: { phoneNumber: string } }) => ({ id: `u-${where.phoneNumber.slice(-3)}`, name: "X", email: "x@x" }));
    const res = await POST(
      new Request("http://x/api/whatsapp/group-join", {
        method: "POST",
        headers: { "x-api-key": KEY, "content-type": "application/json" },
        body: JSON.stringify({ groupId: "players@g.us", phones }),
      }),
    );
    expect(res.status).toBe(200);
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("one event carrying 3 first-time joiners: each is welcomed", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    const phones = ["+447700900201", "+447700900202", "+447700900203"];
    db.user.findUnique.mockImplementation(async ({ where }: { where: { phoneNumber: string } }) => ({ id: `u-${where.phoneNumber.slice(-3)}`, name: "X", email: "x@x" }));
    await POST(
      new Request("http://x/api/whatsapp/group-join", {
        method: "POST",
        headers: { "x-api-key": KEY, "content-type": "application/json" },
        body: JSON.stringify({ groupId: "players@g.us", phones }),
      }),
    );
    expect(welcome.queueWelcomeDm).toHaveBeenCalledTimes(3);
  });

  it("a welcome that fails never fails the join", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    welcome.queueWelcomeDm.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(req());
    expect(res.status).toBe(200);
  });
});
