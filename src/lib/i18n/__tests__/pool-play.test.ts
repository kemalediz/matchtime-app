/**
 * The player pool pages' words (slice L2): house rules, Turkish really
 * translated, the numbers from rules.ts, and a message for every error the
 * validator can name.
 */
import { describe, expect, it } from "vitest";
import { fieldErrorKeys, POOL_PAGE_FACTS, poolPageCopy } from "../../pool/page-copy";
import { POOL_CAPS, POOL_CONFIRM, POOL_MIN_AGE } from "../../pool/rules";
import type { PoolPlayCopy } from "../pool-play";
import { buildPoolPlayEn, perWeekEn } from "../pool-play.en";
import { buildPoolPlayTr, perWeekTr } from "../pool-play.tr";

/** Every rendered line, by path (functions called with sample values). */
function leaves(v: unknown, path = ""): Array<{ path: string; text: string }> {
  if (typeof v === "string") return [{ path, text: v }];
  if (typeof v === "function") return [{ path, text: String((v as (...a: unknown[]) => string)("Sampleword", 7)) }];
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k));
  return [];
}

const EN = poolPageCopy("en");
const TR = poolPageCopy("tr");
const ALL = [...leaves(EN).map((l) => ({ ...l, lang: "en" })), ...leaves(TR).map((l) => ({ ...l, lang: "tr" }))];

describe("house rules, both languages", () => {
  it("has copy", () => expect(ALL.length).toBeGreaterThan(150));
  it("no em or en dash", () => expect(ALL.filter((l) => /[—–]/.test(l.text))).toEqual([]));
  it("no slash as a separator", () => expect(ALL.filter((l) => /\//.test(l.text))).toEqual([]));
  it("early sign-up list, never a waiting list", () => {
    expect(ALL.filter((l) => /waiting list|bekleme listesi/i.test(l.text))).toEqual([]);
    expect(EN.signup.earlyNote).toContain("early sign-up list");
    expect(TR.signup.earlyNote).toContain("erken kayıt listesi");
  });
  it("the open pool's note never mentions the early sign-up list", () => {
    expect(EN.signup.openNote).toBe("The pool is opening town by town. Sign up now and MatchTime can message you when a club near you needs a player.");
    expect(TR.signup.openNote).not.toMatch(/erken/i);
    expect(EN.signup.openNote).not.toMatch(/early/i);
  });
  it("never empty", () => expect(ALL.filter((l) => !l.text.trim())).toEqual([]));
});

describe("Turkish is translated, line by line", () => {
  it("no Turkish line is the English line", () => {
    const en = new Map(leaves(EN).map((l) => [l.path, l.text]));
    const same = leaves(TR).filter((l) => en.get(l.path) === l.text && !/^\d|^Sampleword$/.test(l.text));
    expect(same).toEqual([]);
  });
  it("the same shape in both", () => {
    expect(leaves(TR).map((l) => l.path)).toEqual(leaves(EN).map((l) => l.path));
  });
});

describe("the numbers come from rules.ts", () => {
  it("the facts", () => {
    expect(POOL_PAGE_FACTS).toMatchObject({ minAge: POOL_MIN_AGE, perWeek: POOL_CAPS.perPlayerPerWeek });
    expect(POOL_PAGE_FACTS).not.toHaveProperty("quietFrom");
  });
  for (const [lang, c] of [["en", EN], ["tr", TR]] as Array<[string, PoolPlayCopy]>) {
    it(`${lang}: the age and the weekly cap`, () => {
      expect(c.signup.adultLabel).toContain(String(POOL_MIN_AGE));
      expect(c.signup.consentLabel).toContain(lang === "en" ? perWeekEn(POOL_CAPS.perPlayerPerWeek) : perWeekTr(POOL_CAPS.perPlayerPerWeek));
      expect(c.fields.dayNames).toHaveLength(7);
    });
  }
});

describe("every error the validator names has words", () => {
  it("maps each code to a message in both languages", () => {
    const codes = {
      name: ["required"],
      area: ["required", "district"],
      maxMiles: ["invalid"],
      availability: ["none", "bad-day", "bad-time", "bad-range", "too-many"],
      sports: ["none", "bad-sport", "other-needs-name", "bad-format", "bad-level", "duplicate", "too-many"],
      adult: ["required"],
      consent: ["required"],
    } as const;
    for (const [field, list] of Object.entries(codes)) {
      for (const code of list) {
        const key = fieldErrorKeys({ [field]: code } as never)[field as keyof typeof codes];
        expect(key, `${field}:${code}`).toBeTruthy();
        expect(EN.errors[key!], `${field}:${code}`).toBeTruthy();
        expect(TR.errors[key!], `${field}:${code}`).toBeTruthy();
      }
    }
  });
});

/**
 * /play is short before the first field (Kemal, 2026-10-27): a headline,
 * three very short lines, then the form. The weekly limit lives in the
 * consent tick only, said in words ("twice a week"); the "never your number
 * here" line and the quiet hours are not on the page.
 */
describe("/play gets to the first field fast", () => {
  it("the weekly limit in words", () => {
    expect(perWeekEn(1)).toBe("once a week");
    expect(perWeekEn(2)).toBe("twice a week");
    expect(perWeekEn(3)).toBe("3 times a week");
    expect(perWeekTr(1)).toBe("haftada en fazla bir kez");
    expect(perWeekTr(2)).toBe("haftada en fazla iki kez");
    expect(perWeekTr(5)).toBe("haftada en fazla 5 kez");
  });
  it("the consent tick says it, in English as Kemal asked", () => {
    expect(POOL_CAPS.perPlayerPerWeek).toBe(2);
    expect(EN.signup.consentLabel).toBe("MatchTime may message me on WhatsApp about games near me, at most twice a week. I can stop this at any time.");
    expect(TR.signup.consentLabel).toBe("MatchTime yakınımdaki maçlar hakkında bana WhatsApp'tan, haftada en fazla iki kez yazabilir. Bunu istediğim zaman durdurabilirim.");
    expect(EN.manage.restartConsent).toBe(EN.signup.consentLabel);
    expect(TR.manage.restartConsent).toBe(TR.signup.consentLabel);
  });
  for (const [lang, c] of [["en", EN], ["tr", TR]] as Array<[string, PoolPlayCopy]>) {
    const above = [c.signup.heading, ...c.signup.howItWorks, c.signup.earlyShort].join(" ");
    it(`${lang}: nothing above the form repeats the limit, a night-time promise or the number line`, () => {
      expect(above).not.toContain(String(POOL_CAPS.perPlayerPerWeek));
      expect(above).not.toMatch(/twice|a week|haftada/i);
      expect(above).not.toMatch(/21:30|08:30|at night|gece/i);
      expect(above).not.toMatch(/phone number|never ask|telefon numaran|asla sormay/i);
    });
    it(`${lang}: a short headline and at most three very short lines`, () => {
      expect(c.signup.heading.length).toBeLessThanOrEqual(40);
      expect(c.signup.howItWorks.length).toBeLessThanOrEqual(3);
      for (const line of c.signup.howItWorks) expect(line.length).toBeLessThanOrEqual(90);
      expect(c.signup.earlyShort.length).toBeLessThanOrEqual(110);
    });
  }
  // "free" is fine in copy (Kemal, 2026-10-28), and the headline says it
  // (2026-11-11): the Facebook posts sell a "free list", the page names it.
  it("the headline: the free local player list", () => {
    expect(EN.signup.heading).toBe("Join the free local player list");
    expect(TR.signup.heading).toBe("Ücretsiz yerel oyuncu listesine katıl");
  });
});

/**
 * Two in ten sign-ups never sent the WhatsApp code (2026-10-31). The confirm
 * screen must make it unmissable that he is NOT in yet, and a returning
 * visitor whose code still waits is reminded on /play.
 */
describe("the confirm screen says he is not in yet", () => {
  for (const [lang, c] of [["en", EN], ["tr", TR]] as Array<[string, PoolPlayCopy]>) {
    it(`${lang}: a heading that says not in yet, one short line, and the code's ${POOL_PAGE_FACTS.codeDays} days`, () => {
      expect(c.signup.confirmHeading).toMatch(lang === "en" ? /not in yet/i : /henüz/i);
      expect(c.signup.confirmHeading.length).toBeLessThanOrEqual(60);
      expect(c.signup.confirmLead.length).toBeLessThanOrEqual(90);
      expect(c.signup.confirmHelp).toContain(`${POOL_PAGE_FACTS.codeDays}`);
      expect(c.signup.openWhatsApp).toMatch(/WhatsApp/);
    });
    it(`${lang}: the reminder says nearly done, send the code, no new form, and when it runs out`, () => {
      expect(c.signup.reminderHeading.length).toBeLessThanOrEqual(40);
      expect(c.signup.reminderLead).toMatch(/WhatsApp/);
      expect(c.signup.reminderNoForm.length).toBeGreaterThan(0);
      expect(c.signup.reminderUntil("Monday 3 November")).toContain("Monday 3 November");
      expect(c.signup.expiredNote.length).toBeLessThanOrEqual(110);
    });
  }
  it("the exact English and Turkish", () => {
    expect(EN.signup.confirmHeading).toBe("You're not in yet: send the WhatsApp message");
    expect(TR.signup.confirmHeading).toBe("Henüz katılmadın: WhatsApp mesajını gönder");
    expect(EN.signup.reminderHeading).toBe("You're nearly done");
    expect(TR.signup.reminderHeading).toBe("Neredeyse bitti");
  });
});

/**
 * A parent signed up his adult son and waited for MatchTime to message them
 * (2026-12-06). MatchTime cannot write to a sign-up until its code arrives
 * (`pool/confirm.ts`). So the confirm step and the reminder say: open
 * WhatsApp and press send, we can't message you until you've sent it, send
 * it from the WhatsApp of the person who'll play (it confirms that number).
 *
 * Scoped to sign-up: after confirming MatchTime DOES write first (game
 * offers), as the consent tick and daysHint on the same form say. The step
 * is shared by /play, a friend link (`/play/f`, whose code dies at kick-off
 * if sooner, `friendCodeExpiry`) and a member's "Play elsewhere too" card,
 * so its days are "up to" the pool's days, and nothing claims which number
 * is saved (a member's number waits on his claim, `member-claim.ts`).
 */
const NO_MESSAGE_YET = { en: /can't message you/i, tr: /sana yazamayız/i } as const;

describe("the confirm step: you send it, from the player's WhatsApp (2026-12-06)", () => {
  it("the exact English", () => {
    expect(EN.signup.howItWorks[1]).toBe("Send us one WhatsApp message to confirm.");
    expect(EN.signup.confirmLead).toBe("We can't message you until you've sent this message.");
    expect(EN.signup.openWhatsApp).toBe("Open WhatsApp and send it");
    expect(EN.signup.confirmHelp).toBe(
      `WhatsApp opens with the message ready. Just press send. Send it from the WhatsApp of the person who'll play: it confirms that number. The code works for up to ${POOL_PAGE_FACTS.codeDays} days.`,
    );
    expect(EN.signup.reminderLead).toBe(
      "Send your code on WhatsApp, from the phone of the person who'll play. You're not in, and we can't message you, until you've sent it.",
    );
  });
  it("the exact Turkish", () => {
    expect(TR.signup.howItWorks[1]).toBe("Onaylamak için bize tek bir WhatsApp mesajı gönder.");
    expect(TR.signup.confirmLead).toBe("Bu mesajı gönderene kadar sana yazamayız.");
    expect(TR.signup.openWhatsApp).toBe("WhatsApp'ı aç ve gönder");
    expect(TR.signup.confirmHelp).toBe(
      `WhatsApp, mesajın hazır olarak açılır. Sadece gönder tuşuna bas. Mesajı oynayacak kişinin WhatsApp'ından gönder: o numarayı onaylar. Kod en fazla ${POOL_PAGE_FACTS.codeDays} gün geçerli.`,
    );
    expect(TR.signup.reminderLead).toBe(
      "Kodunu oynayacak kişinin telefonundan, WhatsApp'tan gönder. Gönderene kadar havuza katılmış olmazsın ve sana yazamayız.",
    );
  });
  it("never a blanket \"we don't message first\" (game offers do), anywhere in the pool copy", () => {
    expect(ALL.filter((l) => /don't message you first|önce biz yazmıyoruz|ilk mesajı biz atmıyoruz/i.test(l.text))).toEqual([]);
  });
  for (const [lang, c] of [["en", EN], ["tr", TR]] as Array<["en" | "tr", PoolPlayCopy]>) {
    it(`${lang}: said once per screen: the confirm lead (confirm screen) and the reminder (form screen), not the form's steps`, () => {
      expect(c.signup.confirmLead).toMatch(NO_MESSAGE_YET[lang]);
      expect(c.signup.reminderLead).toMatch(NO_MESSAGE_YET[lang]);
      expect(c.signup.howItWorks[1]).not.toMatch(NO_MESSAGE_YET[lang]);
      // The form screen renders the reminder above the form's steps and notes.
      const formScreen = [c.signup.reminderLead, ...c.signup.howItWorks, c.signup.earlyNote, c.signup.openNote, c.signup.earlyShort, c.signup.daysHint, c.signup.consentLabel];
      expect(formScreen.filter((t) => NO_MESSAGE_YET[lang].test(t))).toHaveLength(1);
      // The confirm screen renders the heading, the lead, the help and the early note.
      const confirmScreen = [c.signup.confirmHeading, c.signup.confirmLead, c.signup.confirmHelp, c.signup.confirmEarly];
      expect(confirmScreen.filter((t) => NO_MESSAGE_YET[lang].test(t))).toHaveLength(1);
    });
    it(`${lang}: the shared step never says which number is saved (member claims, other accounts)`, () => {
      expect(c.signup.confirmHelp).not.toMatch(/we save|kaydediyoruz|kaydedilir/i);
      expect(c.signup.confirmHelp).not.toMatch(/player's own/i);
    });
  }
  it("the code's days come from rules.ts, as up to (a friend link's code dies at kick-off if sooner)", () => {
    expect(POOL_PAGE_FACTS.codeDays).toBe(POOL_CONFIRM.codeTtlDays);
    const facts = { ...POOL_PAGE_FACTS, codeDays: 5 };
    expect(buildPoolPlayEn(facts).signup.confirmHelp).toContain("works for up to 5 days");
    expect(buildPoolPlayTr(facts).signup.confirmHelp).toContain("Kod en fazla 5 gün geçerli");
  });
  it("the lead stays one short line", () => {
    for (const c of [EN, TR]) expect(c.signup.confirmLead.length).toBeLessThanOrEqual(90);
  });
});

describe("Sutton FC's first game free (2026-11-13)", () => {
  it("the exact English and Turkish", () => {
    expect(EN.signup.firstGameFree).toBe("First game free for new players");
    expect(TR.signup.firstGameFree).toBe("Yeni oyunculara ilk maç ücretsiz");
  });
  // #607: shown only to a MatchTime staff session on /play and a friend
  // link, ticked by default. It only keeps the sign-up out of the sign-up
  // statistics; everything else works as for anyone, and the label says so.
  it("the staff test tick, English and Turkish, says it only affects the sign-up statistics", () => {
    expect(EN.signup.staffTestLabel).toBe("This is a test sign-up (MatchTime staff only): left out of the sign-up statistics, everything else works as for anyone");
    expect(TR.signup.staffTestLabel).toBe("Bu bir deneme kaydı (yalnızca MatchTime ekibi): kayıt istatistiklerine girmez, geri kalan her şey herkes için olduğu gibi çalışır");
  });
});
