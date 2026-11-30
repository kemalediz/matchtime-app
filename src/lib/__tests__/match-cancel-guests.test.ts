/**
 * A CANCELLED MATCH TELLS ITS GUESTS (incident of 30 Nov 2026, Monday night
 * vets): the only notice of a cancel is the players' group post, and a
 * guest holding a place (a partner club's player, a pool player, a
 * member's friend, an organiser's guest) is not in that group. Each one
 * gets ONE short DM by the route that told him he was in: a partner guest
 * from his home club's number (a BotJob dm, his club's language), a pool,
 * friend or organiser's guest on the platform channel (his pool language,
 * else the club's). Ordinary members hear the group post, as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  guestPlace: { findMany: vi.fn() },
  match: { findUnique: vi.fn() },
  attendance: { findMany: vi.fn() },
  membership: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  organisation: { findMany: vi.fn() },
  poolProfile: { findMany: vi.fn() },
  sentNotification: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  botJob: { create: vi.fn() },
  partnerAsk: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
// Writes made inside a transaction are recorded here (finding 3: claim and
// home-club DM commit together, or not at all).
const inTx = vi.hoisted(() => ({ depth: 0, writes: [] as string[] }));
vi.mock("../db", () => ({ db: dbMock }));
const platform = vi.hoisted(() => ({ queuePlatformDm: vi.fn() }));
vi.mock("../platform-jobs", () => platform);

import { gameOffRecipients } from "../match-cancel-guests-rules";
import { tellGuestsGameBackOn, tellGuestsGameOff } from "../match-cancel-guests";
import { gameOffKey, GAME_OFF_KIND } from "../match-cancel-keys";
import { dayCommaTimeLabel } from "../i18n/dates";
import { t } from "../i18n/t";

const KICKOFF = new Date("2026-11-30T20:15:00Z");
const NOW = new Date("2026-11-30T14:41:07Z");

describe("gameOffRecipients (pure)", () => {
  const base = { attendanceStatus: "CONFIRMED", ordinaryMember: false, hasPhone: true };
  it("a partner guest goes by his home club; pool, friend and organiser's guests by the platform", () => {
    expect(
      gameOffRecipients([
        { ...base, userId: "selim", source: "partner", fromOrgId: "sutton" },
        { ...base, userId: "pat", source: "pool", fromOrgId: null },
      ]),
    ).toEqual([
      { userId: "selim", route: { kind: "home-club", homeOrgId: "sutton" } },
      { userId: "pat", route: { kind: "platform" } },
    ]);
  });

  it("a bench place is a place; a dropped row, no row, an ordinary member or no phone is not told", () => {
    expect(
      gameOffRecipients([
        { ...base, userId: "bench", source: "pool", fromOrgId: null, attendanceStatus: "BENCH" },
        { ...base, userId: "dropped", source: "pool", fromOrgId: null, attendanceStatus: "DROPPED" },
        { ...base, userId: "norow", source: "pool", fromOrgId: null, attendanceStatus: null },
        { ...base, userId: "member", source: "pool", fromOrgId: null, ordinaryMember: true },
        { ...base, userId: "nophone", source: "partner", fromOrgId: "sutton", hasPhone: false },
      ]).map((r) => r.userId),
    ).toEqual(["bench"]);
  });

  it("one person is told once, however many rows name him", () => {
    expect(
      gameOffRecipients([
        { ...base, userId: "selim", source: "partner", fromOrgId: "sutton" },
        { ...base, userId: "selim", source: "partner", fromOrgId: "sutton" },
      ]),
    ).toHaveLength(1);
  });
});

describe("tellGuestsGameOff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMock.match.findUnique.mockResolvedValue({
      id: "m1",
      date: KICKOFF,
      activity: { orgId: "vets", org: { name: "Monday night vets", language: "en" } },
    });
    dbMock.guestPlace.findMany.mockResolvedValue([
      { userId: "selim", source: "partner", fromOrgId: "sutton" },
      { userId: "pat", source: "pool", fromOrgId: null },
      { userId: "fred", source: "pool", fromOrgId: null },
    ]);
    dbMock.attendance.findMany.mockResolvedValue([
      { userId: "selim", status: "CONFIRMED" },
      { userId: "pat", status: "BENCH" },
      { userId: "fred", status: "CONFIRMED" },
    ]);
    // Selim is the vets' guest for this game; Fred is (also) an ordinary
    // member of the club, so the group post is his notice.
    dbMock.membership.findMany.mockResolvedValue([
      { userId: "selim", leftAt: null, guestFromOrgId: "sutton", guestMatchId: "m1", guestVia: "partner" },
      { userId: "pat", leftAt: null, guestFromOrgId: null, guestMatchId: "m1", guestVia: "pool" },
      { userId: "fred", leftAt: null, guestFromOrgId: null, guestMatchId: null, guestVia: null },
    ]);
    dbMock.user.findMany.mockResolvedValue([
      { id: "selim", phoneNumber: "+447700900111" },
      { id: "pat", phoneNumber: "+447700900222" },
      { id: "fred", phoneNumber: "+447700900333" },
    ]);
    dbMock.organisation.findMany.mockResolvedValue([{ id: "sutton", language: "tr" }]);
    dbMock.poolProfile.findMany.mockResolvedValue([]);
    dbMock.sentNotification.create.mockImplementation(async () => {
      if (inTx.depth > 0) inTx.writes.push("claim");
      return { id: "sn" };
    });
    dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 1 });
    dbMock.botJob.create.mockImplementation(async () => {
      if (inTx.depth > 0) inTx.writes.push("dm");
      return { id: "job" };
    });
    inTx.depth = 0;
    inTx.writes = [];
    dbMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => {
      inTx.depth++;
      try {
        return await fn(dbMock);
      } finally {
        inTx.depth--;
      }
    });
    platform.queuePlatformDm.mockResolvedValue({ id: "pj", channel: "baileys" });
  });

  it("finding 3: the home-club claim and its DM are written in ONE transaction", async () => {
    await tellGuestsGameOff("m1", NOW);
    expect(inTx.writes).toEqual(["claim", "dm"]);
  });

  it("finding 3: the home-club DM fails: the transaction throws, he is not counted as told, and the next guest is still told", async () => {
    dbMock.botJob.create.mockRejectedValueOnce(new Error("insert failed"));
    expect(await tellGuestsGameOff("m1", NOW)).toEqual({ told: 1 });
    expect(platform.queuePlatformDm).toHaveBeenCalledTimes(1);
  });

  it("finding 3: the platform DM is refused: its claim is taken back so a retry can tell him", async () => {
    platform.queuePlatformDm.mockRejectedValue(new Error("refused"));
    expect(await tellGuestsGameOff("m1", NOW)).toEqual({ told: 1 });
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { key: gameOffKey("m1", "pat") } });
  });

  it("finding 4: a member's friend (friend link) is told with the friend purpose", async () => {
    dbMock.guestPlace.findMany.mockResolvedValue([{ userId: "pat", source: "pool", fromOrgId: null, friendLinkId: "fl1" }]);
    await tellGuestsGameOff("m1", NOW);
    expect(platform.queuePlatformDm.mock.calls[0][0].purpose).toBe("friend-removed");
  });

  it("the incident: Selim (a Sutton guest) is DMed from Sutton in Sutton's language; the pool guest on the platform; the member is not DMed", async () => {
    expect(await tellGuestsGameOff("m1", NOW)).toEqual({ told: 2 });
    expect(dbMock.guestPlace.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { matchId: "m1", result: "booked" } }));
    expect(dbMock.botJob.create).toHaveBeenCalledTimes(1);
    expect(dbMock.botJob.create).toHaveBeenCalledWith({
      data: {
        orgId: "sutton",
        kind: "dm",
        phone: "447700900111",
        text: t("tr").match_cancelled_guest_dm({ club: "Monday night vets", day: dayCommaTimeLabel("tr", KICKOFF) }),
      },
    });
    expect(platform.queuePlatformDm).toHaveBeenCalledTimes(1);
    expect(platform.queuePlatformDm).toHaveBeenCalledWith({
      phone: "+447700900222",
      purpose: "pool-removed",
      refId: "game-off:m1:pat",
      text: t("en").match_cancelled_guest_dm({ club: "Monday night vets", day: dayCommaTimeLabel("en", KICKOFF) }),
      sendAfter: null,
    });
    // Each is claimed once, before the send.
    expect(dbMock.sentNotification.create).toHaveBeenCalledWith({
      data: { key: gameOffKey("m1", "selim"), kind: GAME_OFF_KIND, matchId: "m1", targetUser: "selim" },
    });
    expect(dbMock.sentNotification.create).toHaveBeenCalledTimes(2);
  });

  it("a pool player's own language wins over the club's", async () => {
    dbMock.poolProfile.findMany.mockResolvedValue([{ userId: "pat", language: "tr" }]);
    await tellGuestsGameOff("m1", NOW);
    expect(platform.queuePlatformDm.mock.calls[0][0].text).toBe(
      t("tr").match_cancelled_guest_dm({ club: "Monday night vets", day: dayCommaTimeLabel("tr", KICKOFF) }),
    );
  });

  it("already told (the claim exists, e.g. the partner sweep got there first): no second message", async () => {
    dbMock.sentNotification.create.mockRejectedValue(Object.assign(new Error("Unique constraint"), { code: "P2002" }));
    expect(await tellGuestsGameOff("m1", NOW)).toEqual({ told: 0 });
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
    expect(platform.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("no guests: one query and nothing else", async () => {
    dbMock.guestPlace.findMany.mockResolvedValue([]);
    expect(await tellGuestsGameOff("m1", NOW)).toEqual({ told: 0 });
    expect(dbMock.match.findUnique).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    dbMock.guestPlace.findMany.mockRejectedValue(new Error("db down"));
    await expect(tellGuestsGameOff("m1", NOW)).resolves.toEqual({ told: 0 });
  });
});

describe("tellGuestsGameBackOn (finding 2: a cancelled game put back on)", () => {
  const club = "Monday night vets";
  beforeEach(() => {
    vi.clearAllMocks();
    dbMock.match.findUnique.mockResolvedValue({ id: "m1", date: KICKOFF, activity: { orgId: "vets", org: { name: club, language: "en" } } });
    // Told "cancelled": Selim (partner guest, place kept), Pat (pool guest
    // whose row was dropped), Cem (a partner volunteer with no place, told
    // by the stand-down; no GuestPlace).
    dbMock.sentNotification.findMany.mockResolvedValue([
      { id: "c1", targetUser: "selim" },
      { id: "c2", targetUser: "pat" },
      { id: "c3", targetUser: "cem" },
    ]);
    dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 3 });
    dbMock.guestPlace.findMany.mockResolvedValue([
      { userId: "selim", source: "partner", fromOrgId: "sutton", friendLinkId: null },
      { userId: "pat", source: "pool", fromOrgId: null, friendLinkId: null },
    ]);
    dbMock.partnerAsk.findMany.mockResolvedValue([{ partnerOrgId: "sutton", volunteerUserIds: ["cem", "selim"] }]);
    dbMock.attendance.findMany.mockResolvedValue([
      { userId: "selim", status: "CONFIRMED" },
      { userId: "pat", status: "DROPPED" },
    ]);
    dbMock.user.findMany.mockResolvedValue([
      { id: "selim", phoneNumber: "+447700900111" },
      { id: "pat", phoneNumber: "+447700900222" },
      { id: "cem", phoneNumber: "+447700900333" },
    ]);
    dbMock.organisation.findMany.mockResolvedValue([{ id: "sutton", language: "tr" }]);
    dbMock.poolProfile.findMany.mockResolvedValue([]);
    dbMock.botJob.create.mockResolvedValue({ id: "job" });
    platform.queuePlatformDm.mockResolvedValue({ id: "pj", channel: "baileys" });
  });

  it("each person told it was off hears it is back on, by the same route and language; the claims are read, then cleared", async () => {
    expect(await tellGuestsGameBackOn("m1", NOW)).toEqual({ told: 3 });
    expect(dbMock.sentNotification.findMany).toHaveBeenCalledWith({ where: { matchId: "m1", kind: GAME_OFF_KIND }, select: { id: true, targetUser: true } });
    expect(dbMock.sentNotification.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["c1", "c2", "c3"] } } });
    const tr = { club, day: dayCommaTimeLabel("tr", KICKOFF) };
    const en = { club, day: dayCommaTimeLabel("en", KICKOFF) };
    const dms = Object.fromEntries(dbMock.botJob.create.mock.calls.map((c) => [c[0].data.phone, c[0].data]));
    expect(dms["447700900111"]).toEqual({ orgId: "sutton", kind: "dm", phone: "447700900111", text: t("tr").match_back_on_guest_dm_place_kept(tr) });
    expect(dms["447700900333"]).toEqual({ orgId: "sutton", kind: "dm", phone: "447700900333", text: t("tr").match_back_on_guest_dm_place_released(tr) });
    expect(platform.queuePlatformDm).toHaveBeenCalledWith({
      phone: "+447700900222",
      purpose: "pool-removed",
      refId: "game-on:m1:pat",
      text: t("en").match_back_on_guest_dm_place_released(en),
      sendAfter: null,
    });
  });

  it("the English wording", () => {
    expect(t("en").match_back_on_guest_dm_place_kept({ club: "Vets", day: "Mon 30 Nov, 20:15" })).toBe(
      "✅ Good news, *Vets*'s game on Mon 30 Nov, 20:15 is back on, and you still have your place.",
    );
    expect(t("en").match_back_on_guest_dm_place_released({ club: "Vets", day: "Mon 30 Nov, 20:15" })).toBe(
      "✅ Good news, *Vets*'s game on Mon 30 Nov, 20:15 is back on. Your place was released when it was cancelled, so ask the organiser if you'd still like to play.",
    );
  });

  it("nobody was told it was off: one query, nothing sent", async () => {
    dbMock.sentNotification.findMany.mockResolvedValue([]);
    expect(await tellGuestsGameBackOn("m1", NOW)).toEqual({ told: 0 });
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
    expect(platform.queuePlatformDm).not.toHaveBeenCalled();
  });

  it("another restore cleared the claims first: nothing sent (one DM per person per restore)", async () => {
    dbMock.sentNotification.deleteMany.mockResolvedValue({ count: 0 });
    expect(await tellGuestsGameBackOn("m1", NOW)).toEqual({ told: 0 });
    expect(dbMock.botJob.create).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    dbMock.sentNotification.findMany.mockRejectedValue(new Error("db down"));
    await expect(tellGuestsGameBackOn("m1", NOW)).resolves.toEqual({ told: 0 });
  });
});
