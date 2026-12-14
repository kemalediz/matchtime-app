/**
 * Sutton FC, 14 Dec 2026: an organiser booked "Erhan Duran" by name
 * (17:36), then Erhan sent his friend link's code (19:10) and was booked a
 * SECOND time as a new player "Erhan". The confirm now gives the
 * organiser's name-only player his number (`pool/confirm.ts`); here, the
 * booking that follows: he is already on the list, so his place is
 * confirmed to him, the link is spent by him, and nothing is written twice.
 *
 * And when no claim was made (a new player was booked) while a player with
 * a name like his is on the list, the organisers are asked once; nothing
 * is merged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const MATCH = "cmtbrql0h0006009kihhtu153";
const ORG = "org-sutton";
const LINK = "cmxmdk9vf000008l5cmqrbpk9";
const RECAI = "u-recai";
const PLACEHOLDER = "u-erhan-duran";
const NEW_ERHAN = "u-erhan-new";

const state = vi.hoisted(() => ({
  attendance: new Map<string, string>(),
  users: new Map<string, { name: string | null }>(),
  memberships: new Map<string, Record<string, unknown>>(),
  booked: [] as Array<Record<string, unknown>>,
}));

const dbMock = vi.hoisted(() => {
  const db = {
    friendLink: {
      findUnique: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
    },
    attendance: {
      findUnique: vi.fn(async ({ where }: { where: { matchId_userId: { userId: string } } }) => {
        const s = state.attendance.get(where.matchId_userId.userId);
        return s ? { status: s } : null;
      }),
      findMany: vi.fn(async () => [...state.attendance.entries()].map(([userId, status]) => ({ userId, status }))),
    },
    membership: {
      findUnique: vi.fn(async ({ where }: { where: { userId_orgId: { userId: string } } }) => state.memberships.get(where.userId_orgId.userId) ?? null),
      findMany: vi.fn(async () => state.booked),
    },
    user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => state.users.get(where.id) ?? null) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ $executeRaw: vi.fn() })),
  };
  return db;
});
vi.mock("../../db", () => ({ db: dbMock }));
const facts = vi.hoisted(() => ({
  loadFriendMatchFacts: vi.fn(async () => ({
    matchId: "cmtbrql0h0006009kihhtu153",
    orgId: "org-sutton",
    club: "Sutton FC",
    language: "en",
    kickoff: new Date("2026-12-15T20:00:00Z"),
    status: "UPCOMING",
    isHistorical: false,
    venue: "Goals",
    address: null,
    mapUrl: null,
    fee: null,
    monthly: false,
    benchPickMode: null,
  })),
}));
vi.mock("../facts", () => facts);
const placing = vi.hoisted(() => ({ placeFriendGuest: vi.fn(async () => ({ kind: "in" })) }));
vi.mock("../../partner-guest", () => placing);
const notice = vi.hoisted(() => ({ tellClubAboutGuest: vi.fn(async () => true) }));
vi.mock("../../guest-notice", () => notice);
vi.mock("../../unassigned-joiner", () => ({
  guestNoticeTexts: (t: { hq: string; group: string }) => t,
  joinerVerdict: async () => ({ onNoTeam: false, organisersAnnounce: false }),
}));
vi.mock("../token", () => ({ friendLinkPath: (id: string) => `/play/f/${id}` }));
vi.mock("../../pool/links", () => ({ buildPoolManageLink: async () => "https://m/manage", buildSignedPoolLink: async () => "https://m/out" }));
const queue = vi.hoisted(() => ({ queueOnce: vi.fn(async () => true) }));
vi.mock("../../pool/queue-once", () => queue);
const profile = vi.hoisted(() => ({
  friendPoolFacts: vi.fn(async () => ({ language: "en", displayName: "Erhan", blockedByClub: false })),
  markPoolActive: vi.fn(async () => {}),
}));
vi.mock("../../pool/friend-profile", () => profile);
const copy = vi.hoisted(() => ({
  friendBookedDm: vi.fn((_l: string, p: { status: string }) => `booked:${p.status}`),
  friendNotBookedDm: vi.fn((_l: string, p: { reason: string }) => `not-booked:${p.reason}`),
  friendGroupLine: vi.fn(() => "group line"),
}));
vi.mock("../copy", () => copy);
const dup = vi.hoisted(() => ({ notifyFriendMaybeSame: vi.fn(async () => true) }));
vi.mock("../../possible-duplicate-notice", () => dup);

import { bookFriend } from "../book";

const ordinary = { leftAt: null, removedByOrganiserAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null };
const bookedRow = (userId: string, name: string, extra: Record<string, unknown> = {}) => ({
  provisionallyAddedAt: null,
  guestMatchId: null,
  guestFromOrgId: null,
  guestVia: null,
  user: { id: userId, name, phoneNumber: "+44700", email: `${userId}@x`, _count: { memberships: 1 } },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  state.attendance.clear();
  state.users.clear();
  state.memberships.clear();
  state.booked = [];
  dbMock.friendLink.findUnique.mockResolvedValue({ id: LINK, orgId: ORG, matchId: MATCH, issuedByUserId: RECAI, friendName: "Erhan Duran", usedAt: null, usedByUserId: null, outcome: null });
  state.users.set(RECAI, { name: "Recai" });
});

const now = new Date("2026-12-14T19:10:56Z");

describe("bookFriend: the code claimed the organiser's name-only player (the incident)", () => {
  beforeEach(() => {
    // After the confirm: the placeholder now holds Erhan's number and is
    // still the CONFIRMED row the organiser's IN wrote at 17:36.
    state.users.set(PLACEHOLDER, { name: "Erhan Duran" });
    state.memberships.set(PLACEHOLDER, { ...ordinary });
    state.attendance.set(PLACEHOLDER, "CONFIRMED");
    state.booked = [bookedRow(PLACEHOLDER, "Erhan Duran", { provisionallyAddedAt: new Date("2026-12-14T17:36:36Z") })];
  });

  it("confirms his place (in, not the bench), writes no second place, spends the link by him", async () => {
    const r = await bookFriend({ linkId: LINK, userId: PLACEHOLDER, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now });
    expect(r).toEqual({ booked: "in" });
    expect(placing.placeFriendGuest).not.toHaveBeenCalled();
    expect(dbMock.friendLink.updateMany).toHaveBeenCalledWith({
      where: { id: LINK, usedAt: null },
      data: { usedAt: now, usedByUserId: PLACEHOLDER, usedMessageId: "wamid.E", outcome: "in" },
    });
    expect(copy.friendBookedDm).toHaveBeenCalledWith("en", expect.objectContaining({ status: "in", member: "Recai" }));
    expect(copy.friendNotBookedDm).not.toHaveBeenCalled();
    expect(queue.queueOnce).toHaveBeenCalledWith("447745214974", "booked:in", "friend-booked", `friend-booked:${LINK}`);
    // The organiser told the group already; no second notice, no question.
    expect(notice.tellClubAboutGuest).not.toHaveBeenCalled();
    expect(dup.notifyFriendMaybeSame).not.toHaveBeenCalled();
  });

  it("on the bench already: told the bench, still no second place", async () => {
    state.attendance.set(PLACEHOLDER, "BENCH");
    const r = await bookFriend({ linkId: LINK, userId: PLACEHOLDER, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now });
    expect(r).toEqual({ booked: "bench" });
    expect(placing.placeFriendGuest).not.toHaveBeenCalled();
    expect(copy.friendBookedDm).toHaveBeenCalledWith("en", expect.objectContaining({ status: "bench" }));
  });

  it("the link's own member already on the list is still refused as before", async () => {
    state.users.set(RECAI, { name: "Erhan Duran" });
    state.memberships.set(RECAI, { ...ordinary });
    state.attendance.set(RECAI, "CONFIRMED");
    const r = await bookFriend({ linkId: LINK, userId: RECAI, phone: "44700", waMessageId: "wamid.R", newToPool: false, now });
    expect(r).toEqual({ booked: false, reason: "issuer" });
  });

  it("somebody else already on the list (another name) is refused as before", async () => {
    state.users.set("u-ali", { name: "Ali" });
    state.memberships.set("u-ali", { ...ordinary });
    state.attendance.set("u-ali", "CONFIRMED");
    const r = await bookFriend({ linkId: LINK, userId: "u-ali", phone: "44701", waMessageId: "wamid.A", newToPool: false, now });
    expect(r).toEqual({ booked: false, reason: "already-on-match" });
  });
});

describe("bookFriend: a one-off claim spent the link for him in the confirm's transaction (review of af0bd8de, 3)", () => {
  beforeEach(() => {
    state.users.set(PLACEHOLDER, { name: "Erhan Duran" });
    state.memberships.set(PLACEHOLDER, { ...ordinary, guestVia: "pool", guestMatchId: MATCH });
    state.attendance.set(PLACEHOLDER, "CONFIRMED");
    dbMock.friendLink.findUnique.mockResolvedValue({ id: LINK, orgId: ORG, matchId: MATCH, issuedByUserId: RECAI, friendName: "Erhan Duran", usedAt: now, usedByUserId: PLACEHOLDER, outcome: "in" });
  });

  it("the link spent by him for this match is his booking: told once, nothing written, no group notice", async () => {
    const r = await bookFriend({ linkId: LINK, userId: PLACEHOLDER, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now });
    expect(r).toEqual({ booked: "in" });
    expect(placing.placeFriendGuest).not.toHaveBeenCalled();
    expect(dbMock.friendLink.updateMany).not.toHaveBeenCalled();
    expect(queue.queueOnce).toHaveBeenCalledWith("447745214974", "booked:in", "friend-booked", `friend-booked:${LINK}`);
    expect(copy.friendNotBookedDm).not.toHaveBeenCalled();
    expect(notice.tellClubAboutGuest).not.toHaveBeenCalled();
  });

  it("on the bench: told the bench", async () => {
    dbMock.friendLink.findUnique.mockResolvedValue({ id: LINK, orgId: ORG, matchId: MATCH, issuedByUserId: RECAI, friendName: "Erhan Duran", usedAt: now, usedByUserId: PLACEHOLDER, outcome: "bench" });
    expect(await bookFriend({ linkId: LINK, userId: PLACEHOLDER, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now })).toEqual({ booked: "bench" });
    expect(copy.friendBookedDm).toHaveBeenCalledWith("en", expect.objectContaining({ status: "bench" }));
  });

  it("anyone else with the same link afterwards: refused as used, never placed", async () => {
    state.users.set("u-other", { name: "Someone" });
    const r = await bookFriend({ linkId: LINK, userId: "u-other", phone: "447000000009", waMessageId: "wamid.O", newToPool: true, now });
    expect(r).toEqual({ booked: false, reason: "used" });
    expect(placing.placeFriendGuest).not.toHaveBeenCalled();
  });
});

describe("bookFriend: no claim, a new player booked", () => {
  it("a player whose name is like his is on the list: the organisers are asked once, nothing merged", async () => {
    state.users.set(NEW_ERHAN, { name: "Erhan" });
    state.booked = [
      bookedRow(PLACEHOLDER, "Erhan Duran", { user: { id: PLACEHOLDER, name: "Erhan Duran", phoneNumber: null, email: "provisional+erhan@x", _count: { memberships: 1 } } }),
      bookedRow(NEW_ERHAN, "Erhan", { guestMatchId: MATCH }),
    ];
    state.attendance.set(PLACEHOLDER, "CONFIRMED");
    const r = await bookFriend({ linkId: LINK, userId: NEW_ERHAN, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now });
    expect(r).toEqual({ booked: "in" });
    expect(placing.placeFriendGuest).toHaveBeenCalledTimes(1);
    expect(dup.notifyFriendMaybeSame).toHaveBeenCalledWith(ORG, { linkId: LINK, newName: "Erhan", member: "Recai", oldNames: ["Erhan Duran"] }, { now });
  });

  it("nobody like him on the list: no question", async () => {
    state.users.set(NEW_ERHAN, { name: "Erhan" });
    state.booked = [bookedRow("u-ali", "Ali Khan"), bookedRow(NEW_ERHAN, "Erhan", { guestMatchId: MATCH })];
    state.attendance.set("u-ali", "CONFIRMED");
    await bookFriend({ linkId: LINK, userId: NEW_ERHAN, phone: "447745214974", waMessageId: "wamid.E", newToPool: true, now });
    expect(dup.notifyFriendMaybeSame).not.toHaveBeenCalled();
  });
});
