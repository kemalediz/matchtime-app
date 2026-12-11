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
  membership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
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
  // The never-seen claim: by default the row's sighting was already set.
  db.membership.updateMany.mockResolvedValue({ count: 0 });
});

/** An active, non-guest member; `neverSeen` makes the sighting claim succeed. */
function activeMember(neverSeen: boolean) {
  db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null });
  db.membership.updateMany.mockResolvedValue({ count: neverSeen ? 1 : 0 });
}

function joinOf(phones: string[]): Request {
  return new Request("http://x/api/whatsapp/group-join", {
    method: "POST",
    headers: { "x-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ groupId: "players@g.us", phones }),
  });
}

describe("group-join: the welcome DM", () => {
  // T589 (Kemal, 11 Dec 2026): the organisers' "set their name now" link
  // opens the Players page filtered to the joiner, by user id, no phone.
  it("a number MatchTime has never seen: the organiser notice links to the Players page filtered to him", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: "u-new", name: null, email: "wa@x" });
    db.membership.findUnique.mockResolvedValue(null);
    await POST(req());
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
    const notice = admin.sendAdminNotice.mock.calls[0][0] as { nextPath: string | null; text: (url: string) => string };
    expect(notice.nextPath).toBe("/admin/players?player=u-new");
    expect(notice.nextPath).not.toContain("447700900123");
    expect(notice.text("https://matchtime.ai/r/abc")).toContain("you can set it now:\nhttps://matchtime.ai/r/abc");
  });

  it("a known user's first membership here: no link in the organiser notice", async () => {
    db.membership.findUnique.mockResolvedValue(null);
    await POST(req());
    const notice = admin.sendAdminNotice.mock.calls[0][0] as { nextPath: string | null };
    expect(notice.nextPath).toBeNull();
  });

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
    activeMember(false);
    const res = await (await POST(req())).json();
    expect(res.results[0].alreadyActive).toBe(true);
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
    expect(admin.sendAdminNotice).not.toHaveBeenCalled();
    // The sighting is still refreshed.
    expect(db.membership.update).toHaveBeenCalledWith({ where: { id: "m1" }, data: { lastSeenInGroupAt: expect.any(Date) } });
  });

  // Liam, Sutton FC (11 Dec 2026): a pool club invitation he said yes to,
  // accepted by the organiser, made him a full PLAYER member before he was
  // ever in the group. His join is his FIRST join of the group.
  it("an active member never seen in the group (Liam: invitation accepted, link sent): 'first', and the organisers hear he joined", async () => {
    activeMember(true);
    const res = await (await POST(req())).json();
    expect(res.results[0]).toMatchObject({ created: false, rejoined: false, alreadyActive: false });
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith({ orgId: "sutton", userId: "liam", join: "first", now: expect.any(Date) });
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
    const notice = admin.sendAdminNotice.mock.calls[0][0] as { excludeUserId: string; text: (url: string) => string };
    expect(notice.excludeUserId).toBe("liam");
    expect(notice.text("https://x")).toContain("joined *Sutton FC*'s WhatsApp group");
    // The sighting is claimed only while it is still NULL, in one write.
    expect(db.membership.updateMany).toHaveBeenCalledWith({ where: { id: "m1", lastSeenInGroupAt: null }, data: { lastSeenInGroupAt: expect.any(Date) } });
  });

  it("two concurrent join events for a never-seen member: only the first claims the sighting; the second is already-active", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: null, guestFromOrgId: null, guestVia: null });
    // Both read the row before either wrote; the conditional write lets one through.
    db.membership.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const [a, b] = await Promise.all([POST(req()), POST(req())]);
    const results = [(await a.json()).results[0], (await b.json()).results[0]];
    expect(results.map((r: { alreadyActive: boolean }) => r.alreadyActive).sort()).toEqual([false, true]);
    expect(welcome.queueWelcomeDm).toHaveBeenCalledTimes(1);
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
  });

  it("a guest who joins keeps the guest path (no never-seen claim)", async () => {
    db.membership.findUnique.mockResolvedValue({ id: "m1", leftAt: null, role: "PLAYER", guestMatchId: "tue", guestFromOrgId: null, guestVia: "pool" });
    await POST(req());
    expect(db.membership.updateMany).not.toHaveBeenCalled();
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
  });

  it("1 never-seen member in one event: one organiser notice", async () => {
    activeMember(true);
    await POST(joinOf(["+447700900201"]));
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
  });

  it("4 never-seen members in one event (a bulk add): no organiser notice and nobody welcomed", async () => {
    activeMember(true);
    db.user.findUnique.mockImplementation(async ({ where }: { where: { phoneNumber: string } }) => ({ id: `u-${where.phoneNumber.slice(-3)}`, name: "X", email: "x@x" }));
    const res = await POST(joinOf(["+447700900201", "+447700900202", "+447700900203", "+447700900204"]));
    expect(res.status).toBe(200);
    expect(admin.sendAdminNotice).not.toHaveBeenCalled();
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("4 brand-new numbers in one event: each organiser notice still goes (unchanged)", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockImplementation(async ({ data }: { data: { phoneNumber: string } }) => ({ id: `u-${data.phoneNumber.slice(-3)}`, name: null, email: "wa@x" }));
    db.membership.findUnique.mockResolvedValue(null);
    await POST(joinOf(["+447700900201", "+447700900202", "+447700900203", "+447700900204"]));
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(4);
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
