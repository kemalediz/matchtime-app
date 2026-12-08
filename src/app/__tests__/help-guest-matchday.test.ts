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

describe("the web guides", () => {
  it("organiser guide: a guest is DMd a reminder before the game, at 17:00 on match day", () => {
    expect(ADMIN).toContain("MatchTime DMs each guest who is in a reminder before the game (17:00 on match day, or the evening before for a game before 18:00) with the time, the venue, his team once the teams are out, and the fee.");
    expect(ADMIN).toContain("play as guests, and get the same match-day reminder by DM.");
  });
  it("player guide: playing for a partner club, he gets the reminder", () => {
    expect(PLAYER).toContain("MatchTime DMs you a reminder before the game (17:00 on match day, or the evening before for a game before 18:00) with the time, the venue and the fee.");
  });
  it("no em or en dashes in the new lines", () => {
    for (const [text, from] of [[ADMIN, "A guest isn't in your group"], [PLAYER, "Once you're in, you're not"]] as const) {
      const i = text.indexOf(from);
      expect(i).toBeGreaterThan(-1);
      expect(text.slice(i, text.indexOf("fee.", i) + 4)).not.toMatch(DASHES);
    }
  });
});

describe("the help topics, EN and TR", () => {
  const partners = (lang: "en" | "tr", audience: "admin" | "player") => t(lang).onbHelpPartners({ audience, active: 1, url: "https://x" });
  const pool = (lang: "en" | "tr") => t(lang).onbHelpPool({ audience: "admin", platformOpen: true, clubFlag: true, open: true, url: "https://x", poolLabel: "Player pool" });

  it("EN", () => {
    expect(partners("en", "admin")).toContain("A guest isn't in your group, so MatchTime DMs each guest who's in a reminder before the game with the time, the venue and the fee.");
    expect(partners("en", "player")).toContain("Playing for a partner club? You're not in their group, so before the game MatchTime DMs you a reminder with the time, the venue and the fee.");
    expect(pool("en")).toContain("A guest isn't in your group, so MatchTime DMs each guest who's in a reminder before the game with the time, the venue and the fee.");
  });

  it("TR", () => {
    expect(partners("tr", "admin")).toContain("Misafir grubunuzda olmadığı için MatchTime, kadrodaki her misafire maçtan önce saati, sahayı ve ücreti özelden gönderir.");
    expect(partners("tr", "player")).toContain("Bir partner kulüpte mi oynuyorsun? Onların grubunda olmadığın için MatchTime maçtan önce saati, sahayı ve ücreti sana özelden gönderir.");
    expect(pool("tr")).toContain("Misafir grubunuzda olmadığı için MatchTime, kadrodaki her misafire maçtan önce saati, sahayı ve ücreti özelden gönderir.");
  });

  it("no dashes, never 'waiting list'", () => {
    for (const s of [partners("en", "admin"), partners("en", "player"), pool("en"), partners("tr", "admin"), partners("tr", "player"), pool("tr")]) {
      expect(s).not.toMatch(DASHES);
      expect(s.toLowerCase()).not.toContain("waiting list");
    }
  });
});
