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
  match: { findUnique: vi.fn() },
  membership: { findMany: vi.fn() },
  attendance: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  organisation: { findMany: vi.fn(), findUnique: vi.fn() },
  sentNotification: { create: vi.fn(), deleteMany: vi.fn() },
  botJob: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("../db", () => ({ db: dbMock }));
const platform = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../platform-jobs", () => platform);
const pool = vi.hoisted(() => ({ poolLanguagesOf: vi.fn() }));
vi.mock("../pool/languages", () => pool);
const outRoute = vi.hoisted(() => ({ dmOutReachesGuestMatch: vi.fn() }));
vi.mock("../guest-dm-out-route", () => outRoute);

import { tellGuestsGamesMoved, tellGuestsMatchChanged } from "../guest-match-change";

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
});

const switched = (now = DAY) =>
  tellGuestsMatchChanged({
    matchId: "m1",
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
    expect(job.sendAfter).toBeUndefined();
    expect(job.text).toContain("*Sutton Football Club* ile oynayacağın maçta değişiklik");
    expect(job.text).toContain("Hâlâ kadrodasın ✅");
  });

  it("a pool guest still on the bench: the platform channel, the bench words, his key as refId", async () => {
    await switched();
    expect(platform.queuePlatformDm).toHaveBeenCalledTimes(1);
    const dm = platform.queuePlatformDm.mock.calls[0][0];
    expect(dm).toMatchObject({ phone: "+447700900222", purpose: "guest-match-change", sendAfter: null });
    expect(dm.refId).toMatch(/^m1:guest-change:pat:/);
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

  it("never throws", async () => {
    dbMock.match.findUnique.mockRejectedValueOnce(new Error("db down"));
    await expect(switched()).resolves.toEqual({ told: 0 });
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
