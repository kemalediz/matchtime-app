/**
 * The guest's DMs (cross-club ask, plan 3.7, and the pool): the first-come
 * "you're in" and the organiser-pick DM (both the clear booking
 * confirmation since T613, `guestBookingConfirmText`) and
 * the match-day reminder (`guest_matchday_dm`, 8 Dec 2026). He is not in
 * the club's group, so the DM is the only place he learns where to go: the
 * venue when one is set; the fee when one is known, as the ask post says it
 * ("£8 a game"); "pay link after the game" only when the club collects
 * through MatchTime (review of af4b312f: pay links are only queued then);
 * and the way out by DM only when his DM OUT reaches this match (review of
 * af4b312f: a member of both clubs' OUT lands on his soonest game).
 */
import { describe, expect, it } from "vitest";
import { t } from "../t";
import { guestBookingConfirmText } from "../../booking-confirm";
import { londonDateTimeToUtc } from "../../london-time";

const DASHES = /[–—]/;
const ALL = { payLink: true, out: true };
const NONE = { payLink: false, out: false };

const KICKOFF = londonDateTimeToUtc("2026-12-08", "21:30");
const GAME = {
  club: "Sutton Football Club",
  kickoff: KICKOFF,
  venue: "Goals North Cheam",
  address: "Cheam Common Rd, Worcester Park KT4 8RH",
  mapUrl: "https://maps.example/gnc",
};

// The first-come "you're in" and the organiser-pick DM are ONE message now:
// the clear booking confirmation (T613, `booking-confirm.ts`).
describe("guestBookingConfirmText (T613: first come, and picked)", () => {
  it("EN: the clear confirmation, the fee a game with the pay link, give back by OUT", () => {
    expect(guestBookingConfirmText("en", { ...GAME, fee: "£8", ...ALL })).toBe(
      [
        "✅ Your place is confirmed!",
        "You're playing with Sutton Football Club on Tue 8 Dec, 21:30, at Goals North Cheam (Cheam Common Rd, Worcester Park KT4 8RH). Map: https://maps.example/gnc",
        "The team is expecting you, so please arrive 10 minutes early.",
        "£8 a game, pay link after the game.",
        "Can't make it after all? Please reply *OUT* here so someone else can play.",
      ].join("\n"),
    );
  });

  it("EN: a fee but the club does not collect through MatchTime: the fee, no pay link", () => {
    expect(guestBookingConfirmText("en", { ...GAME, fee: "£8", payLink: false, out: true })).toContain("\n£8 a game.\n");
  });

  it("EN: no fee known: no price and no pay link, even when the club collects", () => {
    const s = guestBookingConfirmText("en", { ...GAME, fee: null, ...ALL });
    expect(s).not.toMatch(/£|pay link/);
    expect(s).toContain("arrive 10 minutes early.\nCan't make it after all?");
  });

  it("EN: his DM OUT would not reach this match: no give-back line", () => {
    const s = guestBookingConfirmText("en", { ...GAME, fee: "£8", payLink: true, out: false });
    expect(s.endsWith("£8 a game, pay link after the game.")).toBe(true);
    expect(s).not.toMatch(/OUT/);
  });

  it("EN: no venue, no address: no place part; no linked place: a Maps search of the address", () => {
    expect(guestBookingConfirmText("en", { ...GAME, venue: "  ", address: null, mapUrl: null, fee: null, ...NONE })).toBe(
      "✅ Your place is confirmed!\nYou're playing with Sutton Football Club on Tue 8 Dec, 21:30.\nThe team is expecting you, so please arrive 10 minutes early.",
    );
    expect(guestBookingConfirmText("en", { ...GAME, mapUrl: null, fee: null, ...NONE })).toContain(
      "Map: https://www.google.com/maps/search/?api=1&query=Cheam+Common+Rd%2C+Worcester+Park+KT4+8RH",
    );
  });

  it("TR: the same facts, the ask post's fee words and the TR OUT word", () => {
    expect(guestBookingConfirmText("tr", { ...GAME, fee: "£8", ...ALL })).toBe(
      [
        "✅ Yerin kesinleşti!",
        "Sutton Football Club ile oynuyorsun: 8 Aralık Salı 21:30, Goals North Cheam (Cheam Common Rd, Worcester Park KT4 8RH). Harita: https://maps.example/gnc",
        "Takım seni bekliyor, lütfen 10 dakika erken gel.",
        "Maç başı £8, ödeme bağlantısı maçtan sonra gelecek.",
        "Gelemeyecek misin? Başka biri oynayabilsin diye lütfen buraya *YOKUM* yaz.",
      ].join("\n"),
    );
    expect(guestBookingConfirmText("tr", { ...GAME, fee: "£8", ...NONE })).toContain("\nMaç başı £8.");
  });
});

describe("guest_matchday_dm (8 Dec 2026)", () => {
  it("EN: club, day and time, venue, his team, fee with the pay link, OUT", () => {
    expect(
      t("en").guest_matchday_dm({ club: "Sutton Football Club", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", team: "Bibs", fee: "£8", ...ALL }),
    ).toBe(
      "⚽ Reminder: you're playing for *Sutton Football Club*: Tue 8 Dec, 21:30 at Goals Sutton. You're on *Bibs*. £8 a game, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("EN: nothing invented: no venue, no team, no fee, no OUT", () => {
    expect(t("en").guest_matchday_dm({ club: "FNF", day: "Tue 8 Dec, 21:30", venue: null, team: null, fee: null, ...NONE })).toBe(
      "⚽ Reminder: you're playing for *FNF*: Tue 8 Dec, 21:30.",
    );
  });

  it("TR: the same facts", () => {
    expect(t("tr").guest_matchday_dm({ club: "FNF", day: "Sal 8 Ara, 21:30", venue: "Goals Sutton", team: "Kırmızı", fee: "£8", ...ALL })).toBe(
      "⚽ Hatırlatma: *FNF* için oynuyorsun: Sal 8 Ara, 21:30, Goals Sutton. Takımın: *Kırmızı*. Maç başı £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(t("tr").guest_matchday_dm({ club: "FNF", day: "D", venue: "", team: null, fee: "£8", ...NONE })).toBe("⚽ Hatırlatma: *FNF* için oynuyorsun: D. Maç başı £8.");
  });
});

describe("every rendering", () => {
  it("has no em or en dashes and never says waiting list", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const venue of ["Goals Sutton", null]) {
        for (const fee of ["£8", null]) {
          for (const flags of [ALL, NONE, { payLink: true, out: false }, { payLink: false, out: true }]) {
            const all = [
              guestBookingConfirmText(lang, { ...GAME, venue, fee, ...flags }),
              t(lang).guest_matchday_dm({ club: "FNF", day: "D", venue, team: "Red", fee, ...flags }),
            ];
            for (const s of all) {
              expect(s).not.toMatch(DASHES);
              expect(s.toLowerCase()).not.toContain("waiting list");
            }
          }
        }
      }
    }
  });
});
