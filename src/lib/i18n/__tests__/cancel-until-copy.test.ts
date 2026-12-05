/** No games until a declared date: the copy obeys the house rules in both languages. */
import { describe, expect, it } from "vitest";
import { cancelUntilCopy } from "../cancel-until";

const render = (lang: "en" | "tr"): string[] => {
  const c = cancelUntilCopy(lang);
  const tr = lang === "tr";
  const until = tr ? "11 Ocak Pazartesi" : "Mon 11 Jan";
  const dates = tr ? ["7 Aralık Pazartesi", "14 Aralık Pazartesi"] : ["Mon 7 Dec", "Mon 14 Dec"];
  const resume = tr ? "18 Ocak Pazartesi 21:00" : "Mon 18 Jan at 21:00";
  return [
    c.askDate,
    c.badDate("bad"),
    c.badDate("past"),
    c.badDate("too-far"),
    c.which({ options: ["Monday Vets", "Friday 7s"] }),
    c.whichClub({ clubs: ["Sutton FC", "Monday Vets"] }),
    c.noGames,
    c.done({ activityName: "Monday Vets", until, dates, restored: [], resume }),
    c.done({ activityName: "Monday Vets", until, dates, restored: dates, resume }),
    c.done({ activityName: "Monday Vets", until, dates: [], restored: [], resume: null }),
    c.groupPost({ activityName: "Monday Vets", until, dates, restored: dates, resume }),
    c.groupPost({ activityName: "Monday Vets", until, dates: [], restored: [], resume: null }),
    c.unchanged({ activityName: "Monday Vets", until, resume }),
    c.lifted({ activityName: "Monday Vets", resume, restored: dates }),
    c.lifted({ activityName: "Monday Vets", resume: null, restored: [] }),
    c.liftGroupPost({ activityName: "Monday Vets", resume, restored: dates }),
    c.liftGroupPost({ activityName: "Monday Vets", resume: null, restored: [] }),
    c.liftUnchanged({ activityName: "Monday Vets", resume }),
    c.noPause,
    c.web.title,
    c.web.hint,
    c.web.save,
    c.web.clear,
    c.web.pausedUntil({ until }),
  ];
};

describe("no games until a declared date: copy", () => {
  it.each(["en", "tr"] as const)("%s: no dashes, no separator slashes, never waiting list", (lang) => {
    for (const line of render(lang)) {
      expect(line).not.toMatch(/[–—]/);
      expect(line).not.toMatch(/\//);
      expect(line.toLowerCase()).not.toMatch(/waiting list|bekleme listesi/);
    }
  });

  it("Turkish is never the English", () => {
    const en = render("en");
    render("tr").forEach((line, i) => expect(line).not.toBe(en[i]));
  });

  it("the organiser's reply lists the cancelled dates and when games resume", () => {
    expect(cancelUntilCopy("en").done({ activityName: "Monday Vets", until: "Mon 11 Jan", dates: ["Mon 7 Dec", "Mon 14 Dec"], restored: [], resume: "Mon 18 Jan at 21:00" })).toBe(
      "✅ Done: no *Monday Vets* games until Mon 11 Jan.\nCancelled: Mon 7 Dec, Mon 14 Dec.\nGames resume on Mon 18 Jan at 21:00. I've told the players' group.",
    );
    expect(
      cancelUntilCopy("tr").done({ activityName: "Monday Vets", until: "11 Ocak Pazartesi", dates: ["7 Aralık Pazartesi"], restored: [], resume: "18 Ocak Pazartesi 21:00" }),
    ).toBe("✅ Tamam: 11 Ocak Pazartesi tarihine kadar *Monday Vets* maçı yok.\nİptal edilenler: 7 Aralık Pazartesi.\nMaçlar 18 Ocak Pazartesi 21:00 itibarıyla yeniden başlıyor. Oyuncu grubuna haber verdim.");
  });

  it("asks which date when none is clear", () => {
    expect(cancelUntilCopy("en").askDate).toContain("Until which date?");
    expect(cancelUntilCopy("tr").askDate).toContain("Hangi tarihe kadar?");
  });
});
