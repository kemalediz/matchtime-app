/**
 * The bot's IN endpoint enrolls a number MatchTime has never seen, and
 * the organisers hear "New player ... Set or update their name here:
 * <link>". The link opens the Players page filtered to that player, by
 * user id and never by phone (T589, Kemal, 11 Dec 2026), the same page
 * the group-join notice opens. It used to open the whole phones list.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organisation: { findFirst: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  membership: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  match: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
const admin = vi.hoisted(() => ({ sendAdminNotice: vi.fn() }));
vi.mock("@/lib/admin-channel", () => admin);
vi.mock("@/lib/attendance", () => ({
  registerAttendance: vi.fn(async () => ({ status: "CONFIRMED", position: 1 })),
  cancelAttendance: vi.fn(async () => ({})),
}));

import { POST } from "@/app/api/whatsapp/attendance/route";

const KEY = "test-key";
const req = () =>
  new Request("http://x/api/whatsapp/attendance", {
    method: "POST",
    headers: { "x-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: "+447700900123", action: "IN", groupId: "players@g.us" }),
  });

type Notice = { nextPath: string | null; text: (url: string) => string };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_API_KEY = KEY;
  db.organisation.findFirst.mockResolvedValue({ id: "sutton", name: "Sutton FC" });
  db.match.findFirst.mockResolvedValue({ id: "m1", activity: {} });
  db.membership.create.mockResolvedValue({});
  db.membership.update.mockResolvedValue({});
});

describe("attendance IN: the organisers' new-player notice", () => {
  it("a number never seen: links to the Players page filtered to him, no phone in the path", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({ id: "u-new", name: null, email: "wa-447700900123@placeholder.matchtime" });
    db.membership.findUnique.mockResolvedValue(null);
    await POST(req());
    expect(admin.sendAdminNotice).toHaveBeenCalledTimes(1);
    const notice = admin.sendAdminNotice.mock.calls[0][0] as Notice;
    expect(notice.nextPath).toBe("/admin/players?player=u-new");
    expect(notice.nextPath).not.toContain("447700900123");
    expect(notice.text("https://matchtime.ai/r/abc")).toContain("Set or update their name here:\nhttps://matchtime.ai/r/abc");
  });

  it("a member who had left and says IN: re-activated, and the notice carries no link", async () => {
    db.user.findUnique.mockResolvedValue({ id: "u-back", name: "Bo", email: "b@x" });
    db.membership.findUnique.mockResolvedValue({ id: "mem", leftAt: new Date("2026-11-01") });
    await POST(req());
    const notice = admin.sendAdminNotice.mock.calls[0][0] as Notice;
    expect(notice.nextPath).toBeNull();
  });
});
