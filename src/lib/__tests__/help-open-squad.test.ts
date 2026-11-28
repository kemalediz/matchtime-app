/**
 * "@Match Time help availability" and "help teams" in a club with NO SQUAD
 * LIMIT (2026-11-17, open-squad.ts): everyone who says In plays, no bench,
 * no number a side, and MatchTime asks for players only below the minimum.
 * An organiser also hears how to put a limit back by tagging. No database,
 * no model.
 */
import { describe, expect, it } from "vitest";
import { buildHelpReply, helpFeaturesFrom, type HelpFeatures } from "@/lib/onboarding-conversation";
import { t } from "@/lib/i18n/t";

const BASE: HelpFeatures = {
  attendance: true,
  teamBalancing: true,
  momVoting: true,
  playerRating: true,
  statsQa: true,
  reminders: true,
  bench: true,
  paymentTracking: false,
  paymentCollection: false,
};
const OPEN: HelpFeatures = { ...BASE, openSquad: true };
const DASH = /[–—]/;

describe("help availability, no squad limit", () => {
  it("weekly: everyone who says In plays, no bench, and the chase is below the minimum only", () => {
    const text = buildHelpReply("availability", OPEN, "en");
    expect(text).toContain("There's no squad limit and no bench: everyone who says *In* plays.");
    expect(text).toContain("I only ask for more players by myself while there are fewer than the minimum to play. An organiser can ask me to find more at any time.");
    expect(text).not.toContain("extra players go on the *bench*");
    expect(text).not.toMatch(DASH);
  });

  it("monthly (the Vets): the month's regulars, then pay as you go plays by saying In", () => {
    const text = buildHelpReply("availability", { ...OPEN, monthly: true }, "en");
    expect(text).toContain("This group plays as a monthly squad.");
    expect(text).toContain("Pay as you go? Say *In* to play that game");
    expect(text).not.toContain("take an open place");
  });

  it("Turkish", () => {
    const text = buildHelpReply("availability", OPEN, "tr");
    expect(text).toContain("Kadro sınırı ve yedek yok: *varım* yazan herkes oynar.");
    expect(text).toContain("Kendiliğimden yalnızca oynamak için gereken en az sayının altındayken oyuncu ararım. Bir organizatör ne zaman isterse daha fazla oyuncu bulmamı isteyebilir.");
    expect(text).not.toMatch(DASH);
  });

  it("an organiser hears how to put a limit back by tagging", () => {
    const text = buildHelpReply("availability", OPEN, "en", { audience: "admin" });
    expect(text).toContain("*@Match Time put the limit and the bench back*");
  });
});

describe("the friend link lines, no squad limit (review of #623)", () => {
  it("never say \"on the bench if it's full\", in either topic or language", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const topic of ["availability", "friend"] as const) {
        const text = buildHelpReply(topic, OPEN, lang);
        expect(text, `${topic} ${lang}`).not.toContain("on the bench if it's full");
        expect(text, `${topic} ${lang}`).not.toContain("kadro doluysa yedeğe");
      }
    }
    expect(buildHelpReply("availability", BASE, "en")).toContain("(on the bench if it's full)");
  });
});

describe("the organisers' \"help players\" for a monthly open squad (review of #623)", () => {
  it("no open place, no bench, in either language", () => {
    const en = t("en").hq_help_players_monthly({ attendance: true, pool: true, openSquad: true });
    expect(en).toContain("🙋 Pay as you go: a player says *In* in the players' group to play, and pays for that game only.");
    expect(en).toContain("which puts them in the game.");
    expect(en).toContain("🌍 Want more players, even above the minimum? Ask nearby players from the MatchTime player pool from the match page.");
    expect(en).not.toMatch(/open place|bench|still open/);
    const tr = t("tr").hq_help_players_monthly({ attendance: true, pool: true, openSquad: true });
    expect(tr).toContain("🌍 En az sayının üstünde bile daha fazla oyuncu mu istiyorsunuz? Maç sayfasından yakındaki MatchTime oyuncu havuzu oyuncularına sorun.");
    expect(tr).not.toMatch(/boş|yedeğe/);
  });
});

describe("help teams, no squad limit", () => {
  it("the teams are whoever is in, split evenly, in both languages", () => {
    expect(buildHelpReply("teams", OPEN, "en")).toContain("the teams are whoever is in, split into two even sides (15 players is 8 against 7).");
    expect(buildHelpReply("teams", OPEN, "tr")).toContain("takımlar gelenler arasında iki eşit tarafa bölünür (15 oyuncu 8'e 7).");
  });
});

describe("helpFeaturesFrom", () => {
  it("carries the club's open squad; absent is off", () => {
    const f = { ...BASE, paymentCollection: false, listAnnouncer: null, benchPickMode: null, squadMode: "monthly" };
    expect(helpFeaturesFrom({ ...f, openSquad: true }).openSquad).toBe(true);
    expect(helpFeaturesFrom(f).openSquad).toBeUndefined();
  });
});
