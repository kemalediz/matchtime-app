/**
 * A GUEST'S GAME CHANGED: THE HOOK (T620). Members get nothing new (the
 * group post is theirs); each guest still in, or still on the bench, gets
 * one DM by the route that told him he was in: a partner guest from his
 * home club's number (claim and BotJob in one transaction), anyone else on
 * the platform channel. Deduped per change, held through quiet hours,
 * skipped after kickoff.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  match: { findUnique: vi.fn(), findMany: vi.fn() },
  membership: { findMany: vi.fn() },
  attendance: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  organisation: { findMany: vi.fn(), findUnique: vi.fn() },
  sentNotification: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
  botJob: { create: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../db", () => ({ db: dbMock }));
const platform = vi.hoisted(() => ({ queuePlatformDm: vi.fn(), cancelQueuedPlatformDms: vi.fn() }));
vi.mock("../platform-jobs", () => platform);
const pool = vi.hoisted(() => ({ poolLanguagesOf: vi.fn() }));
vi.mock("../pool/languages", () => pool);
const outRoute = vi.hoisted(() => ({ dmOutReachesGuestMatch: vi.fn() }));
vi.mock("../guest-dm-out-route", () => outRoute);

import { guestChangeBotJobVerdicts, guestChangePlatformJobVerdicts, tellGuestsGamesMoved, tellGuestsMatchChanged } from "../guest-match-change";
import { guestChangeKey } from "../guest-match-change-rules";

const K_2130 = new Date("2026-12-15T21:30:00Z");
const K_2115 = new Date("2026-12-15T21:15:00Z");
const DAY = new Date("2026-12-15T12:00:00Z");
const NIGHT = new Date("2026-12-14T23:30:00Z");

let claimed: Set<string>;

beforeEach(() => {
  vi.clearAllMocks();
  claimed = new Set();
  dbMock.match.findUnique.mockResolvedValue({
    id: "m1",
    date: K_2115,
    status: "UPCOMING",
    isHistorical: false,
    maxPlayers: 10,
    activity: { orgId: "sutton", venue: "Goals North Cheam", org: { name: "Sutton Football Club", language: "en" } },
  });
  // The guest rows of this match: a partner guest, a pool guest on the
  // bench, a pool guest the switch benched, one who opted out. Members are
  // never in this list (the query reads guestMatchId = the match).
  dbMock.membership.findMany.mockImplementation(async (a: { where: { orgId?: unknown; guestMatchId?: unknown } }) => {
    if (a.where.guestMatchId === "m1")
      return [
        { userId: "selim", guestFromOrgId: "vets", subMatchInviteDm: true },
        { userId: "pat", guestFromOrgId: null, subMatchInviteDm: true },
        { userId: "ben", guestFromOrgId: null, subMatchInviteDm: true },
        { userId: "quiet", guestFromOrgId: null, subMatchInviteDm: false },
      ];
    return []; // home club rows: no opt-out
  });
  dbMock.attendance.findMany.mockResolvedValue([
    { userId: "selim", status: "CONFIRMED" },
    { userId: "pat", status: "BENCH" },
    { userId: "ben", status: "BENCH" },
    { userId: "quiet", status: "CONFIRMED" },
  ]);
  dbMock.user.findMany.mockResolvedValue([
    { id: "selim", phoneNumber: "+447700900111" },
    { id: "pat", phoneNumber: "+447700900222" },
    { id: "ben", phoneNumber: "+447700900333" },
    { id: "quiet", phoneNumber: "+447700900444" },
  ]);
  dbMock.organisation.findMany.mockResolvedValue([{ id: "vets", language: "tr" }]);
  // Quiet hours: the default (on, 23:00 to 09:00).
  dbMock.organisation.findUnique.mockResolvedValue({ quietHoursEnabled: true, quietHoursFrom: "23:00", quietHoursTo: "09:00" });
  pool.poolLanguagesOf.mockResolvedValue(new Map());
  outRoute.dmOutReachesGuestMatch.mockResolvedValue(true);
  dbMock.sentNotification.create.mockImplementation(async ({ data }: { data: { key: string } }) => {
    if (claimed.has(data.key)) throw Object.assign(new Error("unique"), { code: "P2002" });
    claimed.add(data.key);
    return { id: "sn" };
  });
  dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 1 });
  dbMock.botJob.create.mockResolvedValue({ id: "job" });
  dbMock.$transaction.mockImplementation(async (fn: (tx: typeof dbMock) => Promise<unknown>) => fn(dbMock));
  platform.queuePlatformDm.mockResolvedValue({ id: "pj", channel: "baileys" });
  platform.cancelQueuedPlatformDms.mockResolvedValue({ cancelled: 0, alreadyClaimed: 0, byPurpose: {} });
  // No earlier change DM for anyone, unless a test says so.
  dbMock.sentNotification.findMany.mockResolvedValue([]);
  dbMock.sentNotification.findUnique.mockResolvedValue(null);
  dbMock.botJob.findFirst.mockResolvedValue(null);
  dbMock.botJob.deleteMany.mockResolvedValue({ count: 0 });
});

const switched = (now = DAY, changedAt = now) =>
  tellGuestsMatchChanged({
    matchId: "m1",
    changedAt,
    before: {
      kickoff: K_2130,
      maxPlayers: 14,
      statuses: new Map([
        ["selim", "CONFIRMED"],
        ["pat", "BENCH"],
        ["ben", "CONFIRMED"], // benched by the switch
        ["quiet", "CONFIRMED"],
      ]),
    },
    now,
  });

describe("tellGuestsMatchChanged", () => {
  it("a partner guest still in: his home club's number, its language, claim and DM together", async () => {
    await switched();
    expect(dbMock.$transaction).toHaveBeenCalledTimes(1);
    const job = dbMock.botJob.create.mock.calls[0][0].data;
    expect(job).toMatchObject({ orgId: "vets", kind: "dm", phone: "447700900111", matchId: "m1" });
    // The send-time check finds it by its key.
    expect(job.aboutKey).toMatch(/^m1:guest-change:selim:\d+:in:/);
    expect(job.sendAfter).toBeUndefined();
    expect(job.text).toContain("*Sutton Football Club* ile oynayacağın maçta değişiklik");
    expect(job.text).toContain("Hâlâ kadrodasın ✅");
  });

  it("a pool guest still on the bench: the platform channel, the bench words, his key as refId", async () => {
    await switched();
    expect(platform.queuePlatformDm).toHaveBeenCalledTimes(1);
    const dm = platform.queuePlatformDm.mock.calls[0][0];
    expect(dm).toMatchObject({ phone: "+447700900222", purpose: "guest-match-change", sendAfter: null });
    expect(dm.refId).toBe(guestChangeKey("m1", "pat", DAY.getTime(), "bench", { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2115, maxPlayers: 10 }));
    expect(dm.text).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side*, kickoff *21:15* (was 7-a-side at 21:30), at Goals North Cheam.\n" +
        "You're still on the bench. If a place opens up I'll message you, so please be ready to arrive 10 minutes early.\n" +
        "Can't make the new time? Please reply *OUT* here so someone else can play.",
    );
  });

  it("a guest the switch benched, and one who opted out: nothing from here", async () => {
    const r = await switched();
    expect(r.told).toBe(2);
    const phones = [...platform.queuePlatformDm.mock.calls.map((c) => c[0].phone), ...dbMock.botJob.create.mock.calls.map((c) => c[0].data.phone)];
    expect(phones).not.toContain("+447700900333");
    expect(phones).not.toContain("447700900333");
    expect(phones.join()).not.toContain("447700900444");
  });

  it("members are never read as recipients: only the match's guest rows", async () => {
    await switched();
    const guestQuery = dbMock.membership.findMany.mock.calls[0][0];
    expect(guestQuery.where).toEqual({ orgId: "sutton", leftAt: null, guestMatchId: "m1" });
  });

  it("a pool guest reads his pool language", async () => {
    pool.poolLanguagesOf.mockResolvedValue(new Map([["pat", "tr"]]));
    await switched();
    expect(platform.queuePlatformDm.mock.calls[0][0].text).toContain("Hâlâ yedektesin.");
  });

  it("the same change again (a retried request): nobody told twice", async () => {
    await switched();
    platform.queuePlatformDm.mockClear();
    dbMock.botJob.create.mockClear();
    const again = await switched();
    expect(again.told).toBe(0);
    expect(platform.queuePlatformDm).not.toHaveBeenCalled();
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
  });

  it("a queue that throws takes the claim back", async () => {
    platform.queuePlatformDm.mockRejectedValueOnce(new Error("down"));
    await switched();
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: expect.stringMatching(/^m1:guest-change:pat:/) } });
  });

  it("quiet hours: held until they end", async () => {
    await switched(NIGHT);
    expect(platform.queuePlatformDm.mock.calls[0][0].sendAfter).toEqual(new Date("2026-12-15T09:00:00Z"));
    expect(dbMock.botJob.create.mock.calls[0][0].data.sendAfter).toEqual(new Date("2026-12-15T09:00:00Z"));
  });

  it("after kickoff, cancelled, or historical: nothing is read or sent", async () => {
    await switched(new Date("2026-12-15T21:20:00Z"));
    dbMock.match.findUnique.mockResolvedValueOnce({ ...(await dbMock.match.findUnique()), status: "CANCELLED" });
    await switched();
    expect(dbMock.membership.findMany).not.toHaveBeenCalled();
    expect(platform.queuePlatformDm).not.toHaveBeenCalled();
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
  });

  it("nothing a guest sees changed: nothing sent", async () => {
    const r = await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2115, maxPlayers: 10 }, now: DAY });
    expect(r.told).toBe(0);
    expect(dbMock.membership.findMany).not.toHaveBeenCalled();
  });

  it("OUT does not reach this match from his DM: no OUT line", async () => {
    outRoute.dmOutReachesGuestMatch.mockResolvedValue(false);
    await switched();
    expect(platform.queuePlatformDm.mock.calls[0][0].text).not.toContain("OUT");
  });

  it("returns who the change DM covered: told now, or told already by this change", async () => {
    const r = await switched();
    expect([...r.covered].sort()).toEqual(["pat", "selim"]);
    const again = await switched();
    expect([...again.covered].sort()).toEqual(["pat", "selim"]);
  });

  it("7 to 6, 6 to 7, 7 to 6 (three changes, each its own moment): each is told, the third too", async () => {
    const shapes = [14, 12, 14, 12];
    let told = 0;
    for (let i = 1; i < shapes.length; i++) {
      dbMock.match.findUnique.mockResolvedValue({ ...(await dbMock.match.findUnique()), date: K_2130, maxPlayers: shapes[i] });
      told += (await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2130, maxPlayers: shapes[i - 1] }, changedAt: new Date(DAY.getTime() + i * 60_000), now: DAY })).told;
    }
    // Selim (in) and Pat and Ben (bench, unmoved): three each time.
    expect(told).toBe(9);
  });

  it("an earlier change DM still held is withdrawn, and the new one says 'was' from what he was last told", async () => {
    // 7-a-side 21:30 to 6-a-side 21:30 was queued for Pat at night and not sent yet;
    // now 6 to 5 and 21:15: he hears 5-a-side 21:15, was 7-a-side at 21:30.
    const held = guestChangeKey("m1", "pat", DAY.getTime() - 60_000, "bench", { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2130, maxPlayers: 12 });
    dbMock.sentNotification.findMany.mockResolvedValue([{ key: held, targetUser: "pat" }]);
    platform.cancelQueuedPlatformDms.mockResolvedValue({ cancelled: 1, alreadyClaimed: 0, byPurpose: {} });
    await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2130, maxPlayers: 12 }, now: DAY });
    expect(platform.cancelQueuedPlatformDms).toHaveBeenCalledWith(expect.objectContaining({ purposes: ["guest-match-change"], refIds: [held] }));
    const pat = platform.queuePlatformDm.mock.calls.find((c) => c[0].phone === "+447700900222")![0];
    expect(pat.text.split("\n")[0]).toContain("is now *5-a-side*, kickoff *21:15* (was 7-a-side at 21:30)");
  });

  it("an earlier change DM already sent stays the baseline: 'was' is the game he was told", async () => {
    const sent = guestChangeKey("m1", "pat", DAY.getTime() - 60_000, "bench", { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2130, maxPlayers: 12 });
    dbMock.sentNotification.findMany.mockResolvedValue([{ key: sent, targetUser: "pat" }]);
    platform.cancelQueuedPlatformDms.mockResolvedValue({ cancelled: 0, alreadyClaimed: 0, byPurpose: {} });
    await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2130, maxPlayers: 12 }, now: DAY });
    const pat = platform.queuePlatformDm.mock.calls.find((c) => c[0].phone === "+447700900222")![0];
    expect(pat.text.split("\n")[0]).toContain("(was 6-a-side at 21:30)");
  });

  it("back to what he was last told before the held DM: the held one is withdrawn and nothing new goes", async () => {
    dbMock.match.findUnique.mockResolvedValue({ ...(await dbMock.match.findUnique()), date: K_2130, maxPlayers: 14 });
    const held = guestChangeKey("m1", "pat", DAY.getTime() - 60_000, "bench", { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2130, maxPlayers: 12 });
    dbMock.sentNotification.findMany.mockResolvedValue([{ key: held, targetUser: "pat" }]);
    platform.cancelQueuedPlatformDms.mockResolvedValue({ cancelled: 1, alreadyClaimed: 0, byPurpose: {} });
    await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2130, maxPlayers: 12 }, now: DAY });
    expect(platform.queuePlatformDm.mock.calls.map((c) => c[0].phone)).not.toContain("+447700900222");
  });

  it("a partner guest's held DM is withdrawn by deleting its unclaimed BotJob", async () => {
    const held = guestChangeKey("m1", "selim", DAY.getTime() - 60_000, "in", { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2130, maxPlayers: 12 });
    dbMock.sentNotification.findMany.mockResolvedValue([{ key: held, targetUser: "selim" }]);
    dbMock.botJob.findFirst.mockResolvedValue({ id: "bj1" });
    dbMock.botJob.deleteMany.mockResolvedValue({ count: 1 });
    await tellGuestsMatchChanged({ matchId: "m1", before: { kickoff: K_2130, maxPlayers: 12 }, now: DAY });
    expect(dbMock.botJob.deleteMany).toHaveBeenCalledWith({ where: { id: "bj1", sentAt: null } });
    expect(dbMock.botJob.create.mock.calls[0][0].data.text).toContain("(önceden 7'ye 7, 21:30)");
  });

  it("never throws", async () => {
    dbMock.match.findUnique.mockRejectedValueOnce(new Error("db down"));
    await expect(switched()).resolves.toEqual({ told: 0, covered: new Set() });
  });
});

describe("tellGuestsGamesMoved: a kickoff move, no place moved", () => {
  it("each moved game's guests hear the time only words", async () => {
    dbMock.match.findUnique.mockResolvedValue({ ...(await dbMock.match.findUnique()), maxPlayers: 14 });
    const told = await tellGuestsGamesMoved([{ matchId: "m1", from: K_2130 }], DAY);
    // Selim (in), Pat and Ben (bench, unmoved by a time change); not Quiet.
    expect(told).toBe(3);
    const texts = platform.queuePlatformDm.mock.calls.map((c) => c[0].text as string);
    expect(texts[0].split("\n")[0]).toBe("🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec now kicks off at *21:15* (was 21:30), at Goals North Cheam.");
  });
});

describe("the send-time check (review of 2dd9f081, 3)", () => {
  const T0 = DAY.getTime();
  const k = (userId: string, changeId: number, variant: "in" | "bench" = "in") =>
    guestChangeKey("m1", userId, changeId, variant, { kickoff: K_2130, maxPlayers: 14 }, { kickoff: K_2115, maxPlayers: 10 });
  const MORNING = new Date("2026-12-15T09:00:00Z");

  beforeEach(() => {
    dbMock.match.findMany.mockResolvedValue([{ id: "m1", status: "UPCOMING", isHistorical: false, date: K_2115 }]);
    dbMock.membership.findMany.mockResolvedValue([
      { userId: "pat", guestMatchId: "m1" },
      { userId: "selim", guestMatchId: "m1" },
    ]);
    dbMock.attendance.findMany.mockResolvedValue([
      { matchId: "m1", userId: "pat", status: "CONFIRMED" },
      { matchId: "m1", userId: "selim", status: "CONFIRMED" },
    ]);
    dbMock.sentNotification.findMany.mockImplementation(async (a: { where: { key?: { in: string[] } } }) =>
      a.where.key ? [] : [{ key: k("pat", T0), targetUser: "pat" }, { key: k("selim", T0), targetUser: "selim" }],
    );
  });

  it("still true at 09:00: it goes", async () => {
    const v = await guestChangePlatformJobVerdicts([{ id: "j1", refId: k("pat", T0) }], { now: MORNING });
    expect(v.get("j1")).toBe("send");
  });

  it("cancel then deliver: the game was called off overnight, the held DM is dropped", async () => {
    dbMock.match.findMany.mockResolvedValue([{ id: "m1", status: "CANCELLED", isHistorical: false, date: K_2115 }]);
    const v = await guestChangePlatformJobVerdicts([{ id: "j1", refId: k("pat", T0) }], { now: MORNING });
    expect(v.get("j1")).toBe("drop");
  });

  it("OUT then deliver: he replied OUT before it went, the held DM is dropped", async () => {
    dbMock.attendance.findMany.mockResolvedValue([{ matchId: "m1", userId: "pat", status: "DROPPED" }]);
    const v = await guestChangePlatformJobVerdicts([{ id: "j1", refId: k("pat", T0) }], { now: MORNING });
    expect(v.get("j1")).toBe("drop");
  });

  it("no longer a live guest of the match: dropped", async () => {
    dbMock.membership.findMany.mockResolvedValue([]);
    const v = await guestChangePlatformJobVerdicts([{ id: "j1", refId: k("pat", T0) }], { now: MORNING });
    expect(v.get("j1")).toBe("drop");
  });

  it("two changes in quiet hours: only the latest goes", async () => {
    dbMock.sentNotification.findMany.mockImplementation(async (a: { where: { key?: { in: string[] } } }) =>
      a.where.key ? [] : [{ key: k("pat", T0), targetUser: "pat" }, { key: k("pat", T0 + 60_000), targetUser: "pat" }],
    );
    const v = await guestChangePlatformJobVerdicts(
      [
        { id: "old", refId: k("pat", T0) },
        { id: "new", refId: k("pat", T0 + 60_000) },
      ],
      { now: MORNING },
    );
    expect(v.get("old")).toBe("drop");
    expect(v.get("new")).toBe("send");
  });

  it("a partner guest's BotJob: dropped ones are deleted unsent; one the Pi already claimed is held; other jobs get no verdict", async () => {
    dbMock.match.findMany.mockResolvedValue([{ id: "m1", status: "CANCELLED", isHistorical: false, date: K_2115 }]);
    dbMock.sentNotification.findMany.mockImplementation(async (a: { where: { key?: { in: string[] } } }) =>
      a.where.key ? [{ key: "botjob-claimed" }] : [{ key: k("selim", T0), targetUser: "selim" }],
    );
    const v = await guestChangeBotJobVerdicts(
      [
        { id: "b1", aboutKey: k("selim", T0) },
        { id: "claimed", aboutKey: k("selim", T0) },
        { id: "other", aboutKey: "m1:format-in" },
      ],
      { now: MORNING },
    );
    expect(v.get("b1")).toBe("drop");
    expect(v.get("claimed")).toBe("hold");
    expect(v.has("other")).toBe(false);
    expect(dbMock.botJob.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["b1"] }, sentAt: null } });
  });

  it("a preview poll writes nothing; a failed read holds", async () => {
    dbMock.match.findMany.mockResolvedValue([{ id: "m1", status: "CANCELLED", isHistorical: false, date: K_2115 }]);
    const v = await guestChangeBotJobVerdicts([{ id: "b1", aboutKey: k("selim", T0) }], { now: MORNING, preview: true });
    expect(v.get("b1")).toBe("hold");
    expect(dbMock.botJob.deleteMany).not.toHaveBeenCalled();
    dbMock.match.findMany.mockRejectedValueOnce(new Error("down"));
    expect((await guestChangePlatformJobVerdicts([{ id: "j1", refId: k("pat", T0) }], { now: MORNING })).get("j1")).toBe("hold");
  });
});

describe("the scheduler's BotJob block runs the send-time check (as the welcome's)", () => {
  it("bot-scheduler.ts reads guestChangeBotJobVerdicts and emits only a 'send'", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const src = readFileSync(path.resolve(__dirname, "..", "bot-scheduler.ts"), "utf8");
    expect(src).toMatch(/guestChangeBotJobVerdicts\(\s*jobs\.filter\(\(j\) => j\.kind === "dm"\)/);
    expect(src).toMatch(/if \(\(guestChangeVerdicts\.get\(job\.id\) \?\? "send"\) !== "send"\) continue;/);
  });
});
