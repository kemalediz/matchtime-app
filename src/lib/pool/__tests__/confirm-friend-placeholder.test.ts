/**
 * Sutton FC, 14 Dec 2026, the confirm half. Recai's friend link for "Erhan
 * Duran" (match of Tue 15 Dec); at 17:36 an organiser's "our guest Erhan
 * Duran is IN" made a phoneless provisional "Erhan Duran" and CONFIRMED
 * him; at 19:10 Erhan sent the link's code from a number MatchTime had
 * never seen. RED on main: a second User "Erhan" was created with his
 * number. Now the one organiser's name-only player on THAT match with
 * exactly the link's name takes the number, and the booking is his.
 * Anything less certain creates a new account, as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const MATCH = "cmtbrql0h0006009kihhtu153";
const ORG = "org-sutton";
const LINK = "cmxmdk9vf000008l5cmqrbpk9";
const PLACEHOLDER = "cmxnk16hm001308ldxzcfm689";
const PHONE = "447745214974";

type BookedRow = {
  provisionallyAddedAt: Date | null;
  guestMatchId: string | null;
  guestFromOrgId: string | null;
  guestVia: string | null;
  user: { id: string; name: string | null; phoneNumber: string | null; email: string; _count: { memberships: number } };
};
const state = vi.hoisted(() => ({
  link: null as null | {
    orgId: string;
    matchId: string;
    friendName: string | null;
    issuedByUserId: string;
    usedAt: Date | null;
    match: { status: string; isHistorical: boolean; date: Date };
  },
  booked: [] as BookedRow[],
  attendanceMatch: "" as string,
}));

const dbMock = vi.hoisted(() => {
  const live = { userId: "" };
  const tx = {
    poolProfile: {
      findUnique: vi.fn(async () => ({ status: "pending-verify", displayName: "Erhan", userId: null, language: "en", claimPhone: null, friendLinkId: "cmxmdk9vf000008l5cmqrbpk9" })),
      // The sign-up goes live for the account the confirm chose.
      updateMany: vi.fn(async (a: { data: { userId?: string } }) => {
        if (a.data.userId) live.userId = a.data.userId;
        return { count: 1 };
      }),
      count: vi.fn(async () => 0),
      findUniqueOrThrow: vi.fn(async () => ({ id: "pp1", userId: live.userId, displayName: "Erhan", language: "en", earlyList: false })),
    },
    user: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "u-new-erhan" })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    friendLink: { findUnique: vi.fn(async () => state.link) },
    attendance: {
      findMany: vi.fn(async ({ where }: { where: { matchId: string } }) =>
        where.matchId === state.attendanceMatch ? state.booked.map((b) => ({ userId: b.user.id })) : [],
      ),
    },
    membership: {
      findMany: vi.fn(async ({ where }: { where: { userId: { in: string[] } } }) => state.booked.filter((b) => where.userId.in.includes(b.user.id))),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    guestPlace: { upsert: vi.fn(async () => ({})) },
  };
  const db = {
    ...tx,
    poolProfile: {
      ...tx.poolProfile,
      findMany: vi.fn(async () => [
        { id: "pp1", confirmCode: "K7QP2", confirmCodeExpiresAt: new Date("2026-12-15T20:00:00Z"), language: "en", claimPhone: null, userId: null, friendLinkId: "cmxmdk9vf000008l5cmqrbpk9", referrerUserId: null, createdAt: new Date("2026-12-14T19:00:00Z") },
      ]),
    },
    user: { ...tx.user, findUnique: vi.fn(async () => null) },
    poolConsentRecord: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
    poolAttempt: { count: vi.fn(async () => 0), create: vi.fn() },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { tx, db };
});
vi.mock("../../db", () => ({ db: dbMock.db }));
const book = vi.hoisted(() => ({ bookFriend: vi.fn(async () => ({ booked: "in" })) }));
vi.mock("../../friend-link/book", () => book);
vi.mock("../friend-confirm", () => ({
  claimFriendCode: vi.fn(async () => true),
  releaseFriendCode: vi.fn(),
  confirmFriendWithProfile: vi.fn(),
  friendCodeExpiresAt: vi.fn(async () => new Date("2026-12-15T20:00:00Z")),
  friendCodeHandled: vi.fn(async () => false),
  friendCodeSeen: vi.fn(async () => false),
  retryFriendBooking: vi.fn(),
}));
vi.mock("../consent-record", () => ({ recordPoolConsent: vi.fn() }));
vi.mock("../growth", () => ({ settlePoolReferral: vi.fn() }));
vi.mock("../standing-pause", () => ({ applyStandingPause: vi.fn() }));
vi.mock("../visits", () => ({ recordPoolSignupConfirmed: vi.fn() }));
vi.mock("../flags", () => ({ isPoolSignupPaused: () => false }));
vi.mock("../details", () => ({ detailsQuestionDays: vi.fn(async () => null) }));
vi.mock("../links", () => ({ buildPoolManageLink: async () => "https://m/manage" }));
vi.mock("../queue-once", () => ({ queue: vi.fn(async () => true), queueOnce: vi.fn(async () => true) }));

import { handlePoolConfirmDm } from "../confirm";
import { poolConfirmPrefill } from "../confirm-rules";

const placeholderRow = (over: Partial<BookedRow["user"]> = {}, mem: Partial<BookedRow> = {}): BookedRow => ({
  provisionallyAddedAt: new Date("2026-12-14T17:36:36Z"),
  guestMatchId: null,
  guestFromOrgId: null,
  guestVia: null,
  user: { id: PLACEHOLDER, name: "Erhan Duran", phoneNumber: null, email: "provisional+erhan-duran-mxnk16hk@matchtime.local", _count: { memberships: 1 }, ...over },
  ...mem,
});

const send = async () => { const r = await handlePoolConfirmDm({ text: poolConfirmPrefill("en", "K7QP2"), phone: PHONE, waMessageId: "wamid.E", now: new Date("2026-12-14T19:10:56Z") }); if (process.env.DBG) console.log("OUT", r); return r; };

beforeEach(() => {
  vi.clearAllMocks();
  state.link = {
    orgId: ORG,
    matchId: MATCH,
    friendName: "Erhan Duran",
    issuedByUserId: "u-recai",
    usedAt: null,
    match: { status: "UPCOMING", isHistorical: false, date: new Date("2026-12-15T20:00:00Z") },
  };
  state.booked = [placeholderRow()];
  state.attendanceMatch = MATCH;
});

describe("a friend link's code from a new number", () => {
  it("exactly one name-only player of the link's name on that match: he takes the number, no second User, booked as him", async () => {
    await send();
    expect(dbMock.tx.user.create).not.toHaveBeenCalled();
    expect(dbMock.tx.user.updateMany).toHaveBeenCalledWith({ where: { id: PLACEHOLDER, phoneNumber: null }, data: { phoneNumber: `+${PHONE}` } });
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ linkId: LINK, userId: PLACEHOLDER }));
  });

  it("two name-only players of that name on the match: no claim, a new account", async () => {
    state.booked = [placeholderRow(), placeholderRow({ id: "u-other-erhan" })];
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new-erhan" }));
  });

  it("the player of that name already has a number: no claim", async () => {
    state.booked = [placeholderRow({ phoneNumber: "+447000000001" })];
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new-erhan" }));
  });

  it("the placeholder is booked on a DIFFERENT match: no claim", async () => {
    state.attendanceMatch = "another-match";
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new-erhan" }));
  });

  it("first name only: the link says \"Erhan\", the player is \"Erhan Duran\": no claim", async () => {
    state.link = { ...state.link!, friendName: "Erhan" };
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new-erhan" }));
  });

  it("the player of that name already has a pool profile: no claim", async () => {
    dbMock.tx.poolProfile.count.mockResolvedValueOnce(1);
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
  });

  it("review 1: the link already used by someone else, the placeholder added later: no claim, nothing written", async () => {
    state.link = { ...state.link!, usedAt: new Date("2026-12-14T12:00:00Z") };
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
  });

  it("review 1: the game kicked off, was called off or is historical: no claim", async () => {
    for (const match of [
      { status: "UPCOMING", isHistorical: false, date: new Date("2026-12-14T19:00:00Z") },
      { status: "CANCELLED", isHistorical: false, date: new Date("2026-12-15T20:00:00Z") },
      { status: "UPCOMING", isHistorical: true, date: new Date("2026-12-15T20:00:00Z") },
      { status: "COMPLETED", isHistorical: false, date: new Date("2026-12-15T20:00:00Z") },
    ]) {
      vi.clearAllMocks();
      state.link = { ...state.link!, match };
      await send();
      expect(dbMock.tx.user.updateMany, JSON.stringify(match)).not.toHaveBeenCalled();
    }
  });

  it("a link with no name (\"+1\"): no claim", async () => {
    state.link = { ...state.link!, friendName: null };
    await send();
    expect(dbMock.tx.user.updateMany).not.toHaveBeenCalled();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
  });

  it("the number took a phone in a race (no row updated): a new account, never an overwrite", async () => {
    dbMock.tx.user.updateMany.mockResolvedValueOnce({ count: 0 });
    await send();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
  });

  it("Kemal, 14 Dec: the claimed player is the link's POOL GUEST for that match (guest marks, no review flag, a GuestPlace by the link), in the same transaction", async () => {
    await send();
    expect(dbMock.tx.membership.updateMany).toHaveBeenCalledWith({
      where: { userId: PLACEHOLDER, orgId: ORG, leftAt: null, guestMatchId: null },
      data: { role: "PLAYER", guestVia: "pool", guestFromOrgId: null, guestMatchId: MATCH, provisionallyAddedAt: null },
    });
    expect(dbMock.tx.guestPlace.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { matchId_userId: { matchId: MATCH, userId: PLACEHOLDER } },
        create: { orgId: ORG, matchId: MATCH, userId: PLACEHOLDER, source: "pool", poolOfferId: null, friendLinkId: LINK },
      }),
    );
    // His place is the one the organiser booked: nothing re-registered.
    expect(dbMock.db.$transaction).toHaveBeenCalled();
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: PLACEHOLDER }));
  });

  it("the guest marks cannot be written (the row changed meanwhile): no claim, his number taken back off it, a new account", async () => {
    dbMock.tx.membership.updateMany.mockResolvedValueOnce({ count: 0 });
    await send();
    expect(dbMock.tx.user.updateMany).toHaveBeenNthCalledWith(2, { where: { id: PLACEHOLDER, phoneNumber: `+${PHONE}` }, data: { phoneNumber: null } });
    expect(dbMock.tx.guestPlace.upsert).not.toHaveBeenCalled();
    expect(dbMock.tx.user.create).toHaveBeenCalledTimes(1);
    expect(book.bookFriend).toHaveBeenCalledWith(expect.objectContaining({ userId: "u-new-erhan" }));
  });

  it("no claim: no guest marks written by the confirm (the booking places him)", async () => {
    state.link = { ...state.link!, friendName: null };
    await send();
    expect(dbMock.tx.membership.updateMany).not.toHaveBeenCalled();
    expect(dbMock.tx.guestPlace.upsert).not.toHaveBeenCalled();
  });
});
