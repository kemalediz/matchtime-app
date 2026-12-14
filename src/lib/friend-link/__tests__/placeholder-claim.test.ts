/**
 * The pure rules of `placeholder-claim.ts` (Sutton FC, 14 Dec 2026; Kemal:
 * never two people merged on a name alone).
 */
import { describe, expect, it } from "vitest";
import {
  friendPlaceholderToClaim,
  isLinksNamedFriendOnList,
  isNameOnlyPlaceholder,
  isOneOffPlaceholder,
  maybeSamePeople,
  sameFullName,
  type ClubPlayerForClaim,
} from "../placeholder-claim";

const ph = (over: Partial<ClubPlayerForClaim> = {}): ClubPlayerForClaim => ({
  userId: "u-ph",
  name: "Erhan Duran",
  phoneNumber: null,
  email: "provisional+erhan-duran-x@matchtime.local",
  provisionallyAddedAt: new Date("2026-12-14T17:36:36Z"),
  guest: false,
  clubCount: 1,
  ...over,
});
const claim = (booked: ClubPlayerForClaim[], friendName: string | null = "Erhan Duran") =>
  friendPlaceholderToClaim({ friendName, issuedByUserId: "u-recai", booked });

describe("sameFullName", () => {
  it("folds case, accents and spaces; whole names only", () => {
    expect(sameFullName("  erhan   DURAN ", "Erhan Duran")).toBe(true);
    expect(sameFullName("Çağrı Öz", "Cagri Oz")).toBe(false); // ç and ğ are letters, not accents
    expect(sameFullName("José", "Jose")).toBe(true);
    expect(sameFullName("Erhan", "Erhan Duran")).toBe(false);
    expect(sameFullName(null, "Erhan")).toBe(false);
    expect(sameFullName("A", "a")).toBe(false);
  });
});

describe("isNameOnlyPlaceholder", () => {
  it("the provisional add, the organiser's name-only add, nothing else", () => {
    expect(isNameOnlyPlaceholder({ email: "provisional+x@matchtime.local", provisionallyAddedAt: null })).toBe(true);
    expect(isNameOnlyPlaceholder({ email: "manual-abc-123@placeholder.matchtime", provisionallyAddedAt: null })).toBe(true);
    expect(isNameOnlyPlaceholder({ email: "someone@gmail.com", provisionallyAddedAt: new Date() })).toBe(true);
    expect(isNameOnlyPlaceholder({ email: "pool+447@matchtime.local", provisionallyAddedAt: null })).toBe(false);
    expect(isNameOnlyPlaceholder({ email: "someone@gmail.com", provisionallyAddedAt: null })).toBe(false);
  });
});

describe("friendPlaceholderToClaim", () => {
  it("exactly one name-only player of the link's whole name on the match: claimed", () => {
    expect(claim([ph(), ph({ userId: "u-ali", name: "Ali Khan", phoneNumber: "+44" })])).toBe("u-ph");
  });
  it("two of that name: no claim", () => {
    expect(claim([ph(), ph({ userId: "u-ph2" })])).toBeNull();
    expect(claim([ph(), ph({ userId: "u-real", phoneNumber: "+44", email: "r@x", provisionallyAddedAt: null })])).toBeNull();
  });
  it("the one of that name has a number: no claim", () => {
    expect(claim([ph({ phoneNumber: "+447000000001" })])).toBeNull();
  });
  it("nobody of that name on the match (a different match's player is not shown): no claim", () => {
    expect(claim([])).toBeNull();
  });
  it("first name only, either way: no claim", () => {
    expect(claim([ph()], "Erhan")).toBeNull();
    expect(claim([ph({ name: "Erhan" })], "Erhan Duran")).toBeNull();
  });
  it("no name on the link, a guest, another club too, the link's own member, an ordinary account: no claim", () => {
    expect(claim([ph()], null)).toBeNull();
    expect(claim([ph({ guest: true })])).toBeNull();
    expect(claim([ph({ clubCount: 2 })])).toBeNull();
    expect(claim([ph({ userId: "u-recai" })])).toBeNull();
    expect(claim([ph({ email: "erhan@gmail.com", provisionallyAddedAt: null })])).toBeNull();
  });
});

describe("isLinksNamedFriendOnList", () => {
  const base = { friendName: "Erhan Duran", userName: "Erhan Duran", isIssuer: false, onList: true, ordinaryMember: true };
  it("the link's named friend, an ordinary member already on the list", () => {
    expect(isLinksNamedFriendOnList(base)).toBe(true);
  });
  it("not on the list, the issuer, a guest, another name: no", () => {
    expect(isLinksNamedFriendOnList({ ...base, onList: false })).toBe(false);
    expect(isLinksNamedFriendOnList({ ...base, isIssuer: true })).toBe(false);
    expect(isLinksNamedFriendOnList({ ...base, ordinaryMember: false })).toBe(false);
    expect(isLinksNamedFriendOnList({ ...base, userName: "Erhan" })).toBe(false);
    expect(isLinksNamedFriendOnList({ ...base, friendName: null })).toBe(false);
  });
});

describe("maybeSamePeople (review 3: phoneless name-only placeholders, exact whole or first name)", () => {
  const ask = (booked: ClubPlayerForClaim[], newName: string | null = "Erhan", friendName: string | null = "Erhan Duran") =>
    maybeSamePeople({ friendName, newName, newUserId: "u-new", issuedByUserId: "u-recai", booked }).map((p) => p.userId);
  it("a name-only placeholder with the link's whole name, or his first name: asked", () => {
    expect(ask([ph()])).toEqual(["u-ph"]);
    expect(ask([ph({ userId: "u-ph2", name: "Erhan Yilmaz" })])).toEqual(["u-ph2"]);
  });
  it("a long-standing member with a phone is never asked about (Mohammed Ahmed vs Mohammed Rahman)", () => {
    expect(ask([ph({ userId: "u-mr", name: "Mohammed Rahman", phoneNumber: "+447000", email: "mr@gmail.com", provisionallyAddedAt: null })], "Mohammed Ahmed", "Mohammed Ahmed")).toEqual([]);
    expect(ask([ph({ phoneNumber: "+447000" })])).toEqual([]);
  });
  it("an ordinary account without a phone (not made from a name) is not asked about", () => {
    expect(ask([ph({ email: "erhan@gmail.com", provisionallyAddedAt: null })])).toEqual([]);
  });
  it("a prefix is not a first name: \"Moh\" vs \"Mohammed\" is nobody", () => {
    expect(ask([ph({ name: "Mohammed Khan" })], "Moh", "Moh")).toEqual([]);
  });
  it("never himself or the link's member; nobody alike: nothing to ask", () => {
    expect(ask([ph({ userId: "u-new" }), ph({ userId: "u-recai" })])).toEqual([]);
    expect(ask([ph({ name: "Ali Khan" })], "Zeki", "Zeki Demir")).toEqual([]);
  });
});

describe("isOneOffPlaceholder (review of af0bd8de, 1): only a true one-off becomes the link's pool guest", () => {
  const oneOff = {
    role: "PLAYER",
    leftAt: null,
    removedByOrganiserAt: null,
    lastSeenInGroupAt: null,
    guest: false,
    otherGamesHere: 0,
    monthlyRows: 0,
    squadCredits: 0,
    venuePayments: 0,
  };
  it("no other game here, never seen in the group, no monthly or payment record, a PLAYER: a one-off", () => {
    expect(isOneOffPlaceholder(oneOff)).toBe(true);
  });
  it("any history with the club keeps him an ordinary member (a manual placeholder regular with 10 games)", () => {
    expect(isOneOffPlaceholder({ ...oneOff, otherGamesHere: 10 })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, otherGamesHere: 1 })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, lastSeenInGroupAt: new Date("2026-12-01") })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, monthlyRows: 1 })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, squadCredits: 1 })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, venuePayments: 1 })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, role: "ADMIN" })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, leftAt: new Date("2026-12-01") })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, removedByOrganiserAt: new Date("2026-12-01") })).toBe(false);
    expect(isOneOffPlaceholder({ ...oneOff, guest: true })).toBe(false);
  });
});
