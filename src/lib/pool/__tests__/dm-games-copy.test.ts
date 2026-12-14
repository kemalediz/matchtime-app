/**
 * A player-list member's own DM, answered (Kemal, 14 Dec 2026, T606): the
 * four replies of the approved mock-ups, in English and Turkish. Facts in,
 * text out. House rules: no em or en dash, "bench" never "waiting list",
 * no price (only Sutton's automatic first game free), no organiser or
 * member name, no phone number, Turkish never equal to English.
 */
import { describe, expect, it } from "vitest";
import { londonDateTimeToUtc } from "../../london-time";
import { POOL_DM_REPLY_TABLES } from "../../i18n/pool-dm-reply";
import {
  poolDmAskedClubText,
  poolDmClubNoText,
  poolDmClubYesText,
  poolOrganiserAskText,
  poolDmCantHelpText,
  poolDmFurtherText,
  poolDmGamesText,
  poolDmNothingText,
  postcodeOf,
  type DmGameFacts,
} from "../dm-games-copy";
import type { DetailsSummary } from "../details-rules";

const KICKOFF = londonDateTimeToUtc("2026-12-15", "21:30");
const MANAGE = "https://matchtime.ai/r/x8Tq4";
const SUTTON: DmGameFacts = {
  club: "Sutton Football Club",
  sport: "football",
  format: 7,
  kickoff: KICKOFF,
  venueName: "Goals North Cheam",
  address: "Cheam Common Rd, Sutton SM3 9BY, UK",
  distanceMiles: 1.3,
  places: 4,
  firstGameFree: true,
  tapLink: "https://matchtime.ai/r/k7Qm2",
};
const OTHER: DmGameFacts = { ...SUTTON, club: "FNF", firstGameFree: false, kickoff: londonDateTimeToUtc("2026-12-17", "20:00"), tapLink: "https://matchtime.ai/r/other", places: 1 };
const SUMMARY: DetailsSummary = {
  days: [
    { day: 1, any: false, ranges: [{ from: "20:00", to: "24:00" }] },
    { day: 2, any: false, ranges: [{ from: "20:00", to: "24:00" }] },
  ],
  formats: [5, 7],
  maxMiles: 1,
};

const ALL = (lang: "en" | "tr") => [
  poolDmFurtherText(lang, { ...SUTTON, limitMiles: 1 }, MANAGE),
  poolDmGamesText(lang, [SUTTON], MANAGE),
  poolDmGamesText(lang, [SUTTON, OTHER], MANAGE),
  poolDmNothingText(lang, { area: "SM1", summary: SUMMARY, manageLink: MANAGE }),
  poolDmCantHelpText(lang, MANAGE),
];

describe("screen 1: the nearest game, a little beyond his limit", () => {
  const text = poolDmFurtherText("en", { ...SUTTON, limitMiles: 1 }, MANAGE);
  it("names the club, the format, the day and time, the venue and postcode, the places", () => {
    expect(text).toContain("*Sutton Football Club*'s 7-a-side on *Tue 15 Dec, 21:30* at *Goals North Cheam*, SM3 9BY. They need 4 players.");
  });
  it("says how far, beyond his own limit (the further offer's own line)", () => {
    expect(text).toContain("📏 This game is 1.3 miles away, further than your 1 mile.");
  });
  it("first game free, for a club that gives it", () => {
    expect(text).toContain("First game free for new players");
    expect(poolDmFurtherText("en", { ...SUTTON, firstGameFree: false, limitMiles: 1 }, MANAGE)).not.toContain("free");
  });
  it("reply YES or tap, and the usual footer with his link", () => {
    expect(text).toContain("Reply *YES* and I'll book you in, or tap: https://matchtime.ai/r/k7Qm2");
    expect(text.trim().endsWith(MANAGE)).toBe(true);
  });
});

describe("screen 2: open games within his own distance", () => {
  it("one game: the card, then YES or tap", () => {
    const text = poolDmGamesText("en", [SUTTON], MANAGE);
    expect(text).toMatch(/^Here's the next game near you that needs players:/);
    expect(text).toContain("⚽ *Sutton Football Club*, 7-a-side, *Tue 15 Dec, 21:30*");
    expect(text).toContain("📍 *Goals North Cheam*, SM3 9BY. 1.3 miles from you");
    expect(text).toContain("🙋 4 places open. First game free for new players");
    expect(text).toContain("Reply *YES* to take a place, or tap: https://matchtime.ai/r/k7Qm2");
    expect(text.trim().endsWith(MANAGE)).toBe(true);
  });
  it("two or three: numbered, each with its own link, and reply with the number", () => {
    const text = poolDmGamesText("en", [SUTTON, OTHER], MANAGE);
    expect(text).toMatch(/^Here are the next 2 games near you that need players:/);
    expect(text).toContain("1. ⚽ *Sutton Football Club*");
    expect(text).toContain("2. ⚽ *FNF*");
    expect(text).toContain("Tap: https://matchtime.ai/r/k7Qm2");
    expect(text).toContain("Tap: https://matchtime.ai/r/other");
    expect(text).toContain("🙋 1 place open");
    expect(text).toContain("Reply with the number to take a place, or tap its link.");
    // First game free only on Sutton's line.
    expect(text.match(/First game free/g)).toHaveLength(1);
  });
});

describe("screen 3: nothing open near him", () => {
  const text = poolDmNothingText("en", { area: "SM1", summary: SUMMARY, manageLink: MANAGE });
  it("says so, his saved settings, the promise, and the link to travel further", () => {
    expect(text).toContain("Nothing near you needs players right now.");
    expect(text).toContain("Your settings: around *SM1*, up to 1 mile, Monday from 20:00 and Tuesday from 20:00, 5 and 7-a-side.");
    expect(text).toContain("I'll message you as soon as a club near you needs a player.");
    expect(text).toContain(`Happy to travel further? Change it here: ${MANAGE}`);
  });
  it("any format, no area: still a sentence", () => {
    const t = poolDmNothingText("en", { area: null, summary: { ...SUMMARY, formats: [] }, manageLink: MANAGE });
    expect(t).toContain("Your settings: up to 1 mile, Monday from 20:00 and Tuesday from 20:00, any format.");
  });
});

describe("screen 4: a question MatchTime can't answer", () => {
  it("what it does, the prompt, his link", () => {
    const text = poolDmCantHelpText("en", MANAGE);
    expect(text).toContain("Sorry, I can't help with that one here.");
    expect(text).toContain(`"when's the next game?"`);
    expect(text).toContain(`Your details: ${MANAGE}`);
  });
});

describe("postcodeOf", () => {
  it("the full UK postcode from an address, or null", () => {
    expect(postcodeOf("Cheam Common Rd, Worcester Park KT4 8RH, UK")).toBe("KT4 8RH");
    expect(postcodeOf("London sw19 1aa")).toBe("SW19 1AA");
    expect(postcodeOf("Goals North Cheam")).toBeNull();
    expect(postcodeOf(null)).toBeNull();
  });
  it("no postcode: the venue name alone", () => {
    expect(poolDmGamesText("en", [{ ...SUTTON, address: null }], MANAGE)).toContain("📍 *Goals North Cheam*. 1.3 miles from you");
  });
});

describe("house rules, both languages", () => {
  it("no em or en dash, no waiting list, no price, no phone number", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const text of ALL(lang)) {
        expect(text).not.toMatch(/[—–]/);
        expect(text.toLowerCase()).not.toMatch(/waiting list|bekleme listesi/);
        expect(text).not.toMatch(/£|\bfee\b|ücreti/);
        expect(text).not.toMatch(/\+?44\s?7\d{3}/);
      }
    }
  });
  it("Turkish: every line its own, and the screens differ from English", () => {
    const en = POOL_DM_REPLY_TABLES.en;
    const tr = POOL_DM_REPLY_TABLES.tr;
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    const enAll = ALL("en");
    ALL("tr").forEach((t, i) => expect(t).not.toBe(enAll[i]));
    expect(ALL("tr")[0]).toContain("*Goals North Cheam*, SM3 9BY");
    expect(ALL("tr")[0]).toContain("ilk maç ücretsiz");
  });
});

describe("a game whose club has not asked the player list (Kemal, 14 Dec 10:58)", () => {
  it("to him: the game, and that the organiser is asked first; no link to take it yet", () => {
    const text = poolDmAskedClubText("en", SUTTON, MANAGE);
    expect(text).toContain("⚽ *Sutton Football Club*, 7-a-side, *Tue 15 Dec, 21:30*");
    expect(text).toContain("I've asked the organiser if you can have a place. I'll let you know.");
    expect(text).not.toContain(SUTTON.tapLink);
    expect(text).not.toMatch(/Reply \*YES\*/);
    const further = poolDmAskedClubText("en", { ...SUTTON, limitMiles: 1 }, MANAGE);
    expect(further).toContain("further than your 1 mile");
  });
  it("to him, yes: the real offer under the good news", () => {
    const text = poolDmClubYesText("en", SUTTON, MANAGE);
    expect(text).toMatch(/^✅ Good news: the organiser said yes\.\nHere's the next game near you/);
    expect(text).toContain("Reply *YES* to take a place, or tap: https://matchtime.ai/r/k7Qm2");
  });
  it("to him, no or no answer: kind, the club and day, no person named", () => {
    const text = poolDmClubNoText("en", { club: "Sutton Football Club", kickoff: KICKOFF, manageLink: MANAGE });
    expect(text).toContain("Sorry, the place in Sutton Football Club's game on Tue 15 Dec, 21:30 isn't available this time.");
    expect(text).not.toMatch(/organiser (said|declined)/i);
  });
  it("to the organisers: first name, distance, formats, the link; never a number", () => {
    const text = poolOrganiserAskText("en", { name: "Adam", kickoff: KICKOFF, distanceMiles: 1.3, formats: [5, 7], link: "https://matchtime.ai/r/ans" });
    expect(text).toBe(
      "🙋 Adam from the MatchTime player list would like to play in your game on Tue 15 Dec, 21:30. Their area is about 1.3 miles from the venue, and they play 5 and 7-a-side. You haven't asked the player list for this game, so I'm checking with you first: happy to offer Adam one of your open places? Tap to answer: https://matchtime.ai/r/ans",
    );
    expect(poolOrganiserAskText("en", { name: "Adam", kickoff: KICKOFF, distanceMiles: 1, formats: [], link: "x" })).toContain("about 1 mile from the venue, and they play any format");
  });
  it("house rules hold in both languages, and Turkish differs", () => {
    for (const lang of ["en", "tr"] as const) {
      const all = [
        poolDmAskedClubText(lang, SUTTON, MANAGE),
        poolDmClubYesText(lang, SUTTON, MANAGE),
        poolDmClubNoText(lang, { club: "Sutton Football Club", kickoff: KICKOFF, manageLink: MANAGE }),
        poolOrganiserAskText(lang, { name: "Adam", kickoff: KICKOFF, distanceMiles: 1.3, formats: [5, 7], link: "x" }),
      ];
      for (const t of all) {
        expect(t).not.toMatch(/[—–]/);
        expect(t.toLowerCase()).not.toMatch(/waiting list|bekleme listesi/);
        expect(t).not.toMatch(/£|\+?44\s?7\d{3}/);
      }
    }
    expect(poolOrganiserAskText("tr", { name: "Adam", kickoff: KICKOFF, distanceMiles: 1.3, formats: [5, 7], link: "x" })).toContain("1,3 mil");
  });
});
