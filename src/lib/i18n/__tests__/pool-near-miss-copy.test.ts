/**
 * The further wave's words (Kemal, 8 Dec 2026): both languages, the house
 * rules, the line on top of a further offer (and only a further one), and
 * the match page's count.
 */
import { describe, expect, it } from "vitest";
import { londonDateTimeToUtc } from "../../london-time";
import { poolOfferLines, poolOfferText, poolReplyFactsText, type PoolOfferFacts } from "../../pool/offer-copy";
import { POOL_NEAR_MISS_MAX_MILES } from "../../pool/near-miss";
import { poolNearMissEn } from "../pool-near-miss.en";
import { POOL_NEAR_MISS_TABLES, nearMissCopy, panelAskedLine } from "../pool-near-miss";
import { poolCopy } from "../pool-offer";

const KICKOFF = londonDateTimeToUtc("2026-12-09", "20:00");
const FACTS: PoolOfferFacts = {
  club: "Sutton FC",
  places: 4,
  sport: "football",
  format: 7,
  kickoff: KICKOFF,
  durationMins: 60,
  venueName: "Goals North Cheam",
  address: "Cheam Common Rd, Worcester Park KT4 8RH",
  mapUrl: null,
  distanceMiles: 11.7,
  playStyle: null,
  members: 0,
  gamesLast8Weeks: 0,
  fee: null,
};
const LINKS = { tapLink: "https://matchtime.ai/play/offer/abc.def", manageLink: "https://matchtime.ai/r/x1" };
const KEYS = Object.keys(poolNearMissEn) as Array<keyof typeof poolNearMissEn>;

/** Every string of a table, rendered with sample values. */
function rendered(lang: "en" | "tr"): string[] {
  const c = POOL_NEAR_MISS_TABLES[lang];
  return [
    c.offer_further({ miles: "11.7", one: false, limit: "3", limitOne: false }),
    c.offer_further({ miles: "1", one: true, limit: "1", limitOne: true }),
    c.panel_asked_further({ nearby: 2, further: 3, declined: 1 }),
    c.panel_asked_further({ nearby: 0, further: 1, declined: 0 }),
    c.help_player({ max: POOL_NEAR_MISS_MAX_MILES }),
    c.help_admin({ max: POOL_NEAR_MISS_MAX_MILES }),
  ];
}

describe("pool near-miss copy", () => {
  it("every key in every table", () => {
    for (const table of Object.values(POOL_NEAR_MISS_TABLES)) expect(Object.keys(table).sort()).toEqual([...KEYS].sort());
  });

  it("house rules: no em or en dash, no slash, no waiting list; Turkish never the English", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const s of rendered(lang)) {
        expect(s).not.toMatch(/[–—]/);
        expect(s.replace(/https?:\/\/\S+/g, "")).not.toMatch(/\//);
        expect(s).not.toMatch(/waiting list|bekleme listesi/i);
      }
    }
    const en = rendered("en");
    rendered("tr").forEach((s, i) => expect(s).not.toBe(en[i]));
  });

  it("anything unknown is English", () => {
    expect(nearMissCopy("de")).toBe(poolNearMissEn);
    expect(nearMissCopy("TR")).toBe(POOL_NEAR_MISS_TABLES.tr);
  });

  it("the match page: nearby and further apart, and further alone", () => {
    expect(nearMissCopy("en").panel_asked_further({ nearby: 2, further: 3, declined: 1 })).toBe("Asked 2 nearby players and 3 a little further, 1 said no.");
    expect(nearMissCopy("en").panel_asked_further({ nearby: 1, further: 1, declined: 0 })).toBe("Asked 1 nearby player and 1 a little further.");
    expect(nearMissCopy("en").panel_asked_further({ nearby: 0, further: 2, declined: 0 })).toBe("Asked 2 players a little further away.");
    expect(nearMissCopy("tr").panel_asked_further({ nearby: 2, further: 3, declined: 1 })).toBe(
      "Yakındaki 2 oyuncuya ve biraz daha uzaktaki 3 oyuncuya soruldu, 1 kişi hayır dedi.",
    );
  });
});

describe("panelAskedLine: the usual line, or nearby and further apart", () => {
  it("none further: exactly the usual line", () => {
    expect(panelAskedLine("en", { asked: 3, askedFurther: 0, declined: 1 })).toBe(poolCopy("en").panel_asked({ asked: 3, declined: 1 }));
    expect(panelAskedLine("tr", { asked: 2, declined: 0 })).toBe(poolCopy("tr").panel_asked({ asked: 2, declined: 0 }));
  });
  it("some further: 2 nearby, 3 a little further", () => {
    expect(panelAskedLine("en", { asked: 5, askedFurther: 3, declined: 0 })).toBe("Asked 2 nearby players and 3 a little further.");
  });
});

describe("the further offer DM: how far and his own limit on top, then the usual offer", () => {
  it("EN, the 7 Dec case: the distance is said once, in the line on top (review 6)", () => {
    const text = poolOfferText("en", { ...FACTS, limitMiles: 3 }, LINKS);
    const usual = poolOfferText("en", FACTS, LINKS);
    expect(usual).toContain("📍 *Goals North Cheam*, Cheam Common Rd, Worcester Park KT4 8RH. 11.7 miles from you");
    expect(text).toBe(
      `📏 This game is 11.7 miles away, further than your 3 miles. Want it anyway?\n\n${usual.replace(". 11.7 miles from you", "")}`,
    );
    expect(text.match(/11\.7/g)).toHaveLength(1);
  });

  it("TR", () => {
    const text = poolOfferText("tr", { ...FACTS, limitMiles: 3 }, LINKS);
    expect(text.split("\n\n")[0]).toBe("📏 Bu maç 11,7 mil uzaklıkta, senin 3 millik sınırından daha uzak. Yine de ister misin?");
    expect(text.match(/11,7/g)).toHaveLength(1);
    expect(text).not.toContain("sana 11,7 mil");
  });

  it("the offer page and the facts reply say it too, with the distance once", () => {
    const lines = poolOfferLines("en", { ...FACTS, limitMiles: 3 });
    expect(lines[0]).toBe("📏 This game is 11.7 miles away, further than your 3 miles. Want it anyway?");
    expect(lines.join("\n").match(/11\.7/g)).toHaveLength(1);
    const reply = poolReplyFactsText("tr", { ...FACTS, limitMiles: 3 }, { state: "open", ...LINKS });
    expect(reply).toContain("📏 Bu maç 11,7 mil uzaklıkta, senin 3 millik sınırından daha uzak.");
    expect(reply.match(/11,7/g)).toHaveLength(1);
    // A normal offer's page keeps its distance line.
    expect(poolOfferLines("en", FACTS).join("\n")).toContain("11.7 miles from you");
  });

  it("one mile reads as one mile", () => {
    expect(poolOfferText("en", { ...FACTS, distanceMiles: 1.04, limitMiles: 1 }, LINKS)).toMatch(/^📏 This game is 1 mile away, further than your 1 mile\./);
  });

  it("a normal offer has no such line", () => {
    for (const limitMiles of [undefined, null]) expect(poolOfferText("en", { ...FACTS, limitMiles }, LINKS)).not.toContain("📏");
  });

  it("no distance known: no such line (never a guess)", () => {
    expect(poolOfferText("en", { ...FACTS, distanceMiles: null, limitMiles: 3 }, LINKS)).not.toContain("📏");
  });

  it("never his home location: only the two distances", () => {
    const line = poolOfferText("en", { ...FACTS, limitMiles: 3 }, LINKS).split("\n\n")[0];
    expect(line).not.toMatch(/postcode|area|SM\d|KT\d/i);
  });
});
