/**
 * The privacy policy (slice L0 of the local player pool).
 *
 * The policy text lives in `src/lib/i18n/privacy-policy.{en,tr}.ts`, the
 * company details and the version in `src/lib/privacy-policy.ts`. These
 * tests pin what the approved spec says the policy must cover, the house
 * rules (no long dashes, "bench" never "waiting list"), and what it must
 * keep out (no system, tool or provider product names, no matching rules
 * or sending limits).
 */
import { describe, it, expect } from "vitest";
import {
  COMPANY_DETAILS,
  PRIVACY_PATH,
  PRIVACY_POLICY_EFFECTIVE_DATE,
  PRIVACY_POLICY_VERSION,
  missingCompanyDetails,
} from "../privacy-policy";
import {
  POLICY_SECTION_IDS,
  privacyPolicy,
  policyPlainText,
  type PrivacyPolicyCopy,
} from "../i18n/privacy-policy";
import { LANGS } from "../i18n/lang";
import { t } from "../i18n/t";

const COPIES = LANGS.map((lang) => [lang, privacyPolicy(lang)] as const);

describe("privacy policy version (stored with every consent record)", () => {
  it("is a positive whole number, so a consent row can hold it in an Int column", () => {
    expect(Number.isInteger(PRIVACY_POLICY_VERSION)).toBe(true);
    expect(PRIVACY_POLICY_VERSION).toBeGreaterThan(0);
  });

  it("has an effective date as a real ISO calendar date", () => {
    expect(PRIVACY_POLICY_EFFECTIVE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${PRIVACY_POLICY_EFFECTIVE_DATE}T00:00:00Z`).toISOString().slice(0, 10)).toBe(
      PRIVACY_POLICY_EFFECTIVE_DATE,
    );
  });

  it.each(COPIES)("the %s page states the same version and date the consent record stores", (_lang, copy) => {
    const line = copy.versionLine;
    expect(line).toContain(String(PRIVACY_POLICY_VERSION));
    expect(line).toMatch(/2026/);
  });

  it("is served at /privacy", () => {
    expect(PRIVACY_PATH).toBe("/privacy");
  });
});

describe("company details (one config object)", () => {
  // Kemal, 24 Oct 2026: the entity is "Cressoft Consultancy Limited", the
  // privacy contact is admin@cressoft.io for now (privacy@matchtime.ai
  // later, so it is one value), and there is no ICO registration to show.
  it("names the real legal entity, its number, registered office and privacy contact", () => {
    expect(COMPANY_DETAILS.legalName).toBe("Cressoft Consultancy Limited");
    expect(COMPANY_DETAILS.companyNumber).toBe("07628636");
    expect(COMPANY_DETAILS.registeredOffice).toBe("5th Floor, 167-169 Great Portland Street, London W1W 5PF");
    expect(COMPANY_DETAILS.privacyEmail).toBe("admin@cressoft.io");
  });

  // Never invented: a field nobody has confirmed stays empty, and this
  // list says which (MDs/local-player-pool-decisions-log.md).
  it("has no detail missing", () => {
    expect(missingCompanyDetails()).toEqual([]);
  });

  it("reports every empty field as missing", () => {
    expect(
      missingCompanyDetails({
        legalName: "X",
        companyNumber: null,
        registeredOffice: "",
        privacyEmail: "a@b.c",
      }),
    ).toEqual(["companyNumber", "registeredOffice"]);
  });

  it("the page reads the contact email from the config, so changing it there changes every mention", () => {
    const moved = { ...COMPANY_DETAILS, privacyEmail: "privacy@example.test" };
    for (const lang of LANGS) {
      const text = policyPlainText(privacyPolicy(lang, moved));
      expect(text).toContain("privacy@example.test");
      expect(text).not.toContain("admin@cressoft.io");
    }
  });

  it("shows no ICO registration number and no placeholder", () => {
    for (const lang of LANGS) {
      const text = policyPlainText(privacyPolicy(lang));
      expect(text).not.toMatch(/registration number|kayıt numarası|TODO|TBC|XXXX|placeholder/i);
    }
  });
});

describe("the policy in English and Turkish", () => {
  it.each(COPIES)("%s has every section, in the same order", (_lang, copy) => {
    expect(copy.sections.map((s) => s.id)).toEqual([...POLICY_SECTION_IDS]);
  });

  it.each(COPIES)("%s has a title, a lead and no empty text anywhere", (_lang, copy) => {
    for (const text of allStrings(copy)) expect(text.trim()).not.toBe("");
  });

  it("the Turkish is translated, not English copied across", () => {
    const en = privacyPolicy("en");
    const tr = privacyPolicy("tr");
    expect(tr.title).not.toBe(en.title);
    en.sections.forEach((s, i) => {
      expect(tr.sections[i].heading).not.toBe(s.heading);
    });
  });

  it.each(COPIES)("%s has no em dash or en dash", (_lang, copy) => {
    expect(policyPlainText(copy)).not.toMatch(/[–—]/);
  });

  it.each(COPIES)("%s never says waiting list", (_lang, copy) => {
    expect(policyPlainText(copy)).not.toMatch(/waiting list|bekleme listesi/i);
  });

  it.each(COPIES)("%s names the company, its number, office and contact email", (_lang, copy) => {
    const text = policyPlainText(copy);
    expect(text).toContain("Cressoft Consultancy Limited");
    expect(text).toContain("07628636");
    expect(text).toContain("W1W 5PF");
    expect(text).toContain(COMPANY_DETAILS.privacyEmail);
  });

  // 2026-11-11: the "who we are" section also gives the site's general
  // contact address (hello@matchtime.ai); personal data requests still go
  // to the configured privacy email.
  it.each(COPIES)("%s uses only the configured privacy email and the site's contact address", (_lang, copy) => {
    const emails = (policyPlainText(copy).match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []).map((e) => e.replace(/\.$/, ""));
    expect(new Set(emails)).toEqual(new Set([COMPANY_DETAILS.privacyEmail, "hello@matchtime.ai"]));
  });

  it.each(COPIES)("%s states the minimum age of 18", (_lang, copy) => {
    expect(sectionText(copy, "age")).toMatch(/18/);
  });

  it.each(COPIES)("%s gives the 12-month inactivity rule and the 30 days to answer", (_lang, copy) => {
    const text = sectionText(copy, "how-long");
    expect(text).toMatch(/12/);
    expect(text).toMatch(/30/);
    expect(text).toMatch(/24/);
  });

  // 2026-11-13: Kemal's three conditions for keeping /play visit details:
  // only what the analysis needs, deleted after 90 days, and said here.
  it.each(COPIES)("%s says what a visit to the join page keeps, without an IP address, and that it goes after 90 days", (_lang, copy) => {
    const held = sectionText(copy, "what-we-hold");
    expect(held).toMatch(/90/);
    expect(held).toMatch(/IP/);
    expect(sectionText(copy, "how-long")).toMatch(/90/);
  });

  // 2026-11-16 (Kemal, after review of #607): daily totals only, no browser
  // or device details. The sentence matches the code exactly
  // (src/lib/pool/visit-log-rules.ts) and claims no more than is true: it
  // says what is kept and that nothing in it names a person, never "we
  // never link them", and never that scanners are never counted.
  it("English names exactly what join page visits keep, daily totals only, and what they do not", () => {
    const held = sectionText(privacyPolicy("en"), "what-we-hold").toLowerCase();
    for (const item of [
      "page for joining the player pool",
      "daily totals for each of our links",
      "not a record of each visit",
      "no browser or device details",
      "friend's link",
      "after a tap, a scroll or a key press",
      // 2026-12-05: loads are counted too, in the same totals (visit-log-rules.ts).
      "how many loaded the page",
      "we do not keep whether it was a tap, a scroll or a key press",
      // Round 3 of #607: the table keeps WHICH app, so the policy says so.
      "which app's own browser it was opened in, if any (facebook, instagram, nextdoor, whatsapp or another app)",
      "automatic link preview rather than a person",
      "nothing in these totals names a person",
      "no time of day",
      "no ip address",
      "no friend's code",
      "deleted automatically after 90 days",
      "started filling in the form",
      "the plain counts per link are kept as statistics",
      // Round 2 of #607: true and plain about the hosting provider's logs.
      "our hosting provider keeps short-lived technical logs of requests",
      "we do not use them to identify visitors",
    ]) {
      expect(held).toContain(item);
    }
    for (const gone of ["never link", "general browser type", "type of device", "the hour of the visit", "how long the page was on screen", "nothing that identifies", "what first showed", "whether the page was opened inside an app"]) {
      expect(held).not.toContain(gone);
    }
  });

  // Round 2 of #607: only the detailed totals go after 90 days; the plain
  // daily counts per link ("PoolCampaignVisit") are never deleted.
  it("English says precisely what goes after 90 days and what is kept as statistics", () => {
    const howLong = sectionText(privacyPolicy("en"), "how-long").toLowerCase();
    expect(howLong).toContain("the detailed daily totals of visits to the page for joining the player pool (which app's own browser the page was opened in, if any, and whether it was an automatic link preview) are deleted automatically after 90 days");
    expect(howLong).toContain("the plain daily counts per link (opened, started, sent, confirmed) are kept as statistics");
    expect(howLong).not.toContain("the daily totals of visits to the page for joining the player pool are deleted");
  });

  it("Turkish says the same about what goes after 90 days and what is kept", () => {
    const howLong = sectionText(privacyPolicy("tr"), "how-long");
    expect(howLong).toContain("ayrıntılı günlük toplamları (sayfanın, varsa, hangi uygulamanın kendi tarayıcısında açıldığı ve otomatik bir bağlantı önizlemesi olup olmadığı) 90 gün sonra otomatik olarak silinir");
    expect(howLong).toContain("Bağlantı başına sade günlük sayılar (açılan, başlanan, gönderilen, onaylanan) istatistik olarak saklanır");
  });

  // T606: the WhatsApp device keeps each message's technical key for 7 days
  // so edited messages can be read; never the message's text.
  it("English says what is kept to read edits (key, message id, chat, sender's WhatsApp id), 7 days on MatchTime's own device, never the text", () => {
    const howLong = sectionText(privacyPolicy("en"), "how-long");
    expect(howLong).toContain(
      "For messages other people send, MatchTime keeps, for 7 days on its own device, a technical key with the message id, the chat and the sender's WhatsApp id, only so it can read edits to those messages. It then deletes them, and it never keeps the message text there.",
    );
  });

  it("Turkish says the same about the technical key for edited messages", () => {
    const howLong = sectionText(privacyPolicy("tr"), "how-long");
    expect(howLong).toContain(
      "Başkalarının gönderdiği mesajlar için MatchTime, yalnızca bu mesajlarda yapılan düzenlemeleri okuyabilmek amacıyla, teknik bir anahtarı mesaj kimliği, sohbet ve gönderenin WhatsApp kimliğiyle birlikte kendi cihazında 7 gün saklar. Sonra bunları siler ve mesajın metnini orada hiçbir zaman saklamaz.",
    );
  });

  it.each(COPIES)("%s says why the join page visits are kept: our legitimate interest in improving the page", (_lang, copy) => {
    expect(sectionText(copy, "why")).toMatch(/legitimate interest.*improving it|iyileştirmekte meşru menfaatimiz/);
  });

  it("Turkish says the same: daily totals per link, no browser or device details, nothing that names a person", () => {
    const held = sectionText(privacyPolicy("tr"), "what-we-hold");
    for (const item of [
      "bağlantılarımızın her biri için günlük toplamlar",
      "her ziyaretin ayrı bir kaydını tutmayız",
      "tarayıcı ya da cihaz ayrıntısı",
      "hangi uygulamanın kendi tarayıcısında açıldığına (Facebook, Instagram, Nextdoor, WhatsApp ya da başka bir uygulama)",
      "otomatik bir bağlantı önizlemesi",
      "kimseyi adıyla göstermez",
      "günün saati",
      "IP adresi",
      "90 gün sonra otomatik olarak silinir",
      "formu doldurmaya başlayanların",
      "sayfayı yükleyenlerin sayısını",
      "dokunma mı, kaydırma mı, tuşa basma mı olduğunu saklamayız",
      "bağlantı başına sade sayılar istatistik olarak saklanır",
      "Barındırma sağlayıcımız",
      "kısa süreli teknik kayıtlarını",
      "ziyaretçileri tanımlamak için kullanmayız",
    ]) {
      expect(held).toContain(item);
    }
    // The old v3 phrases, as they really read ("cihaz türü (örneğin ..."): none is left.
    for (const gone of ["hiçbir zaman havuz başvurularıyla", "genel bir tarayıcı türü", "cihaz türü (", "hangi saatte", "ekranda ne kadar süre", "kişiyi tanımlayan hiçbir bilgi", "ilk neyin gösterdiğine"]) {
      expect(held).not.toContain(gone);
    }
  });

  it("the version moved on with the loads in the daily totals (2026-12-05), and the date with it", () => {
    expect(PRIVACY_POLICY_VERSION).toBe(5);
    expect(PRIVACY_POLICY_EFFECTIVE_DATE).toBe("2026-12-05");
  });

  it.each(COPIES)("%s says a reply comes within one month and names the ICO", (_lang, copy) => {
    const text = sectionText(copy, "your-rights");
    expect(text).toMatch(/ICO/);
    expect(text).toContain("ico.org.uk");
  });

  it("English lists every right the spec requires", () => {
    const text = sectionText(privacyPolicy("en"), "your-rights").toLowerCase();
    for (const right of ["see", "correct", "delete", "restrict", "object", "copy", "withdraw", "complain", "one month"]) {
      expect(text).toContain(right);
    }
  });

  it("English covers the pool's data, purposes and who sees it", () => {
    const en = privacyPolicy("en");
    const held = sectionText(en, "what-we-hold").toLowerCase();
    for (const item of [
      "postcode district",
      "travel distance",
      "sports",
      "level",
      "turn-up record",
      "no-shows",
      "blocks and reports",
      "referral",
      "invitation",
      "early sign-up",
      "messages",
      "consent",
    ]) {
      expect(held).toContain(item);
    }
    expect(held).toMatch(/never.*full postcode/);
    const why = sectionText(en, "why").toLowerCase();
    expect(why).toContain("consent");
    expect(why).toContain("legitimate interest");
    const sees = sectionText(en, "who-sees-it").toLowerCase();
    expect(sees).toContain("first name and last initial");
    expect(sees).toContain("brought by");
    expect(sees).toMatch(/never.*phone number/);
    const auto = sectionText(en, "automatic-choices").toLowerCase();
    expect(auto).toContain("automatically");
    expect(auto).toContain("a person");
    const providers = sectionText(en, "service-providers").toLowerCase();
    for (const kind of ["messaging", "hosting", "ai", "uk"]) expect(providers).toContain(kind);
    expect(sectionText(en, "cookies").toLowerCase()).toContain("cookie");
    expect(sectionText(en, "changes").toLowerCase()).toContain("big change");
  });

  // Kept out (approved spec): how MatchTime is built or sends messages.
  it.each(COPIES)("%s names no system, tool or provider product", (_lang, copy) => {
    const text = policyPlainText(copy);
    expect(text).not.toMatch(
      /Anthropic|Claude|Haiku|Sonnet|Opus|OpenAI|GPT|Gemini|Vercel|Supabase|Postgres|Prisma|Stripe|Resend|Baileys|Raspberry|\bPi\b|Next\.js|Google|Mapbox|n8n|Firestore|AWS|Amazon/,
    );
  });

  it.each(COPIES)("%s gives no matching rule, sending limit or number per town", (_lang, copy) => {
    const text = policyPlainText(copy).toLowerCase();
    expect(text).not.toMatch(/a week and|offers a (week|day)|haftada|günde|per town|kasaba başına|şehir başına|a minute|dakikada|21:30|08:30|up to 8|en fazla 8|group admin|grup yöneticisi ayar/);
  });
});

describe("the footer link label", () => {
  it.each(LANGS)("exists in %s", (lang) => {
    expect(t(lang).privacy_link.trim()).not.toBe("");
  });

  it("is translated", () => {
    expect(t("tr").privacy_link).not.toBe(t("en").privacy_link);
  });
});

function sectionText(copy: PrivacyPolicyCopy, id: (typeof POLICY_SECTION_IDS)[number]): string {
  const section = copy.sections.find((s) => s.id === id);
  if (!section) throw new Error(`no section ${id}`);
  return policyPlainText({ ...copy, title: "", lead: "", versionLine: "", sections: [section] }).trim();
}

function allStrings(copy: PrivacyPolicyCopy): string[] {
  const out = [copy.title, copy.lead, copy.versionLine, copy.contentsLabel, copy.languageLabel, copy.backHome];
  for (const s of copy.sections) {
    out.push(s.heading);
    for (const b of s.blocks) {
      if (b.kind === "list") out.push(...b.items.map(richToText));
      else out.push(richToText(b.text));
    }
  }
  return out;
}

function richToText(r: import("../i18n/privacy-policy").Rich): string {
  return typeof r === "string" ? r : r.map((x) => (typeof x === "string" ? x : x.label)).join("");
}
