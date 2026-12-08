/**
 * The words of the pool's question about his times and formats (2026-11-04):
 * the welcome's question, the one later question, the saved line and the
 * re-ask, in English and Turkish, with the house rules. Pure.
 */
import { describe, expect, it } from "vitest";
import { poolDetailsCopy, type PoolDetailsCopy } from "@/lib/i18n/pool-details";
import { poolDistanceAskText, poolDetailsAskText, poolDetailsQuestion, poolDetailsReaskText, poolDetailsSavedText, poolWelcomeText } from "../copy";

const LINK = "https://matchtime.ai/r/MANAGE";

describe("the house rules, both languages", () => {
  const all = (lang: "en" | "tr") => {
    const c: PoolDetailsCopy = poolDetailsCopy(lang);
    return [
      c.question({ days: "D", formats: "F" }),
      c.ask({ name: "Ali", days: "D", formats: "F", manageLink: LINK }),
      c.ask({ name: null, days: "D", formats: "F", manageLink: LINK }),
      c.saved({ days: "D", formats: "F", travel: "T", manageLink: LINK }),
      c.reask({ manageLink: LINK }),
      c.dayAnyTime("X"),
      c.dayRanges("X", "R"),
      c.range("19:00", "22:00", false),
      c.range("19:00", "24:00", true),
      c.formatsSaved("5"),
      c.anyFormat,
      c.formatsChoice("5"),
      c.travelSaved(1),
      c.travelSaved(10),
      c.distanceAsk({ name: "Ali" }),
      c.distanceAsk({ name: null }),
    ];
  };
  it("no em or en dash, no slash as a separator, never waiting list, no greeting", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const s of all(lang)) {
        expect(s).not.toMatch(/[—–]/);
        expect(s.replace(/https?:\/\/\S+/g, "")).not.toMatch(/\//);
        expect(s.toLowerCase()).not.toMatch(/waiting list|bekleme listesi/);
        expect(s).not.toMatch(/^(hi|hello|hey|merhaba|selam)\b/i);
      }
    }
  });
  it("Turkish is never the English", () => {
    const en = all("en");
    all("tr").forEach((s, i) => {
      if (!["X R"].includes(s)) expect(s).not.toBe(en[i]);
    });
  });
});

describe("the question in the welcome", () => {
  it("names his days, Monday first, and the formats football has", () => {
    const en = poolDetailsQuestion("en", [6, 2]);
    expect(en).toContain("what times can you play on Tuesday and Saturday?");
    expect(en).toContain("5, 7, 8, 9 or 11-a-side");
    expect(en).toContain("any time on those days and any format counts as fine");
    expect(en).toContain("how far will you travel to play, for example 5 or 10 miles?");
    expect(en).toContain("any format counts as fine, and your travel distance stays as it is.");
    const tr = poolDetailsQuestion("tr", [6, 2]);
    expect(tr).toContain("Salı ve Cumartesi günleri hangi saatlerde oynayabilirsin?");
    expect(tr).toContain("5, 7, 8, 9 ya da 11 kişilik");
    expect(tr).toContain("Maç için ne kadar uzağa gidersin, örneğin 5 ya da 10 mil?");
    expect(tr).toContain("her format uygun sayılır, mesafen de olduğu gibi kalır.");
  });
  it("goes in the welcome after its first paragraph, only when given", () => {
    const q = poolDetailsQuestion("en", [2]);
    const with_ = poolWelcomeText("en", { displayName: "Ali Kaya", earlyList: false, manageLink: LINK, details: q });
    const paras = with_.split("\n\n");
    expect(paras[0]).toMatch(/^✅ Thanks Ali, you're in the MatchTime player pool/);
    expect(paras[1]).toBe(q);
    expect(paras[2]).toMatch(/^Stay safe/);
    expect(poolWelcomeText("en", { displayName: "Ali", earlyList: false, manageLink: LINK })).not.toContain("what times");
    const early = poolWelcomeText("tr", { displayName: "Ali", earlyList: true, manageLink: LINK, details: poolDetailsQuestion("tr", [2]) });
    expect(early.split("\n\n")[1]).toMatch(/^Sana uygun maçları/);
  });
});

describe("the one later question", () => {
  it("names him and his days, says he need not answer, and carries his link", () => {
    const en = poolDetailsAskText("en", { displayName: "Ali Kaya", days: [2, 6], manageLink: LINK });
    expect(en).toMatch(/^Ali, one quick question/);
    expect(en).toContain("Tuesday and Saturday");
    expect(en).toContain("I won't ask again");
    expect(en).toContain("how far will you travel to play, for example 5 or 10 miles?");
    expect(en).toContain("your travel distance stays as it is, and I won't ask again");
    expect(poolDetailsAskText("tr", { displayName: "Ali", days: [2], manageLink: LINK })).toContain("mesafen de olduğu gibi kalır, bir daha sormam");
    expect(poolDetailsAskText("tr", { displayName: "Ali", days: [2], manageLink: LINK })).toContain("maç için ne kadar uzağa gidersin, örneğin 5 ya da 10 mil?");
    expect(en).toContain(LINK);
    expect(poolDetailsAskText("tr", { displayName: "", days: [2], manageLink: LINK })).toMatch(/^Sana uygun maçları göndermem için kısa bir soru: Salı günleri/);
  });
});

describe("the saved line", () => {
  it("says what is saved, Monday first, in plain words", () => {
    const summary = {
      days: [
        { day: 2, any: false, ranges: [{ from: "19:00", to: "24:00" }] },
        { day: 4, any: false, ranges: [{ from: "18:00", to: "22:00" }] },
        { day: 6, any: true, ranges: [] },
      ],
      formats: [5, 7],
      maxMiles: 10,
    };
    expect(poolDetailsSavedText("en", summary, LINK)).toBe(
      `✅ Got it, saved: Tuesday from 19:00, Thursday 18:00 to 22:00 and Saturday any time. Formats: 5 and 7-a-side. Travel: up to 10 miles.\n\nTo change them, just message me here in your own words, or use your page: ${LINK}`,
    );
    expect(poolDetailsSavedText("tr", summary, LINK)).toContain("Salı 19:00 ve sonrası, Perşembe 18:00 ile 22:00 arası ve Cumartesi her saat. Formatlar: 5 ve 7 kişilik. Mesafe: en fazla 10 mil.");
  });
  it("no formats is any format; one mile is singular", () => {
    const saved = poolDetailsSavedText("en", { days: [{ day: 2, any: true, ranges: [] }], formats: [], maxMiles: 1 }, LINK);
    expect(saved).toContain("Formats: any format.");
    expect(saved).toContain("Travel: up to 1 mile.");
  });
});

describe("the re-ask", () => {
  it("is one line with an example and his link", () => {
    expect(poolDetailsReaskText("en", LINK)).toMatch(/^Sorry, I didn't quite get that\./);
    expect(poolDetailsReaskText("en", LINK)).toContain("how far will you travel?");
    expect(poolDetailsReaskText("tr", LINK)).toContain("ne kadar uzağa gidersin?");
    expect(poolDetailsReaskText("tr", LINK)).toMatch(/^Kusura bakma/);
  });
});

describe("the one-off distance question (Kemal, 8 Dec 14:17)", () => {
  it("asks how far he will travel, for example 5, 10 or 15 miles, and says he can just reply here", () => {
    const en = poolDistanceAskText("en", { displayName: "Ali Kaya" });
    expect(en).toBe("Ali, one quick question so I only send you games you can get to: how far will you travel to play, for example 5, 10 or 15 miles? Just reply here.");
    expect(poolDistanceAskText("en", { displayName: null })).toMatch(/^One quick question/);
    const tr = poolDistanceAskText("tr", { displayName: "Ali Kaya" });
    expect(tr).toBe("Ali, sana sadece gidebileceğin maçları göndermem için kısa bir soru: maç için en fazla ne kadar uzağa gidersin, örneğin 5, 10 ya da 15 mil? Buradan cevap yazman yeterli.");
    expect(poolDistanceAskText("tr", { displayName: "" })).toMatch(/^Sana sadece/);
  });
});
