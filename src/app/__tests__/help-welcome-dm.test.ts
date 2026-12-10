import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildHqTopicLines } from "@/lib/admin-group-help";
import { en } from "@/lib/i18n/strings.en";
import { tr } from "@/lib/i18n/strings.tr";

/**
 * The new player welcome DM (Kemal, approved 10 Dec 2026) is explained
 * where organisers and players look: both web guides, and "help players"
 * in the admin group, weekly and monthly, in English and Turkish.
 */
const read = (p: string) => readFileSync(path.resolve(__dirname, p), "utf8");
const paragraph = (src: string) => {
  const at = src.indexOf('data-testid="guide-welcome-dm"');
  return src.slice(at, src.indexOf("</p>", at));
};

describe("web guides: the welcome DM", () => {
  it("organiser guide: what it says, once, who doesn't get it, the night hold", () => {
    const p = paragraph(read("../help/admin/page.tsx"));
    expect(p).toMatch(/line for each feature you have switched on/);
    expect(p).toMatch(/once per club/);
    expect(p).toMatch(/coming back after\s+leaving, and organisers, don&apos;t get it/);
    expect(p).toMatch(/22:00 and 08:00\s+waits until 08:00/);
    expect(p).not.toMatch(/[–—]/);
    expect(p).not.toMatch(/waiting list/i);
  });

  it("player guide: once per club, only what the club has on, the night hold", () => {
    const p = paragraph(read("../help/player/page.tsx"));
    expect(p).toMatch(/once per club/);
    expect(p).toMatch(/only mentions\s+what your club has switched on/);
    expect(p).toMatch(/arrives at 08:00/);
    expect(p).not.toMatch(/[–—]/);
  });
});

describe("HQ help players: the welcome DM", () => {
  const gates = { squad: true, graphics: true, picks: false, paid: false };
  it("weekly topic, English and Turkish", () => {
    expect(buildHqTopicLines("players", { lang: "en", ...gates })).toContain("👋 Someone who joins the players' group for the first time gets one DM from me");
    expect(buildHqTopicLines("players", { lang: "tr", ...gates })).toContain("👋 Oyuncu grubuna ilk kez katılan herkese");
  });

  it("monthly topic, English and Turkish", () => {
    expect(en.hq_help_players_monthly({ attendance: true, pool: false })).toContain("👋 Someone who joins the players' group for the first time");
    expect(tr.hq_help_players_monthly({ attendance: true, pool: false })).toContain("👋 Oyuncu grubuna ilk kez katılan herkese");
  });

  it("a club without a squad keeps an empty players topic", () => {
    expect(buildHqTopicLines("players", { lang: "en", ...gates, squad: false })).toBe("");
  });
});
