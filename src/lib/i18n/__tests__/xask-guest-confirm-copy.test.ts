/**
 * The partner guest's confirmation DMs (cross-club ask, plan 3.7): the
 * first-come "you're in" (`xask_vol_in`) and the organiser-pick DM
 * (`xask_picked_dm`). He is not in the asking club's group, so the DM is
 * the only place he learns where to go: the venue when one is set, the fee
 * and "pay link after the game" only when a fee is known, and how to drop
 * out by DM (Sidney, 7 Dec 2026: no venue in his DM).
 */
import { describe, expect, it } from "vitest";
import { t } from "../t";

const DASHES = /[–—]/;

describe("xask_vol_in", () => {
  it("EN: names the venue, the fee with the pay link, and OUT", () => {
    const s = t("en").xask_vol_in({ name: "Sidney", asker: "Sutton Football Club", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: "£8" });
    expect(s).toBe(
      "✅ Thanks Sidney, you're in for *Sutton Football Club*: Tue 8 Dec, 21:30 at Goals Sutton. £8, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("EN: no fee known: no price and no pay link; no venue set: no venue part", () => {
    const noFee = t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "Goals Sutton", fee: null });
    expect(noFee).toBe("✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30 at Goals Sutton. Can't make it after all? Reply *OUT* here.");
    const bare = t("en").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Tue 8 Dec, 21:30", venue: "  ", fee: null });
    expect(bare).toBe("✅ Thanks Sidney, you're in for *FNF*: Tue 8 Dec, 21:30. Can't make it after all? Reply *OUT* here.");
    expect(t("en").xask_vol_in({ name: "S", asker: "FNF", day: "D", venue: null, fee: "£5" })).toBe(
      "✅ Thanks S, you're in for *FNF*: D. £5, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("TR: the same facts, and the TR OUT word", () => {
    const s = t("tr").xask_vol_in({ name: "Sidney", asker: "FNF", day: "Sal 8 Ara, 21:30", venue: "Goals Sutton", fee: "£8" });
    expect(s).toBe(
      "✅ Teşekkürler Sidney, *FNF* için kadrodasın: Sal 8 Ara, 21:30, Goals Sutton. Maç ücreti £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(t("tr").xask_vol_in({ name: "S", asker: "FNF", day: "D", venue: null, fee: null })).toBe(
      "✅ Teşekkürler S, *FNF* için kadrodasın: D. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
  });
});

describe("xask_picked_dm", () => {
  it("EN: venue, fee with the pay link, OUT", () => {
    expect(t("en").xask_picked_dm({ asker: "FNF", day: "Fri 16 Oct, 20:30", venue: "Goals Sutton", fee: "£8" })).toBe(
      "✅ You're playing for *FNF*: Fri 16 Oct, 20:30 at Goals Sutton. £8, pay link after the game. Can't make it after all? Reply *OUT* here.",
    );
    expect(t("en").xask_picked_dm({ asker: "FNF", day: "Fri 16 Oct, 20:30", venue: "", fee: null })).toBe(
      "✅ You're playing for *FNF*: Fri 16 Oct, 20:30. Can't make it after all? Reply *OUT* here.",
    );
  });

  it("TR: venue, fee with the pay link, OUT", () => {
    expect(t("tr").xask_picked_dm({ asker: "FNF", day: "Cum 16 Eki, 20:30", venue: "Goals Sutton", fee: "£8" })).toBe(
      "✅ *FNF* için oynuyorsun: Cum 16 Eki, 20:30, Goals Sutton. Maç ücreti £8, ödeme bağlantısı maçtan sonra gelecek. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
    expect(t("tr").xask_picked_dm({ asker: "FNF", day: "D", venue: null, fee: null })).toBe(
      "✅ *FNF* için oynuyorsun: D. Gelemeyeceksen buraya *YOKUM* yaz.",
    );
  });

  it("no em or en dashes in any rendering", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const venue of ["Goals Sutton", null]) {
        for (const fee of ["£8", null]) {
          expect(t(lang).xask_vol_in({ name: "S", asker: "FNF", day: "D", venue, fee })).not.toMatch(DASHES);
          expect(t(lang).xask_picked_dm({ asker: "FNF", day: "D", venue, fee })).not.toMatch(DASHES);
        }
      }
    }
  });
});
