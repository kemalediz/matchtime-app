/**
 * The pool's DMs (slice L2): composed from the string tables with the
 * limits read from rules.ts, never typed into a sentence, in English and
 * Turkish, each with the links it must carry.
 */
import { describe, expect, it } from "vitest";
import { POOL_CAPS } from "../rules";
import { poolAlreadyText, poolCodeReplyText, poolFirstName, poolWelcomeText } from "../copy";

const LINK = "https://matchtime.test/r/abc123";

const PRIVACY = /https?:\/\/\S+\/privacy/;

describe("the welcome: three short lines (Kemal, 18 Dec 2026)", () => {
  const privacyOf = (s: string) => s.match(PRIVACY)![0];

  it("with his name and the question: exactly three lines, his days in the first (EN)", () => {
    const s = poolWelcomeText("en", { displayName: "Sazci Kaya", earlyList: false, manageLink: LINK, askDays: [3] });
    expect(s.split("\n")).toEqual([
      `✅ Thanks Sazci, you're in the MatchTime player pool: when a club near you needs a player on Wednesday, I'll message you here (at most ${POOL_CAPS.perPlayerPerWeek} a week).`,
      'Quick one: what time can you play, which formats (5, 7, 8, 9 or 11-a-side) and how far will you travel? e.g. "after 7pm, 5 or 7-a-side, 5 miles". No reply is fine too.',
      `Change, pause or delete your details: ${LINK} · Privacy: ${privacyOf(s)}`,
    ]);
  });

  it("with his name and the question, in Turkish", () => {
    const s = poolWelcomeText("tr", { displayName: "Sazci Kaya", earlyList: false, manageLink: LINK, askDays: [3] });
    expect(s.split("\n")).toEqual([
      `✅ Teşekkürler Sazci, MatchTime oyuncu havuzuna katıldın: yakınındaki bir kulübün Çarşamba günü oyuncuya ihtiyacı olduğunda sana buradan yazacağım (haftada en fazla ${POOL_CAPS.perPlayerPerWeek} kez).`,
      'Kısa bir soru: hangi saatlerde oynayabilirsin, hangi formatlarda oynuyorsun (5, 7, 8, 9 ya da 11 kişilik) ve maç için ne kadar uzağa gidersin? Örneğin "akşam 7\'den sonra, 5 ya da 7 kişilik, 5 mil". Cevap vermesen de olur.',
      `Bilgilerini değiştir, duraklat ya da sil: ${LINK} · Gizlilik: ${privacyOf(s)}`,
    ]);
  });

  it("several days read as a choice, Monday first", () => {
    expect(poolWelcomeText("en", { displayName: "Ali", earlyList: false, manageLink: LINK, askDays: [6, 2, 4] })).toContain(
      "needs a player on Tuesday, Thursday or Saturday, I'll message you here",
    );
    expect(poolWelcomeText("tr", { displayName: "Ali", earlyList: false, manageLink: LINK, askDays: [6, 2] })).toContain(
      "kulübün Salı ya da Cumartesi günü oyuncuya ihtiyacı olduğunda",
    );
  });

  it("no name: it starts with what he joined", () => {
    expect(poolWelcomeText("en", { displayName: "", earlyList: false, manageLink: LINK, askDays: [3] })).toMatch(
      /^✅ You're in the MatchTime player pool: when a club near you needs a player on Wednesday, /,
    );
    expect(poolWelcomeText("tr", { displayName: " ", earlyList: false, manageLink: LINK, askDays: [3] })).toMatch(
      /^✅ MatchTime oyuncu havuzuna katıldın: yakınındaki bir kulübün Çarşamba günü /,
    );
  });

  it("nothing to ask: two lines, no days, no question", () => {
    const en = poolWelcomeText("en", { displayName: "Ali Kaya", earlyList: false, manageLink: LINK });
    expect(en.split("\n")).toEqual([
      `✅ Thanks Ali, you're in the MatchTime player pool: when a club near you needs a player, I'll message you here (at most ${POOL_CAPS.perPlayerPerWeek} a week).`,
      `Change, pause or delete your details: ${LINK} · Privacy: ${privacyOf(en)}`,
    ]);
    const tr = poolWelcomeText("tr", { displayName: "Ali Kaya", earlyList: false, manageLink: LINK, askDays: null });
    expect(tr.split("\n")).toEqual([
      `✅ Teşekkürler Ali, MatchTime oyuncu havuzuna katıldın: yakınındaki bir kulübün oyuncuya ihtiyacı olduğunda sana buradan yazacağım (haftada en fazla ${POOL_CAPS.perPlayerPerWeek} kez).`,
      `Bilgilerini değiştir, duraklat ya da sil: ${LINK} · Gizlilik: ${privacyOf(tr)}`,
    ]);
  });

  it("the early sign-up list: not open yet, the same question, no pause in the links line, never 'waiting list'", () => {
    const en = poolWelcomeText("en", { displayName: "Sazci", earlyList: true, manageLink: LINK, askDays: [3] });
    expect(en.split("\n")).toEqual([
      `✅ Thanks Sazci, you're on the early sign-up list for the MatchTime player pool: it's not open near you yet, so I won't message you about games until it is (then at most ${POOL_CAPS.perPlayerPerWeek} a week).`,
      'Quick one: what time can you play, which formats (5, 7, 8, 9 or 11-a-side) and how far will you travel? e.g. "after 7pm, 5 or 7-a-side, 5 miles". No reply is fine too.',
      `Change or delete your details: ${LINK} · Privacy: ${privacyOf(en)}`,
    ]);
    const tr = poolWelcomeText("tr", { displayName: "Sazci", earlyList: true, manageLink: LINK, askDays: [3] });
    expect(tr.split("\n")).toEqual([
      `✅ Teşekkürler Sazci, MatchTime oyuncu havuzunun erken kayıt listesine katıldın: havuz henüz senin bölgende açık değil, açılana kadar sana maç için yazmayacağım (sonra haftada en fazla ${POOL_CAPS.perPlayerPerWeek} kez).`,
      'Kısa bir soru: hangi saatlerde oynayabilirsin, hangi formatlarda oynuyorsun (5, 7, 8, 9 ya da 11 kişilik) ve maç için ne kadar uzağa gidersin? Örneğin "akşam 7\'den sonra, 5 ya da 7 kişilik, 5 mil". Cevap vermesen de olur.',
      `Bilgilerini değiştir ya da sil: ${LINK} · Gizlilik: ${privacyOf(tr)}`,
    ]);
    expect(poolWelcomeText("en", { displayName: "", earlyList: true, manageLink: LINK })).toMatch(/^✅ You're on the early sign-up list/);
    expect(poolWelcomeText("tr", { displayName: "", earlyList: true, manageLink: LINK })).toMatch(/^✅ MatchTime oyuncu havuzunun erken kayıt listesine/);
    for (const s of [en, tr]) expect(s).not.toMatch(/waiting list|bekleme listesi/i);
  });

  it("no Stay safe line any more, no night hold, no identity claim, no dashes", () => {
    for (const lang of ["en", "tr"] as const) {
      for (const earlyList of [true, false]) {
        for (const askDays of [null, [2, 6]]) {
          const s = poolWelcomeText(lang, { displayName: "Ali", earlyList, manageLink: LINK, askDays });
          expect(s).not.toMatch(/Stay safe|Güvende kal|public venues|halka açık/);
          expect(s).not.toMatch(/never between|arasında asla|21:30|08:30/);
          expect(s).not.toMatch(/verif|check(ed)? (every|each|all)/i);
          expect(s).not.toMatch(/[—–]/);
          expect(s).not.toContain("\n\n");
          expect(s).toContain(LINK);
          expect(s).toMatch(/\/privacy$/);
        }
      }
    }
  });
});

describe("the other replies", () => {
  it("already in the pool: the manage link; a stopped profile is told how to start again there", () => {
    expect(poolAlreadyText("en", "active", LINK)).toMatch(/^You're already in the MatchTime player pool/);
    expect(poolAlreadyText("en", "active", LINK)).toContain(LINK);
    expect(poolAlreadyText("tr", "paused", LINK)).toContain(LINK);
    expect(poolAlreadyText("en", "stopped", LINK)).toMatch(/stopped game messages/);
    expect(poolAlreadyText("en", "stopped", LINK)).toContain(LINK);
    expect(poolAlreadyText("tr", "stopped", LINK)).toMatch(/durdurdun/);
  });

  it("a code that did not work points at /play, and never carries a code", () => {
    for (const kind of ["expired", "wrong-code"] as const) {
      for (const lang of ["en", "tr"] as const) {
        const s = poolCodeReplyText(kind, lang);
        expect(s).toMatch(/\/play$/);
        expect(s).not.toMatch(/\b[A-Z2-9]{4}\b/);
      }
    }
  });
});

describe("poolFirstName", () => {
  it("the first word of the name, or nothing", () => {
    expect(poolFirstName("Ali Kaya")).toBe("Ali");
    expect(poolFirstName("  ")).toBeNull();
    expect(poolFirstName(null)).toBeNull();
  });
});
