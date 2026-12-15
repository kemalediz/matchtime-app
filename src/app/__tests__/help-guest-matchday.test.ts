import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { t } from "@/lib/i18n/t";

/**
 * The guests' match-day DM (Kemal, 8 Dec 2026) is described where guests
 * are: the web guides (organiser: partner clubs and the pool; player: a
 * partner club's ask) and the `@Match Time help partners` / `help pool`
 * topics, in English and Turkish (house rule: every feature updates help
 * and guide).
 */
const read = (p: string) =>
  readFileSync(path.resolve(__dirname, p), "utf8").replace(/&apos;/g, "'").replace(/<[^>]+>/g, "").replace(/\{" "\}/g, " ").replace(/\s+/g, " ");
const ADMIN = read("../help/admin/page.tsx");
const PLAYER = read("../help/player/page.tsx");
const DASHES = /[–—]/;

const WHEN_EN = "It goes at 17:00 on match day (the evening before for a game before 18:00), or later if the club has quiet hours then.";
const WHEN_TR = "Hatırlatma maç günü saat 17:00'de (18:00'den önceki maçlarda bir önceki akşam) gider; kulübün o saatte sessiz saatleri varsa daha sonra.";
/** The updates after the reminder (8 Dec 2026): the team sheet, the change DM (T620), the kit reminder, the rating request. */
const MORE_EN_A = " He also gets the team sheet by DM when the teams are made and whenever they change before kickoff, a DM if the kickoff time or the format changes, the kit reminder when your club sends one, and the rating request after the game.";
const MORE_EN_P = " You also get the team sheet by DM when the teams are made and whenever they change before kickoff, a DM if the kickoff time or the format changes, the kit reminder when the club sends one, and the rating request after the game.";
const MORE_TR_A = " Takımlar kurulunca ve maçtan önce her değiştiğinde takım listesini, maçın saati ya da formatı değişirse bunu, kulübünüz gönderiyorsa malzeme hatırlatmasını ve maçtan sonra puanlama isteğini de özelden alır.";
const MORE_TR_P = " Takımlar kurulunca ve maçtan önce her değiştiğinde takım listesini, maçın saati ya da formatı değişirse bunu, kulüp gönderiyorsa malzeme hatırlatmasını ve maçtan sonra puanlama isteğini de özelden alırsın.";

describe("the web guides", () => {
  it("organiser guide: a guest is DMd a reminder with the fee when one is set, at 17:00 or later in quiet hours", () => {
    expect(ADMIN).toContain("MatchTime DMs each guest who is in a reminder with the time, the venue, his team once the teams are out, and the fee, when one is set. " + WHEN_EN + MORE_EN_A);
    expect(ADMIN).toContain("play as guests, and get the same DMs.");
  });
  it("player guide: playing for a partner club, he gets the reminder", () => {
    expect(PLAYER).toContain("MatchTime DMs you a reminder with the time, the venue and the fee, when one is set. " + WHEN_EN + MORE_EN_P);
  });
  it("no em or en dashes in the new lines", () => {
    for (const [text, from] of [[ADMIN, "A guest isn't in your group"], [PLAYER, "Once you're in, you're not"]] as const) {
      const i = text.indexOf(from);
      expect(i).toBeGreaterThan(-1);
      expect(text.slice(i, text.indexOf("after the game.", i) + 15)).not.toMatch(DASHES);
    }
  });
});

describe("the help topics, EN and TR", () => {
  const partners = (lang: "en" | "tr", audience: "admin" | "player") => t(lang).onbHelpPartners({ audience, active: 1, url: "https://x" });
  const pool = (lang: "en" | "tr") => t(lang).onbHelpPool({ audience: "admin", platformOpen: true, clubFlag: true, open: true, url: "https://x", poolLabel: "Player pool" });
  const ADMIN_EN = "A guest isn't in your group, so MatchTime DMs each guest who's in a reminder with the time, the venue and the fee, when one is set. " + WHEN_EN + MORE_EN_A;
  const ADMIN_TR = "Misafir grubunuzda olmadığı için MatchTime, kadrodaki her misafire saati, sahayı ve belirlenmişse ücreti bir hatırlatmayla özelden gönderir. " + WHEN_TR + MORE_TR_A;

  it("EN", () => {
    expect(partners("en", "admin")).toContain(ADMIN_EN);
    expect(partners("en", "player")).toContain("Playing for a partner club? You're not in their group, so MatchTime DMs you a reminder with the time, the venue and the fee, when one is set. " + WHEN_EN + MORE_EN_P);
    expect(pool("en")).toContain(ADMIN_EN);
  });

  it("TR", () => {
    expect(partners("tr", "admin")).toContain(ADMIN_TR);
    expect(partners("tr", "player")).toContain("Bir partner kulüpte mi oynuyorsun? Onların grubunda olmadığın için MatchTime saati, sahayı ve belirlenmişse ücreti sana bir hatırlatmayla özelden gönderir. " + WHEN_TR + MORE_TR_P);
    expect(pool("tr")).toContain(ADMIN_TR);
  });

  it("no dashes, never 'waiting list'", () => {
    for (const s of [partners("en", "admin"), partners("en", "player"), pool("en"), partners("tr", "admin"), partners("tr", "player"), pool("tr")]) {
      expect(s).not.toMatch(DASHES);
      expect(s.toLowerCase()).not.toContain("waiting list");
    }
  });
});
