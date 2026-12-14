/**
 * Review of 1ef9104e, item 2: a friend link's user who holds an ORDINARY
 * member's place, not a pool guest's: he was already a member of the club
 * when he used the link, so `placeFriendGuest` booked him as one. (Since
 * 14 Dec 2026 a code that claims the organiser's name-only player makes
 * him the link's pool guest instead, `claimed-friend-pool-guest.test.ts`.)
 * His booked DM carries the give-back link, and the pool reply reader routes his "can't make it" DM here too. Both used
 * to answer "not-held" (`withdrawGuestPlace` handles pool guests only).
 * Now his place is dropped through the member OUT path
 * (`applyOutOfBandSelfAttendance`: the drop, the bench fill, his ack, the
 * group line), never as a guest withdrawal.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const LINK = "cmxmdk9vf000008l5cmqrbpk9";
const MATCH = "cmtbrql0h0006009kihhtu153";
const ORG = "org-sutton";
const ERHAN = "cmxnk16hm001308ldxzcfm689";

const state = vi.hoisted(() => ({
  membership: null as Record<string, unknown> | null,
  attendance: null as { status: string } | null,
}));
const dbMock = vi.hoisted(() => ({
  friendLink: { findUnique: vi.fn() },
  membership: { findUnique: vi.fn(async () => state.membership) },
  attendance: { findUnique: vi.fn(async () => state.attendance) },
  match: { findUnique: vi.fn(async () => ({ maxPlayers: 14, activity: { name: "Tuesday 7s", org: { openSquad: false } } })) },
  user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === "u-recai" ? { name: "Recai" } : { phoneNumber: "+447745214974" })) },
}));
vi.mock("../../db", () => ({ db: dbMock }));
vi.mock("../facts", () => ({
  loadFriendMatchFacts: vi.fn(async () => ({
    matchId: MATCH,
    orgId: ORG,
    club: "Sutton FC",
    language: "en",
    kickoff: new Date("2026-12-15T20:00:00Z"),
    status: "UPCOMING",
    isHistorical: false,
    venue: null,
    address: null,
    mapUrl: null,
    fee: null,
    monthly: false,
    benchPickMode: null,
  })),
}));
const guest = vi.hoisted(() => ({ withdrawFriendGuest: vi.fn(async () => false) }));
vi.mock("../../partner-guest", () => guest);
const oob = vi.hoisted(() => ({
  applyOutOfBandSelfAttendance: vi.fn(async () => ({ status: "DROPPED", before: "CONFIRMED", failed: false, ack: "ok", announced: true })),
}));
vi.mock("../../out-of-band-self-attendance", () => oob);
const notice = vi.hoisted(() => ({ tellClubAboutGuest: vi.fn() }));
vi.mock("../../guest-notice", () => notice);
vi.mock("../../club-partnership", () => ({ loadPartnerAskSettings: async () => null }));
const profile = vi.hoisted(() => ({
  friendPoolFacts: vi.fn(async () => ({ language: "en", displayName: "Erhan", blockedByClub: false })),
  markPoolActive: vi.fn(async () => {}),
}));
vi.mock("../../pool/friend-profile", () => profile);
vi.mock("../../pool/links", () => ({ buildPoolManageLink: async () => "https://m/manage" }));
const queue = vi.hoisted(() => ({ queueOnce: vi.fn(async () => true) }));
vi.mock("../../pool/queue-once", () => queue);

import { pullOutOfFriendPlace } from "../withdraw";

const ordinary = { leftAt: null, removedByOrganiserAt: null, guestMatchId: null, guestFromOrgId: null, guestVia: null };
const now = new Date("2026-12-15T10:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.friendLink.findUnique.mockResolvedValue({ id: LINK, orgId: ORG, matchId: MATCH, issuedByUserId: "u-recai", usedByUserId: ERHAN });
  state.membership = { ...ordinary };
  state.attendance = { status: "CONFIRMED" };
});

describe("pullOutOfFriendPlace: the claimed member's place", () => {
  it("the link's page: dropped through the member OUT path, out", async () => {
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("out");
    expect(oob.applyOutOfBandSelfAttendance).toHaveBeenCalledWith(
      expect.objectContaining({ userId: ERHAN, matchId: MATCH, orgId: ORG, decision: "out", source: "app", replyPhone: "447745214974", matchName: "Tuesday 7s" }),
    );
    // Not a guest's notice and not a second DM on top of the member ack.
    expect(notice.tellClubAboutGuest).not.toHaveBeenCalled();
    expect(queue.queueOnce).not.toHaveBeenCalled();
  });

  it("his \"can't make it\" by DM (the pool reply reader): the same path, as a DM", async () => {
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now, via: "dm" })).toBe("out");
    expect(oob.applyOutOfBandSelfAttendance).toHaveBeenCalledWith(expect.objectContaining({ decision: "out", source: "dm" }));
  });

  it("on the bench: dropped the same way", async () => {
    state.attendance = { status: "BENCH" };
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("out");
  });

  it("no place held, a guest row, or not the link's user: not-held, nothing written", async () => {
    state.attendance = { status: "DROPPED" };
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("not-held");
    state.attendance = { status: "CONFIRMED" };
    state.membership = { ...ordinary, guestMatchId: "other", guestVia: "pool" };
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("not-held");
    state.membership = { ...ordinary };
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: "u-someone", now })).toBe("not-held");
    expect(oob.applyOutOfBandSelfAttendance).not.toHaveBeenCalled();
  });

  it("the drop failed: not-held (never told he is out)", async () => {
    oob.applyOutOfBandSelfAttendance.mockResolvedValueOnce({ status: null, before: "CONFIRMED", failed: true, ack: "sorry", announced: false } as never);
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("not-held");
  });

  it("a pool guest's place still goes the guest way", async () => {
    guest.withdrawFriendGuest.mockResolvedValueOnce(true);
    expect(await pullOutOfFriendPlace({ linkId: LINK, userId: ERHAN, now })).toBe("out");
    expect(oob.applyOutOfBandSelfAttendance).not.toHaveBeenCalled();
    expect(notice.tellClubAboutGuest).toHaveBeenCalled();
  });
});
