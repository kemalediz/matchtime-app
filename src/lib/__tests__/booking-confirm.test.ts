/**
 * THE CLEAR BOOKING CONFIRMATION (Kemal, 14 Dec 2026, T613): the one DM a
 * player outside the club's group gets when his place is confirmed (a
 * player-list offer taken by link or in words, a friend link, a partner
 * club's guest, first come or picked). The approved structure:
 *
 *   ✅ Your place is confirmed!
 *   You're playing with <Club> on <Day DD Mon, HH:MM>, at <Venue> (<address>). Map: <link>
 *   The team is expecting you, so please arrive 10 minutes early.
 *   [the fee or first-game-free line, as the caller words it]
 *   Can't make it? You can give your place back here: <link>
 *
 * A missing fact drops only its own part: never "undefined", "null" or
 * empty brackets.
 */
import { describe, expect, it } from "vitest";
import { londonDateTimeToUtc } from "../london-time";
import { bookedStillText, bookingConfirmLines, bookingConfirmText, bookingMapUrl } from "../booking-confirm";

const KICKOFF = londonDateTimeToUtc("2026-12-15", "21:30");
const FULL = {
  club: "Sutton FC",
  kickoff: KICKOFF,
  venue: "Goals North Cheam",
  address: "Cheam Common Rd, Worcester Park KT4 8RH",
  mapUrl: "https://www.google.com/maps/search/?api=1&query=51.37%2C-0.23",
  giveBack: { kind: "link" as const, link: "https://matchtime.ai/play/offer/abc.def" },
};
const DASHES = /[–—]/;
const BAD = /undefined|null|\(\s*\)|NaN/;

describe("bookingConfirmText, EN", () => {
  it("every field: the approved structure, line for line", () => {
    expect(bookingConfirmText("en", FULL)).toBe(
      [
        "✅ Your place is confirmed!",
        "You're playing with Sutton FC on Tue 15 Dec, 21:30, at Goals North Cheam (Cheam Common Rd, Worcester Park KT4 8RH). Map: https://www.google.com/maps/search/?api=1&query=51.37%2C-0.23",
        "The team is expecting you, so please arrive 10 minutes early.",
        "Can't make it? You can give your place back here: https://matchtime.ai/play/offer/abc.def",
      ].join("\n"),
    );
  });

  it("no address: the venue alone, no brackets", () => {
    const s = bookingConfirmText("en", { ...FULL, address: null });
    expect(s).toContain("You're playing with Sutton FC on Tue 15 Dec, 21:30, at Goals North Cheam. Map: ");
    expect(s).not.toMatch(BAD);
  });

  it("blank address: treated as none", () => {
    expect(bookingConfirmText("en", { ...FULL, address: "  " })).toContain("at Goals North Cheam. Map:");
  });

  it("no map: the sentence ends at the place, no 'Map:'", () => {
    const s = bookingConfirmText("en", { ...FULL, mapUrl: null });
    expect(s).toContain("at Goals North Cheam (Cheam Common Rd, Worcester Park KT4 8RH).\n");
    expect(s).not.toMatch(/Map:/);
  });

  it("no venue, an address: the address stands as the place", () => {
    expect(bookingConfirmText("en", { ...FULL, venue: null })).toContain("on Tue 15 Dec, 21:30, at Cheam Common Rd, Worcester Park KT4 8RH. Map:");
  });

  it("no venue, no address, no map: the club and the time only", () => {
    const s = bookingConfirmText("en", { ...FULL, venue: "", address: null, mapUrl: null });
    expect(s).toContain("You're playing with Sutton FC on Tue 15 Dec, 21:30.\n");
    expect(s).not.toMatch(BAD);
  });

  it("an address that already starts with the venue's name is not said twice", () => {
    expect(bookingConfirmText("en", { ...FULL, address: "Goals North Cheam, Cheam Common Rd, Worcester Park KT4 8RH" })).toContain(
      "at Goals North Cheam, Cheam Common Rd, Worcester Park KT4 8RH. Map:",
    );
  });

  it("the caller's fee or first-game-free line sits after the arrival line, before the give-back", () => {
    const fee = bookingConfirmLines("en", { ...FULL, extra: "The match fee is £6. You'll get a pay link after the game." });
    expect(fee[2]).toBe("The team is expecting you, so please arrive 10 minutes early.");
    expect(fee[3]).toBe("The match fee is £6. You'll get a pay link after the game.");
    expect(fee[4]).toMatch(/^Can't make it\?/);
    const free = bookingConfirmLines("en", { ...FULL, extra: "🎁 It's your first game here, so it's free." });
    expect(free[3]).toBe("🎁 It's your first game here, so it's free.");
    expect(bookingConfirmLines("en", { ...FULL, extra: null })).toHaveLength(4);
  });

  it("give back by replying OUT, or no give-back line at all", () => {
    expect(bookingConfirmLines("en", { ...FULL, giveBack: { kind: "reply-out" } })[3]).toBe(
      "Can't make it? You can reply *OUT* here.",
    );
    expect(bookingConfirmLines("en", { ...FULL, giveBack: null })).toHaveLength(3);
  });
});

describe("bookingConfirmText, TR", () => {
  it("every field, in Turkish, never the English", () => {
    const s = bookingConfirmText("tr", { ...FULL, extra: "🎁 Burada ilk maçın, bu yüzden ücretsiz." });
    expect(s).toBe(
      [
        "✅ Yerin kesinleşti!",
        "Sutton FC ile oynuyorsun: 15 Aralık Salı 21:30, Goals North Cheam (Cheam Common Rd, Worcester Park KT4 8RH). Harita: https://www.google.com/maps/search/?api=1&query=51.37%2C-0.23",
        "Takım seni bekliyor, lütfen 10 dakika erken gel.",
        "🎁 Burada ilk maçın, bu yüzden ücretsiz.",
        "Gelemeyecek misin? Yerini buradan geri bırakabilirsin: https://matchtime.ai/play/offer/abc.def",
      ].join("\n"),
    );
    expect(bookingConfirmLines("tr", { ...FULL, giveBack: { kind: "reply-out" } })[3]).toBe(
      "Gelemeyecek misin? Buraya *YOKUM* yazabilirsin.",
    );
    expect(bookingConfirmText("tr", { ...FULL, venue: null, address: null, mapUrl: null })).toContain("Sutton FC ile oynuyorsun: 15 Aralık Salı 21:30.\n");
  });
});

describe("house rules, every combination", () => {
  it("no dashes, no 'waiting list', no undefined or empty brackets, TR differs from EN", () => {
    for (const venue of ["Goals North Cheam", null, " "])
      for (const address of ["Cheam Common Rd", null])
        for (const mapUrl of ["https://maps.example/x", null])
          for (const giveBack of [FULL.giveBack, { kind: "reply-out" as const }, null]) {
            const f = { ...FULL, venue, address, mapUrl, giveBack };
            const en = bookingConfirmText("en", f);
            const tr = bookingConfirmText("tr", f);
            for (const s of [en, tr]) {
              expect(s).not.toMatch(DASHES);
              expect(s).not.toMatch(BAD);
              expect(s).not.toMatch(/waiting list|bekleme listesi/i);
              expect(s).not.toMatch(/\+?\d{10,}/);
            }
            expect(tr).not.toBe(en);
          }
  });
});

describe("bookingMapUrl", () => {
  it("the club's linked place first, else a Maps search of the address, else of the venue, else none", () => {
    expect(bookingMapUrl({ mapUrl: "https://maps.example/x", address: "A", venue: "V" })).toBe("https://maps.example/x");
    expect(bookingMapUrl({ mapUrl: null, address: "Cheam Common Rd, Worcester Park KT4 8RH", venue: "V" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=Cheam+Common+Rd%2C+Worcester+Park+KT4+8RH",
    );
    expect(bookingMapUrl({ mapUrl: null, address: null, venue: "Goals North Cheam" })).toBe("https://www.google.com/maps/search/?api=1&query=Goals+North+Cheam");
    expect(bookingMapUrl({ mapUrl: null, address: " ", venue: null })).toBeNull();
  });
});

describe("bookedStillText: his DM was neither yes nor no while he holds the place (T624)", () => {
  it("in: one reassuring line, the confirmation's day and time, no link", () => {
    expect(bookedStillText("en", { club: "Sutton FC", kickoff: KICKOFF, bench: false })).toBe("👍 You're in for Tue 15 Dec, 21:30 with Sutton FC. See you there!");
    expect(bookedStillText("tr", { club: "Sutton FC", kickoff: KICKOFF, bench: false })).toBe("👍 Maçtasın: Sutton FC, 15 Aralık Salı 21:30. Görüşmek üzere!");
  });
  it("bench: says he is on the bench and will hear if a place opens", () => {
    expect(bookedStillText("en", { club: "Sutton FC", kickoff: KICKOFF, bench: true })).toBe(
      "👍 You're on the bench for Tue 15 Dec, 21:30 with Sutton FC. I'll message you if a place opens up.",
    );
    expect(bookedStillText("tr", { club: "Sutton FC", kickoff: KICKOFF, bench: true })).toBe("👍 Yedektesin: Sutton FC, 15 Aralık Salı 21:30. Bir yer açılırsa sana yazarım.");
  });
  it("no dashes, no links, no 'waiting list'", () => {
    for (const lang of ["en", "tr"] as const)
      for (const bench of [true, false]) {
        const s = bookedStillText(lang, { club: "Sutton FC", kickoff: KICKOFF, bench });
        expect(s).not.toMatch(DASHES);
        expect(s).not.toMatch(/https?:|waiting list|bekleme listesi/i);
      }
  });
});
