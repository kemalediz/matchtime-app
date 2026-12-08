/**
 * The guest's DMs (cross-club ask, plan 3.7, and the pool): the first-come
 * "you're in" (`xask_vol_in`), the organiser-pick DM (`xask_picked_dm`) and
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

const DASHES = /[–—]/;
const ALL = { payLink: true, out: true };
const NONE = { payLink: false, out: false };

describe("xask_vol_in", () => {
  it("EN: names the venue, the fee a game with the pay link, and OUT", () => {
    const s = t("en").xask_vol_in({ name: "Sidney", asker: "Sutton Football Club", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: "£8", ...ALL });
    expect(s).toBe(
      "✅ Thanks Sidney, you're in for *Sutton Football Club*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("EN: a fee but the club does not collect through MatchTime: the fee, no pay link", () => {
    expect(t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: "£8", payLink: false, out: true })).toBe(
      "✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("EN: no fee known: no price and no pay link, even when the club collects", () => {
    expect(t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: null, ...ALL })).toBe(
      "✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30 at Goals Sutton. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("EN: his DM OUT would not reach this match: no OUT line", () => {
    expect(t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: "£8", payLink: true, out: false })).toBe(
      "✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30 at Goals Sutton. £8 a game, pay link after the game.",
    );
  });

  it("EN: no venue set: no venue part", () => {
    expect(t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "  ", fee: null, ...NONE })).toBe(
      "✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30.",
    );
  });

  it("TR: the same facts, the ask post's fee words and the TR OUT word", () => {
    expect(t("tr").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Sal 8 Ara, 21:30", venue: "Goals Sutton", fee: "£8", ...ALL })).toBe(
      "✅ Teşekkürler Sidney, *FNF* için kadrodasın: Sal 8 Ara, 21:30, Goals Sutton. Maç başı £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(t("tr").xask_vol_in({ name: "S", asker: "FNF", day: "D", venue: null, fee: "£8", ...NONE })).toBe("✅ Teşekkürler S, *FNF* için kadrodasın: D. Maç başı £8.");
    expect(t("tr").xask_vol_in({ name: "S", asker: "FNF", day: "D", venue: null, fee: null, payLink: true, out: true })).toBe(
      "✅ Teşekkürler S, *FNF* için kadrodasın: D. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
  });
});

describe("xask_picked_dm", () => {
  it("EN: venue, fee with the pay link, OUT", () => {
    expect(t("en").xask_picked_dm({ asker: "FNF", day: "Fri 16 Oct, 20:30", venue: "Goals Sutton", fee: "£8", ...ALL })).toBe(
      "✅ You're playing for *FNF*: Fri 16 Oct, 20:30 at Goals Sutton. £8 a game, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
    expect(t("en").xask_picked_dm({ asker: "FNF", day: "Fri 16 Oct, 20:30", venue: "", fee: "£8", ...NONE })).toBe("✅ You're playing for *FNF*: Fri 16 Oct, 20:30. £8 a game.");
  });

  it("TR: venue, fee with the pay link, OUT", () => {
    expect(t("tr").xask_picked_dm({ asker: "FNF", day: "Cum 16 Eki, 20:30", venue: "Goals Sutton", fee: "£8", ...ALL })).toBe(
      "✅ *FNF* için oynuyorsun: Cum 16 Eki, 20:30, Goals Sutton. Maç başı £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(t("tr").xask_picked_dm({ asker: "FNF", day: "D", venue: null, fee: null, ...NONE })).toBe("✅ *FNF* için oynuyorsun: D.");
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
              t(lang).xask_vol_in({ name: "S", asker: "FNF", day: "D", venue, fee, ...flags }),
              t(lang).xask_picked_dm({ asker: "FNF", day: "D", venue, fee, ...flags }),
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
