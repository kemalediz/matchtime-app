/**
 * A GUEST'S GAME CHANGED (Kemal approved the wording, 14 Dec 2026 22:11,
 * T620). The pure half: what changed, who hears what, the key, the hold,
 * and the words, English and Turkish, with Kemal's example data (Sutton
 * Football Club, Tue 15 Dec, 7-a-side 21:30 to 5-a-side 21:15, Goals North
 * Cheam).
 */
import { describe, expect, it } from "vitest";
import {
  guestChangeDue,
  guestChangeJobVerdict,
  guestChangeKey,
  parseGuestChangeKey,
  guestChangeSendAfter,
  guestChangeVariant,
  guestMatchChangeText,
  guestVisibleChange,
} from "../guest-match-change-rules";
import { DEFAULT_QUIET_HOURS } from "../message-hours";

// Tue 15 Dec 2026, London = UTC in December.
const K_2130 = new Date("2026-12-15T21:30:00Z");
const K_2115 = new Date("2026-12-15T21:15:00Z");
const SEVEN = 14;
const FIVE = 10;
const CLUB = "Sutton Football Club";
const VENUE = "Goals North Cheam";

const DASHES = /[–—]/;

describe("guestVisibleChange", () => {
  it("names a change of format, of kickoff, or both", () => {
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: SEVEN }, { kickoff: K_2115, maxPlayers: FIVE })).toEqual({ format: true, time: true });
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: SEVEN }, { kickoff: K_2115, maxPlayers: SEVEN })).toEqual({ format: false, time: true });
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: SEVEN }, { kickoff: K_2130, maxPlayers: FIVE })).toEqual({ format: true, time: false });
  });
  it("nothing a guest sees changed: null (another activity with the same size and kickoff)", () => {
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: SEVEN }, { kickoff: new Date(K_2130), maxPlayers: SEVEN })).toBeNull();
  });
  it("a size that is no whole number a side is no format to name: only the time counts", () => {
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: null }, { kickoff: K_2130, maxPlayers: FIVE })).toBeNull();
    expect(guestVisibleChange({ kickoff: K_2130, maxPlayers: 13 }, { kickoff: K_2115, maxPlayers: FIVE })).toEqual({ format: false, time: true });
  });
});

describe("guestChangeVariant: only a guest whose place did not move", () => {
  it("still in, still on the bench", () => {
    expect(guestChangeVariant("CONFIRMED", "CONFIRMED")).toBe("in");
    expect(guestChangeVariant("BENCH", "BENCH")).toBe("bench");
  });
  it("moved to the bench, dropped, moved up, or no place: nothing from this DM", () => {
    expect(guestChangeVariant("CONFIRMED", "BENCH")).toBeNull();
    expect(guestChangeVariant("CONFIRMED", "DROPPED")).toBeNull();
    expect(guestChangeVariant("BENCH", "CONFIRMED")).toBeNull();
    expect(guestChangeVariant("DROPPED", "DROPPED")).toBeNull();
    expect(guestChangeVariant(null, "CONFIRMED")).toBeNull();
    expect(guestChangeVariant("CONFIRMED", null)).toBeNull();
  });
});

describe("guestChangeKey (review of 2dd9f081, 2): one per change EVENT", () => {
  const b = { kickoff: K_2130, maxPlayers: SEVEN };
  const a = { kickoff: K_2115, maxPlayers: FIVE };
  it("a retried call of the same change (same change id) is the same key", () => {
    expect(guestChangeKey("m1", "u1", 1000, "in", b, a)).toBe(guestChangeKey("m1", "u1", 1000, "in", { ...b, kickoff: new Date(K_2130) }, { ...a, kickoff: new Date(K_2115) }));
  });
  it("7 to 6, 6 to 7, 7 to 6: the third is a new change, not a repeat of the first", () => {
    const six = { kickoff: K_2130, maxPlayers: 12 };
    const first = guestChangeKey("m1", "u1", 1000, "in", b, six);
    const third = guestChangeKey("m1", "u1", 3000, "in", b, six);
    expect(third).not.toBe(first);
  });
  it("another guest, another change: another key", () => {
    expect(guestChangeKey("m1", "u1", 1000, "in", b, a)).not.toBe(guestChangeKey("m1", "u2", 1000, "in", b, a));
  });
  it("parses back: match, guest, change id, variant and both shapes", () => {
    const key = guestChangeKey("cm1abc", "u1", 1765832400000, "bench", b, a);
    expect(key.startsWith("cm1abc:guest-change:u1:")).toBe(true);
    expect(parseGuestChangeKey(key)).toEqual({ matchId: "cm1abc", userId: "u1", changeId: 1765832400000, variant: "bench", before: b, after: a });
    expect(parseGuestChangeKey("cm1abc:guest-matchday:u1")).toBeNull();
    expect(parseGuestChangeKey(null)).toBeNull();
  });
});

describe("guestChangeJobVerdict (review of 2dd9f081, 3): a held DM goes only if still true", () => {
  const now = new Date("2026-12-15T09:00:00Z");
  const live = { status: "UPCOMING", isHistorical: false, date: K_2115 };
  const ok = { match: live, now, liveGuest: true, attendanceStatus: "CONFIRMED", variant: "in" as const, latest: true };
  it("still a live guest, his place as told, the latest change, a game to come: send", () => {
    expect(guestChangeJobVerdict(ok)).toBe("send");
    expect(guestChangeJobVerdict({ ...ok, variant: "bench", attendanceStatus: "BENCH" })).toBe("send");
  });
  it("the game was cancelled, is over, historical or gone: drop", () => {
    expect(guestChangeJobVerdict({ ...ok, match: { ...live, status: "CANCELLED" } })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, match: { ...live, isHistorical: true } })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, now: new Date("2026-12-15T21:20:00Z") })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, match: null })).toBe("drop");
  });
  it("he said OUT (dropped), left, or his place is no longer the one the DM names: drop", () => {
    expect(guestChangeJobVerdict({ ...ok, attendanceStatus: "DROPPED" })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, liveGuest: false })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, attendanceStatus: "BENCH" })).toBe("drop");
    expect(guestChangeJobVerdict({ ...ok, attendanceStatus: null })).toBe("drop");
  });
  it("a newer change DM for him exists: this one is superseded, drop", () => {
    expect(guestChangeJobVerdict({ ...ok, latest: false })).toBe("drop");
  });
});

describe("guestChangeDue", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  it("a live game still to come", () => {
    for (const status of ["UPCOMING", "TEAMS_GENERATED", "TEAMS_PUBLISHED"]) expect(guestChangeDue({ status, isHistorical: false, kickoff: K_2115, now })).toBe(true);
  });
  it("after kickoff, cancelled, completed or historical: no", () => {
    expect(guestChangeDue({ status: "UPCOMING", isHistorical: false, kickoff: K_2115, now: new Date("2026-12-15T21:15:00Z") })).toBe(false);
    expect(guestChangeDue({ status: "CANCELLED", isHistorical: false, kickoff: K_2115, now })).toBe(false);
    expect(guestChangeDue({ status: "COMPLETED", isHistorical: false, kickoff: K_2115, now })).toBe(false);
    expect(guestChangeDue({ status: "UPCOMING", isHistorical: true, kickoff: K_2115, now })).toBe(false);
  });
});

describe("guestChangeSendAfter: held through the club's quiet hours", () => {
  it("in the day: now", () => {
    expect(guestChangeSendAfter(new Date("2026-12-14T15:00:00Z"), DEFAULT_QUIET_HOURS, K_2115)).toEqual({ send: true, sendAfter: null });
  });
  it("at night: when the quiet hours end", () => {
    expect(guestChangeSendAfter(new Date("2026-12-14T23:30:00Z"), DEFAULT_QUIET_HOURS, K_2115)).toEqual({ send: true, sendAfter: new Date("2026-12-15T09:00:00Z") });
  });
  it("quiet hours off: now, at any hour", () => {
    expect(guestChangeSendAfter(new Date("2026-12-14T23:30:00Z"), { ...DEFAULT_QUIET_HOURS, enabled: false }, K_2115)).toEqual({ send: true, sendAfter: null });
  });
  it("the hold would end at or after kickoff: not sent at all", () => {
    expect(guestChangeSendAfter(new Date("2026-12-15T02:00:00Z"), DEFAULT_QUIET_HOURS, new Date("2026-12-15T08:00:00Z"))).toEqual({ send: false });
  });
});

describe("guestMatchChangeText: Kemal's example", () => {
  const facts = (over: Partial<Parameters<typeof guestMatchChangeText>[1]> = {}) => ({
    club: CLUB,
    before: { kickoff: K_2130, maxPlayers: SEVEN },
    after: { kickoff: K_2115, maxPlayers: FIVE },
    venue: VENUE,
    variant: "in" as const,
    out: true,
    ...over,
  });

  it("EN, format and time, still in", () => {
    expect(guestMatchChangeText("en", facts())).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side*, kickoff *21:15* (was 7-a-side at 21:30), at Goals North Cheam.\n" +
        "You're still in ✅ The team is expecting you, so please arrive 10 minutes early.\n" +
        "Can't make the new time? Please reply *OUT* here so someone else can play.",
    );
  });
  it("EN, time only", () => {
    expect(guestMatchChangeText("en", facts({ after: { kickoff: K_2115, maxPlayers: SEVEN } }))).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec now kicks off at *21:15* (was 21:30), at Goals North Cheam.\n" +
        "You're still in ✅ The team is expecting you, so please arrive 10 minutes early.\n" +
        "Can't make the new time? Please reply *OUT* here so someone else can play.",
    );
  });
  it("EN, format only", () => {
    expect(guestMatchChangeText("en", facts({ after: { kickoff: K_2130, maxPlayers: FIVE } }))).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side* (was 7-a-side), still at 21:30 at Goals North Cheam.\n" +
        "You're still in ✅ The team is expecting you, so please arrive 10 minutes early.\n" +
        "Can't make it now? Please reply *OUT* here so someone else can play.",
    );
  });
  it("EN, bench guest: same first and last line", () => {
    expect(guestMatchChangeText("en", facts({ variant: "bench" }))).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side*, kickoff *21:15* (was 7-a-side at 21:30), at Goals North Cheam.\n" +
        "You're still on the bench. If a place opens up I'll message you, so please be ready to arrive 10 minutes early.\n" +
        "Can't make the new time? Please reply *OUT* here so someone else can play.",
    );
  });

  it("TR, all four", () => {
    expect(guestMatchChangeText("tr", facts())).toBe(
      "🔁 *Sutton Football Club* ile oynayacağın maçta değişiklik: 15 Aralık Salı maçı artık *5'e 5*, başlama saati *21:15* (önceden 7'ye 7, 21:30), Goals North Cheam.\n" +
        "Hâlâ kadrodasın ✅ Takım seni bekliyor, lütfen 10 dakika erken gel.\n" +
        "Yeni saatte gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
    );
    expect(guestMatchChangeText("tr", facts({ after: { kickoff: K_2115, maxPlayers: SEVEN } }))).toBe(
      "🔁 *Sutton Football Club* ile oynayacağın maçta değişiklik: 15 Aralık Salı maçının yeni başlama saati *21:15* (önceden 21:30), Goals North Cheam.\n" +
        "Hâlâ kadrodasın ✅ Takım seni bekliyor, lütfen 10 dakika erken gel.\n" +
        "Yeni saatte gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
    );
    expect(guestMatchChangeText("tr", facts({ after: { kickoff: K_2130, maxPlayers: FIVE } }))).toBe(
      "🔁 *Sutton Football Club* ile oynayacağın maçta değişiklik: 15 Aralık Salı maçı artık *5'e 5* (önceden 7'ye 7), saat yine 21:30, Goals North Cheam.\n" +
        "Hâlâ kadrodasın ✅ Takım seni bekliyor, lütfen 10 dakika erken gel.\n" +
        "Artık gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
    );
    expect(guestMatchChangeText("tr", facts({ variant: "bench" }))).toBe(
      "🔁 *Sutton Football Club* ile oynayacağın maçta değişiklik: 15 Aralık Salı maçı artık *5'e 5*, başlama saati *21:15* (önceden 7'ye 7, 21:30), Goals North Cheam.\n" +
        "Hâlâ yedektesin. Bir yer açılırsa sana yazacağım, lütfen 10 dakika erken gelmeye hazır ol.\n" +
        "Yeni saatte gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
    );
  });

  it("no venue: its part is left out, never 'at null'", () => {
    const en = guestMatchChangeText("en", facts({ venue: null }));
    expect(en.split("\n")[0]).toBe("🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side*, kickoff *21:15* (was 7-a-side at 21:30).");
    expect(guestMatchChangeText("en", facts({ venue: "  ", after: { kickoff: K_2130, maxPlayers: FIVE } })).split("\n")[0]).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec is now *5-a-side* (was 7-a-side), still at 21:30.",
    );
  });

  it("a move to another day says the old day too", () => {
    const mon = new Date("2026-12-14T21:30:00Z");
    expect(guestMatchChangeText("en", facts({ before: { kickoff: mon, maxPlayers: SEVEN }, after: { kickoff: K_2115, maxPlayers: SEVEN } })).split("\n")[0]).toBe(
      "🔁 Change to your game with *Sutton Football Club*: Tue 15 Dec now kicks off at *21:15* (was Mon 14 Dec 21:30), at Goals North Cheam.",
    );
  });

  it("OUT does not reach this match from his DM: no OUT line (as every guest DM)", () => {
    expect(guestMatchChangeText("en", facts({ out: false })).split("\n")).toHaveLength(2);
  });

  it("no dashes, never 'waiting list'", () => {
    for (const lang of ["en", "tr"] as const)
      for (const variant of ["in", "bench"] as const)
        for (const after of [{ kickoff: K_2115, maxPlayers: FIVE }, { kickoff: K_2115, maxPlayers: SEVEN }, { kickoff: K_2130, maxPlayers: FIVE }]) {
          const s = guestMatchChangeText(lang, facts({ variant, after }));
          expect(s).not.toMatch(DASHES);
          expect(s.toLowerCase()).not.toContain("waiting list");
        }
  });
});
