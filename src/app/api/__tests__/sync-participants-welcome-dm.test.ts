/**
 * The participant sweep welcomes a first-time joiner whose join event was
 * missed (10 Dec 2026), but never turns a roster read into a blast:
 *   - a club never swept before (its first read imports everybody who was
 *     already in the group) welcomes nobody;
 *   - a read that finds more first joins than a handful at once looks like
 *     a backfill, not joins, and welcomes nobody.
 * The welcome itself is once ever (welcome-dm.ts), so a sighting after the
 * join event, or a second sweep, never repeats it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ organisation: { findFirst: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
const sync = vi.hoisted(() => ({ importParticipants: vi.fn() }));
vi.mock("@/lib/participant-sync", () => sync);
const welcome = vi.hoisted(() => ({ queueWelcomeDm: vi.fn(async () => "queued") }));
vi.mock("@/lib/welcome-dm", () => welcome);

import { POST } from "@/app/api/whatsapp/sync-participants/route";
import { WELCOME_BATCH_MAX } from "@/lib/welcome-dm-rules";

const KEY = "test-key";
const req = () =>
  new Request("http://x/api/whatsapp/sync-participants", {
    method: "POST",
    headers: { "x-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ groupId: "players@g.us", participants: [{ phone: "447700900123" }] }),
  });
const imported = (ids: string[], created: string[] = []) => ({
  added: created.length,
  alreadyKnown: 0,
  skippedNoPhone: 0,
  restoredMembership: 0,
  linkedPlaceholders: 0,
  adopted: 0,
  adoptedUserIds: [],
  total: 1,
  firstJoinUserIds: ids,
  createdUserIds: created,
});
const DAY = 24 * 3600 * 1000;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_API_KEY = KEY;
  db.organisation.findFirst.mockResolvedValue({ id: "sutton", name: "Sutton FC", lastParticipantSweepAt: new Date(Date.now() - DAY) });
});

describe("sync-participants: the welcome DM", () => {
  it("a club swept before: each first join is welcomed", async () => {
    sync.importParticipants.mockResolvedValue(imported(["liam", "sam"]));
    await POST(req());
    expect(welcome.queueWelcomeDm).toHaveBeenCalledTimes(2);
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith({ orgId: "sutton", userId: "liam", join: "first", now: expect.any(Date) });
  });

  it("a club's first read ever: nobody is welcomed", async () => {
    db.organisation.findFirst.mockResolvedValue({ id: "sutton", name: "Sutton FC", lastParticipantSweepAt: null });
    sync.importParticipants.mockResolvedValue(imported(["liam"]));
    await POST(req());
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("more first joins in one read than the limit: nobody is welcomed", async () => {
    sync.importParticipants.mockResolvedValue(imported(Array.from({ length: WELCOME_BATCH_MAX + 1 }, (_, i) => `u${i}`)));
    await POST(req());
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("the club's previous read was more than 7 days ago: nobody is welcomed", async () => {
    db.organisation.findFirst.mockResolvedValue({ id: "sutton", name: "Sutton FC", lastParticipantSweepAt: new Date(Date.now() - 8 * DAY) });
    sync.importParticipants.mockResolvedValue(imported(["liam"]));
    await POST(req());
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("a number the sweep has just created (never seen, maybe a phoneless placeholder's owner): not welcomed; a known user's first join is", async () => {
    sync.importParticipants.mockResolvedValue(imported(["new-num", "liam"], ["new-num"]));
    await POST(req());
    expect(welcome.queueWelcomeDm).toHaveBeenCalledTimes(1);
    expect(welcome.queueWelcomeDm).toHaveBeenCalledWith(expect.objectContaining({ userId: "liam" }));
  });

  it("no first joins: nothing", async () => {
    sync.importParticipants.mockResolvedValue(imported([]));
    await POST(req());
    expect(welcome.queueWelcomeDm).not.toHaveBeenCalled();
  });

  it("a welcome that fails never fails the sweep", async () => {
    sync.importParticipants.mockResolvedValue(imported(["liam"]));
    welcome.queueWelcomeDm.mockRejectedValueOnce(new Error("boom"));
    expect((await POST(req())).status).toBe(200);
  });
});
