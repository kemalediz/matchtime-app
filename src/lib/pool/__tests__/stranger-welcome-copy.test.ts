/**
 * The stranger's welcome, in English and Turkish (Kemal, 14 Dec 2026, T606
 * part B). Facts only: what the free player list is, how it works (his
 * area and the days he plays; MatchTime messages him when a game near him
 * needs a player) and the join link. House rules: no em or en dash, no
 * "waiting list", no price, no "first game free" (a Sutton-only fact), no
 * phone number, no name, no time-of-day greeting, at most one emoji,
 * Turkish never equal to English.
 */
import { describe, expect, it } from "vitest";
import { POOL_STRANGER_TABLES } from "../../i18n/pool-stranger";
import { strangerWelcomeText } from "../stranger-welcome-rules";

const LINK = "https://matchtime.ai/play?src=dm";
const EMOJI = /\p{Extended_Pictographic}/gu;

describe("the welcome text", () => {
  for (const lang of ["en", "tr"] as const) {
    const text = strangerWelcomeText(lang, LINK);

    it(`${lang}: carries the join link, once`, () => {
      expect(text.split(LINK)).toHaveLength(2);
    });

    it(`${lang}: no em or en dash`, () => {
      expect(text).not.toMatch(/[–—]/);
    });

    it(`${lang}: no waiting list, no price, no free first game, no phone number`, () => {
      expect(text).not.toMatch(/waiting list|bekleme listesi/i);
      expect(text).not.toMatch(/[£$€₺]|\bprice\b|\bfiyat|\bücret(?!siz)/i);
      expect(text).not.toMatch(/first game|ilk maç/i);
      expect(text).not.toMatch(/\+?\d[\d\s]{8,}\d/);
    });

    it(`${lang}: no time-of-day greeting`, () => {
      expect(text).not.toMatch(/good (morning|afternoon|evening|night)|günaydın|iyi akşamlar|iyi geceler|tünaydın/i);
    });

    it(`${lang}: at most one emoji`, () => {
      expect((text.match(EMOJI) ?? []).length).toBeLessThanOrEqual(1);
    });

    it(`${lang}: short`, () => {
      expect(text.length).toBeLessThan(500);
    });
  }

  it("says what the list is and how it works", () => {
    const en = strangerWelcomeText("en", LINK);
    expect(en).toMatch(/free/i);
    expect(en).toMatch(/player list/i);
    expect(en).toMatch(/area/i);
    expect(en).toMatch(/days you play/i);
    expect(en).toMatch(/needs a player/i);
    const tr = strangerWelcomeText("tr", LINK);
    expect(tr).toMatch(/ücretsiz/i);
    expect(tr).toMatch(/oyuncu listesi/i);
    expect(tr).toMatch(/bölge/i);
    expect(tr).toMatch(/gün/i);
  });

  it("Turkish is never the English", () => {
    expect(strangerWelcomeText("tr", LINK)).not.toBe(strangerWelcomeText("en", LINK));
    for (const key of Object.keys(POOL_STRANGER_TABLES.en) as Array<keyof typeof POOL_STRANGER_TABLES.en>) {
      expect(POOL_STRANGER_TABLES.tr[key], key).not.toEqual(POOL_STRANGER_TABLES.en[key]);
    }
  });

  it("an unknown language is English", () => {
    expect(strangerWelcomeText("de" as never, LINK)).toBe(strangerWelcomeText("en", LINK));
  });
});
