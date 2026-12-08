/**
 * The guest group invite copy (Kemal, 8 Dec 2026) keeps the house rules:
 * complete in both languages, Turkish never the English text, no em or en
 * dash, no greeting, "bench" never "waiting list", every argument used; the
 * guest's DMs name the club and nobody else; his number appears ONLY in the
 * notice that hands him over to the organisers once both sides said yes;
 * nothing tells him the club said no.
 */
import { describe, expect, it } from "vitest";
import { guestGroupInviteEn } from "../guest-group-invite.en";
import { GUEST_GROUP_INVITE_TABLES, guestGroupInviteCopy } from "../guest-group-invite";

type Entry = string | ((p: Record<string, unknown>) => string);
const SAMPLE: Record<string, unknown> = {
  club: "FNF",
  day: "Tuesday 8 December",
  link: "https://matchtime.ai/x",
  name: "Sidney B",
  from: "Monday night vets",
  phone: "+447700900123",
};
const render = (e: Entry): string => (typeof e === "function" ? e(SAMPLE) : e);
const KEYS = Object.keys(guestGroupInviteEn);
const T = GUEST_GROUP_INVITE_TABLES;

describe("guest group invite copy: complete and translated", () => {
  it("every key exists in every table", () => {
    for (const table of Object.values(T)) expect(Object.keys(table).sort()).toEqual([...KEYS].sort());
  });
  it("no Turkish entry renders to the English text", () => {
    const same = KEYS.filter((k) => render((T.tr as unknown as Record<string, Entry>)[k]) === render((guestGroupInviteEn as unknown as Record<string, Entry>)[k]));
    expect(same).toEqual([]);
  });
  it("anything unknown is English", () => {
    expect(guestGroupInviteCopy("de")).toBe(guestGroupInviteEn);
    expect(guestGroupInviteCopy("TR")).toBe(T.tr);
  });
});

describe("guest group invite copy: hygiene", () => {
  for (const [lang, table] of Object.entries(T)) {
    const texts = KEYS.map((k) => [k, render((table as unknown as Record<string, Entry>)[k])] as const);
    it(`${lang}: no em or en dash, nothing empty, no greeting, no waiting list`, () => {
      expect(texts.filter(([, s]) => /[\u2013\u2014]/.test(s)).map(([k]) => k)).toEqual([]);
      expect(texts.filter(([, s]) => !s.trim()).map(([k]) => k)).toEqual([]);
      expect(texts.filter(([, s]) => /^(good (morning|afternoon|evening)|günaydın|iyi akşamlar)/i.test(s)).map(([k]) => k)).toEqual([]);
      expect(texts.filter(([, s]) => /waiting list|bekleme listesi/i.test(s)).map(([k]) => k)).toEqual([]);
    });
    it(`${lang}: his number only in the hand-over notice`, () => {
      expect(texts.filter(([, s]) => s.includes("+447700900123")).map(([k]) => k)).toEqual(["hand_over_notice"]);
    });
  }

  it("every parameterised entry uses every argument it names (EN source)", () => {
    const unused = Object.entries(guestGroupInviteEn)
      .filter(([, v]) => typeof v === "function")
      .flatMap(([k, v]) => {
        const code = String(v);
        const m = /\(p:\s*\{([^}]*)\}/.exec(code);
        if (!m) return [];
        return m[1]
          .split(";")
          .map((x) => x.split(":")[0].replace("?", "").trim())
          .filter(Boolean)
          .filter((n) => !new RegExp(`p\\.${n}\\b`).test(code))
          .map((n) => `${k}.${n}`);
      });
    expect(unused).toEqual([]);
  });
});

describe("what each side reads", () => {
  for (const [lang, table] of Object.entries(T)) {
    it(`${lang}: the guest's question names the club and the day, and links to his answer`, () => {
      const s = table.ask_dm({ club: "FNF", day: "Tuesday 8 December", link: "https://matchtime.ai/x" });
      expect(s).toContain("*FNF*");
      expect(s).toContain("Tuesday 8 December");
      expect(s).toContain("https://matchtime.ai/x");
    });
    it(`${lang}: the organisers' question names him and his club, never his number, and names the card's button`, () => {
      for (const s of [
        table.wants_join_hq({ name: "Sidney B", from: "Monday night vets", day: "Tue 8 Dec", link: "L" }),
        table.wants_join_dm({ name: "Sidney B", from: "Monday night vets", day: "Tue 8 Dec", link: "L" }),
      ]) {
        expect(s).toContain("Sidney B");
        expect(s).toContain("Monday night vets");
        expect(s).toContain("Tue 8 Dec");
        expect(s).not.toMatch(/\d{6,}/);
      }
      expect(table.wants_join_hq({ name: "N", from: "C", day: "D", link: "L" })).toContain("@Match Time");
    });
    it(`${lang}: a guest with no home club is "a guest", never an empty bracket`, () => {
      const s = table.wants_join_hq({ name: "Sidney B", from: null, day: "Tue 8 Dec", link: "L" });
      expect(s).not.toMatch(/\(\s*\)/);
      expect(s).not.toContain("null");
    });
    it(`${lang}: the hand-over gives his name and number`, () => {
      const s = table.hand_over_notice({ name: "Sidney B", phone: "+447700900123" });
      expect(s).toContain("Sidney B");
      expect(s).toContain("+447700900123");
    });
    it(`${lang}: the guest is told it was passed on, naming the club only`, () => {
      const s = table.passed_on_dm({ club: "FNF" });
      expect(s).toContain("*FNF*");
      expect(s).not.toContain("Sidney");
    });
  }

  for (const [lang, table] of Object.entries(T)) {
    it(`${lang}: both questions say a plain yes or no in words is enough (typed reply, Kemal 8 Dec)`, () => {
      const yesNo = lang === "tr" ? /evet ya da hayır/i : /reply yes or no/i;
      expect(table.ask_dm({ club: "FNF", day: "D", link: "L" })).toMatch(yesNo);
      expect(table.wants_join_dm({ name: "N", from: null, day: "D", link: "L" })).toMatch(yesNo);
      // The player's help names the third answer too (Not now, Kemal 8 Dec).
      expect(table.help_player).toMatch(lang === "tr" ? /evet, hayır ya da şimdi değil/i : /reply yes, no or not now/i);
      expect(table.help_admin).toMatch(yesNo);
    });
    it(`${lang}: his lines after a typed answer name the club only, and never say the club said no`, () => {
      for (const s of [table.reply_yes_waiting({ club: "FNF" }), table.reply_no({ club: "FNF" }), table.reply_later({ club: "FNF" }), table.reply_later_last({ club: "FNF" })]) {
        expect(s).toContain("*FNF*");
        expect(s).not.toContain("Sidney");
      }
    });
    it(`${lang}: an organiser's no by DM names the guest, never his number`, () => {
      const s = table.dm_no_ack({ name: "Sidney B" });
      expect(s).toContain("Sidney B");
      expect(s).not.toMatch(/\d{6,}/);
    });
  }

  it("English, as Kemal wrote it", () => {
    expect(guestGroupInviteEn.wants_join_dm({ name: "Sidney B", from: "Monday night vets", day: "Tue 8 Dec", link: "L" })).toMatch(
      /^🙋 Sidney B \(guest from Monday night vets\) played on Tue 8 Dec and would like to join the group\. Shall I send them an invite\?/,
    );
  });
});

describe("after a hand-over nothing promises a link (review of 2c0fab5a, 4)", () => {
  for (const [lang, table] of Object.entries(T)) {
    it(`${lang}: his tap's line, the card and the organiser's toast speak of his number, never a link`, () => {
      for (const s of [table.inv_passed_on, table.card_handed_over, table.card_handed_over_toast]) {
        expect(s).not.toMatch(/link|bağlantı/i);
        expect(s).toMatch(/number|numara/i);
      }
    });
  }
});
