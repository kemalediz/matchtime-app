/**
 * THE NEW PLAYER WELCOME DM (Kemal, approved 10 Dec 2026 22:08). Pure:
 * the composer over the group hello's own inputs, who gets it, and when.
 *
 * The approved wording is the mock-up board's panel 1 (Sutton FC's real
 * settings) and panel 2 (fewer features on). Every line comes from the
 * club's settings; a feature that is off has no line at all.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_HELLO_SETTINGS, type GroupHelloInput, type GroupHelloSettings } from "../group-hello";
import {
  WELCOME_BATCH_MAX,
  WELCOME_DM_KIND,
  WELCOME_SWEEP_FRESH_DAYS,
  composeWelcomeDm,
  joinEventMayWelcome,
  parseWelcomeAboutKey,
  sweepMayWelcome,
  welcomeJobVerdict,
  welcomeDmDecision,
  welcomeDmKey,
  welcomeDmSendAfter,
  type WelcomeDmInput,
} from "../welcome-dm-rules";

/** Sutton FC on 10 Dec 2026 (board, panel 1 notes). */
const SUTTON: GroupHelloSettings = {
  ...DEFAULT_HELLO_SETTINGS,
  payLinks: "card-and-bank",
  paymentTracking: false,
};

function input(patch: Partial<GroupHelloSettings> = {}, extra: Partial<WelcomeDmInput> & { lang?: string } = {}): WelcomeDmInput {
  const hello: GroupHelloInput = { organiser: "Kemal", lang: extra.lang ?? "en", settings: { ...SUTTON, ...patch } };
  return {
    hello,
    club: extra.club ?? "Sutton Football Club",
    player: extra.player === undefined ? "Liam" : extra.player,
    games: extra.games ?? [{ name: "Tuesday 7-a-side", time: "21:30" }],
  };
}

const PANEL_1 = [
  "👋 Welcome to *Sutton Football Club*, Liam! I'm MatchTime and I help run the Tuesday 7-a-side at 21:30. Here's how it works:",
  "",
  "✅ *Playing:* say *In* or *Out* in the group, no need to tag me. I react ✅ when you're in, 🪑 on the bench, 👋 when you're out. Not sure? Say *maybe* and I'll check with you about 24 hours before.",
  "🪑 *Bench:* once we're full, a late *In* goes on the bench, and the first on the bench moves up if someone drops out.",
  "📋 *The list:* I post it in the group at 5pm each day until the squad is full with 3 on the bench.",
  "⚖️ *Teams:* on match day, tag me and ask (for example *@Match Time make the teams*) for two balanced sides.",
  "⭐ *Ratings and Man of the Match:* the morning after each game I DM you a private link to rate the others and pick the standout player.",
  "💷 *Match fees:* after each game I DM you a link to pay by card or bank.",
  "👥 *Bringing a friend:* say so in the group and I'll DM you a link to send them.",
  "⏰ *Reminders:* tag me and say when (for example *@Match Time remind me Thursday*) and I'll DM you then.",
  "",
  "❓ Anything else: tag *@Match Time help* in the group, or message me *help* here.",
].join("\n");

describe("composeWelcomeDm: the approved wording", () => {
  it("Sutton FC's real settings give panel 1 byte for byte", () => {
    expect(composeWelcomeDm(input())).toBe(PANEL_1);
  });

  it("fewer features (ratings, Man of the Match, fees off) gives panel 2: those lines drop out", () => {
    const text = composeWelcomeDm(
      input(
        { playerRating: false, momVoting: false, payLinks: "off" },
        { club: "Thursday Football", player: "Sam", games: [{ name: "Thursday 6-a-side", time: "20:00" }] },
      ),
    );
    expect(text).toBe(
      [
        "👋 Welcome to *Thursday Football*, Sam! I'm MatchTime and I help run the Thursday 6-a-side at 20:00. Here's how it works:",
        "",
        "✅ *Playing:* say *In* or *Out* in the group, no need to tag me. I react ✅ when you're in, 🪑 on the bench, 👋 when you're out. Not sure? Say *maybe* and I'll check with you about 24 hours before.",
        "🪑 *Bench:* once we're full, a late *In* goes on the bench, and the first on the bench moves up if someone drops out.",
        "📋 *The list:* I post it in the group at 5pm each day until the squad is full with 3 on the bench.",
        "⚖️ *Teams:* on match day, tag me and ask (for example *@Match Time make the teams*) for two balanced sides.",
        "👥 *Bringing a friend:* say so in the group and I'll DM you a link to send them.",
        "⏰ *Reminders:* tag me and say when (for example *@Match Time remind me Thursday*) and I'll DM you then.",
        "",
        "❓ Anything else: tag *@Match Time help* in the group, or message me *help* here.",
      ].join("\n"),
    );
  });

  it("no name: the opener has no comma and no name", () => {
    expect(composeWelcomeDm(input({}, { player: null })).split("\n")[0]).toBe(
      "👋 Welcome to *Sutton Football Club*! I'm MatchTime and I help run the Tuesday 7-a-side at 21:30. Here's how it works:",
    );
  });

  it("several games, or none: the hello's multi-game wording", () => {
    const two = [
      { name: "Tuesday 7-a-side", time: "21:30" },
      { name: "Friday 5-a-side", time: "19:00" },
    ];
    expect(composeWelcomeDm(input({}, { games: two })).split("\n")[0]).toContain("I help run this group's games.");
    expect(composeWelcomeDm(input({}, { games: [] })).split("\n")[0]).toContain("I help run this group's games.");
  });
});

describe("composeWelcomeDm: a setting swaps a line", () => {
  const lines = (patch: Partial<GroupHelloSettings>) => composeWelcomeDm(input(patch)).split("\n");

  it("bench off: no bench line, and no bench react", () => {
    const l = lines({ bench: false });
    expect(l.some((x) => x.startsWith("🪑"))).toBe(false);
    expect(l.find((x) => x.startsWith("✅"))).not.toContain("🪑");
  });

  it("organisers pick: the bench line says they pick who takes each open place", () => {
    expect(lines({ organisersPick: true })).toContain(
      "🪑 *Bench:* say *In* to go on the bench, and the organisers pick who takes each open place.",
    );
  });

  it("organisers share the list: the list and teams lines become one line about the organisers", () => {
    const l = lines({ organisersAnnounce: true });
    expect(l).toContain("📋 *The list:* the organisers share the squad list and the teams with you.");
    expect(l.some((x) => x.startsWith("⚖️"))).toBe(false);
    expect(l.join("\n")).not.toContain("5pm");
  });

  it("organisers share, teams off: only the list", () => {
    expect(lines({ organisersAnnounce: true, teamBalancing: false })).toContain("📋 *The list:* the organisers share the squad list with you.");
  });

  it("monthly squad: the month's list wording, no bench line, no fees", () => {
    const l = lines({ squadMode: "monthly" });
    expect(l.find((x) => x.startsWith("✅"))).toBe(
      "✅ *Playing:* this group has a monthly squad. Regulars are in every game of the month and say *Out* if they can't make one. Not a regular? When a place is open, say *In* to take it. No need to tag me. I react ✅ when you're in, 🪑 on the bench, 👋 when you're out.",
    );
    expect(l.some((x) => x.startsWith("🪑"))).toBe(false);
    expect(l.some((x) => x.startsWith("💷"))).toBe(false);
  });

  it("drop-out deadline and list time set: they replace the 5pm line, and the final list goes in the group", () => {
    const l = lines({ dropOutDeadline: { day: 1, time: "21:00" }, listPublish: { day: 2, time: "20:00" } });
    expect(l).toContain("📋 *The list:* if you can't play, say *Out* before *Monday 21:00*. I post the final list in the group on Tuesday at 20:00.");
  });

  it("monthly squad with a deadline and list time stored: no deadline and no final list lines (the scheduler skips them for monthly)", () => {
    // Both stored also makes every day but match day quiet for the 17:00
    // post (bot-scheduler.ts `weeklyRhythmQuietDay`, monthly too), so no
    // "5pm each day" promise either: no list line at all.
    const l = lines({ squadMode: "monthly", dropOutDeadline: { day: 1, time: "21:00" }, listPublish: { day: 2, time: "20:00" } });
    expect(l.some((x) => x.startsWith("📋"))).toBe(false);
    expect(l.join("\n")).not.toContain("Monday 21:00");
    expect(l.join("\n")).not.toContain("final list");
  });

  it("monthly squad with only a deadline stored: the daily list line, no deadline line", () => {
    const l = lines({ squadMode: "monthly", dropOutDeadline: { day: 1, time: "21:00" } });
    expect(l).toContain("📋 *The list:* I post it in the group at 5pm each day until the squad is full with 3 on the bench.");
    expect(l.join("\n")).not.toContain("Monday 21:00");
  });

  it("Turkish final list line says the group, not here", () => {
    const tr = composeWelcomeDm(input({ dropOutDeadline: { day: 1, time: "21:00" }, listPublish: { day: 2, time: "20:00" } }, { lang: "tr" }));
    expect(tr).toContain("Son listeyi Salı 20:00 saatinde gruba gönderirim.");
    expect(tr).not.toContain("buraya");
  });

  it("deadline only: the daily list still goes out, so both are said", () => {
    const l = lines({ dropOutDeadline: { day: 1, time: "21:00" } });
    expect(l).toContain(
      "📋 *The list:* I post it in the group at 5pm each day until the squad is full with 3 on the bench. If you can't play, say *Out* before *Monday 21:00*.",
    );
  });

  it("organisers choose Man of the Match: ratings line, then their pick", () => {
    const l = lines({ momByOrganisers: true });
    expect(l).toContain("⭐ *Ratings:* the morning after each game I DM you a private link to rate the others.");
    expect(l).toContain("🏆 *Man of the Match:* after each game the organisers pick the standout player.");
  });

  it("ratings off but players' vote on: no rating link, so no Man of the Match line either", () => {
    const l = lines({ playerRating: false });
    expect(l.some((x) => x.startsWith("⭐") || x.startsWith("🏆"))).toBe(false);
  });

  it("attendance off: no playing, bench, list or friend lines; help says tag me", () => {
    const l = lines({ attendance: false });
    for (const e of ["✅", "🪑", "📋", "👥"]) expect(l.some((x) => x.startsWith(e))).toBe(false);
    // Ratings need confirmed players, which a club without attendance has not.
    expect(l.some((x) => x.startsWith("⭐"))).toBe(false);
    expect(l[l.length - 1]).toBe("❓ Anything else: tag me in the group (for example *@Match Time help*), or message me *help* here.");
  });

  it("payments: card only, bank only, off", () => {
    expect(lines({ payLinks: "card" })).toContain("💷 *Match fees:* after each game I DM you a link to pay by card.");
    expect(lines({ payLinks: "bank" })).toContain("💷 *Match fees:* after each game I DM you a link to pay by bank.");
    expect(lines({ payLinks: "off" }).some((x) => x.startsWith("💷"))).toBe(false);
  });

  it("reminders and teams off: no lines", () => {
    const l = lines({ reminders: false, teamBalancing: false });
    expect(l.some((x) => x.startsWith("⏰") || x.startsWith("⚖️"))).toBe(false);
  });

  it("rolling squad: the same squad each week wording", () => {
    expect(lines({ rollingSquad: true }).find((x) => x.startsWith("✅"))).toMatch(/^✅ \*Playing:\* this group keeps the same squad each week/);
  });

  it("house rules: no em or en dashes, never 'waiting list', no time-of-day greeting, in every combination", () => {
    const combos: Partial<GroupHelloSettings>[] = [
      {},
      { bench: false },
      { organisersPick: true },
      { organisersAnnounce: true },
      { squadMode: "monthly" },
      { squadMode: "monthly", organisersPick: true },
      { rollingSquad: true },
      { rollingSquad: true, organisersPick: true },
      { squadFromList: true },
      { attendance: false },
      { momByOrganisers: true },
      { dropOutDeadline: { day: 1, time: "21:00" }, listPublish: { day: 2, time: "20:00" } },
    ];
    for (const lang of ["en", "tr"]) {
      for (const c of combos) {
        const text = composeWelcomeDm(input(c, { lang }));
        expect(text).not.toMatch(/[–—]/);
        expect(text).not.toMatch(/waiting list|bekleme listesi/i);
        expect(text).not.toMatch(/good (morning|afternoon|evening)|günaydın|iyi akşamlar/i);
      }
    }
  });
});

describe("composeWelcomeDm: Turkish", () => {
  it("Sutton's combination in Turkish", () => {
    expect(composeWelcomeDm(input({}, { lang: "tr", games: [{ name: "Salı 7'li", time: "21:30" }] }))).toBe(
      [
        "👋 *Sutton Football Club* grubuna hoş geldin, Liam! Ben MatchTime, Salı 7'li maçını (saat 21:30) düzenlemeye yardım ediyorum. Nasıl işlediğini anlatayım:",
        "",
        "✅ *Oynamak:* grupta *VARIM* ya da *YOKUM* yaz, beni etiketlemene gerek yok. Kadrodaysan ✅, yedekteysen 🪑, çıktıysan 👋 ile tepki veririm. Emin değil misin? *Belki* yaz, maçtan yaklaşık 24 saat önce sana sorarım.",
        "🪑 *Yedek:* kadro dolunca geç gelen *VARIM* yedeğe yazılır, biri çıkarsa yedekteki ilk kişi kadroya geçer.",
        "📋 *Liste:* kadro dolup yedekte 3 kişi olana kadar her gün saat 17:00'de gruba gönderirim.",
        "⚖️ *Takımlar:* maç günü beni etiketleyip iste (örneğin *@Match Time takımları kur*), iki dengeli takım kurayım.",
        "⭐ *Puanlar ve maçın oyuncusu:* her maçın ertesi sabahı sana özelden bir bağlantı gönderirim; diğerlerini puanlar, en iyi oynayanı seçersin.",
        "💷 *Maç ücretleri:* her maçtan sonra sana kart ya da banka ile ödemen için bir bağlantı gönderirim.",
        "👥 *Arkadaş getirmek:* grupta söyle, ona göndermen için sana özelden bir bağlantı yollarım.",
        "⏰ *Hatırlatma:* beni etiketleyip ne zaman istediğini yaz (örneğin *@Match Time perşembe hatırlat*), o zaman sana özelden yazarım.",
        "",
        "❓ Başka bir şey için: grupta *@Match Time yardım* diye etiketle ya da buradan bana *yardım* yaz.",
      ].join("\n"),
    );
  });

  it("several games in Turkish: this group's games", () => {
    expect(composeWelcomeDm(input({}, { lang: "tr", games: [] })).split("\n")[0]).toContain("bu grubun maçlarını düzenlemeye");
  });
});

describe("welcomeDmDecision: who gets it", () => {
  const base = { join: "first" as const, role: "PLAYER", hasPhone: true, superadmin: false };

  it("never to a MatchTime superadmin, whatever his role in the club", () => {
    expect(welcomeDmDecision({ ...base, superadmin: true })).toEqual({ send: false, skip: "superadmin" });
  });

  it("a first-time joiner, known or a brand-new number, gets it", () => {
    expect(welcomeDmDecision(base)).toEqual({ send: true });
    expect(welcomeDmDecision({ ...base, join: "new" })).toEqual({ send: true });
  });

  it("a member coming back after leaving does not", () => {
    expect(welcomeDmDecision({ ...base, join: "rejoined" })).toEqual({ send: false, skip: "rejoined" });
  });

  it("a member who was already active (a later sighting) does not", () => {
    expect(welcomeDmDecision({ ...base, join: "already-active" })).toEqual({ send: false, skip: "already-active" });
  });

  it("never to organisers (owner or admins)", () => {
    expect(welcomeDmDecision({ ...base, role: "OWNER" })).toEqual({ send: false, skip: "organiser" });
    expect(welcomeDmDecision({ ...base, role: "ADMIN" })).toEqual({ send: false, skip: "organiser" });
  });

  it("never without a phone", () => {
    expect(welcomeDmDecision({ ...base, hasPhone: false })).toEqual({ send: false, skip: "no-phone" });
  });
});

describe("sweepMayWelcome: the sweep never turns a roster read into a blast", () => {
  const now = new Date("2026-12-10T18:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 3600 * 1000);

  it("the club's previous successful read within the last 7 days, a handful of first joins: yes", () => {
    expect(WELCOME_SWEEP_FRESH_DAYS).toBe(7);
    expect(sweepMayWelcome({ lastSweepAt: daysAgo(1), now, firstJoins: 1 })).toBe(true);
    expect(sweepMayWelcome({ lastSweepAt: daysAgo(6.9), now, firstJoins: WELCOME_BATCH_MAX })).toBe(true);
  });
  it("a club never read, or last read more than 7 days ago: no (the people found may have been there for weeks)", () => {
    expect(sweepMayWelcome({ lastSweepAt: null, now, firstJoins: 1 })).toBe(false);
    expect(sweepMayWelcome({ lastSweepAt: daysAgo(7.1), now, firstJoins: 1 })).toBe(false);
  });
  it("more than the limit at once, or none: no", () => {
    expect(WELCOME_BATCH_MAX).toBe(3);
    expect(sweepMayWelcome({ lastSweepAt: daysAgo(1), now, firstJoins: WELCOME_BATCH_MAX + 1 })).toBe(false);
    expect(sweepMayWelcome({ lastSweepAt: daysAgo(1), now, firstJoins: 0 })).toBe(false);
  });
});

describe("joinEventMayWelcome: one join event carrying many first joiners is a bulk add, not joins", () => {
  it("up to 3 first joiners in one event: yes; more: nobody; none: no", () => {
    expect(joinEventMayWelcome(1)).toBe(true);
    expect(joinEventMayWelcome(WELCOME_BATCH_MAX)).toBe(true);
    expect(joinEventMayWelcome(WELCOME_BATCH_MAX + 1)).toBe(false);
    expect(joinEventMayWelcome(0)).toBe(false);
  });
});

describe("the send-time check on a held welcome", () => {
  it("the job's aboutKey names the club and the person", () => {
    expect(parseWelcomeAboutKey("welcome-dm:org1:user1")).toEqual({ orgId: "org1", userId: "user1" });
    expect(parseWelcomeAboutKey("m1:fee-confirm")).toBeNull();
    expect(parseWelcomeAboutKey(null)).toBeNull();
    expect(parseWelcomeAboutKey("welcome-dm:org1")).toBeNull();
  });

  it("still an active ordinary member: send", () => {
    expect(welcomeJobVerdict({ membership: { role: "PLAYER", leftAt: null }, superadmin: false })).toBe("send");
  });

  it("left the group (or the club) before it went: drop", () => {
    expect(welcomeJobVerdict({ membership: { role: "PLAYER", leftAt: new Date() }, superadmin: false })).toBe("drop");
    expect(welcomeJobVerdict({ membership: null, superadmin: false })).toBe("drop");
  });

  it("made an organiser meanwhile, or a superadmin: drop", () => {
    expect(welcomeJobVerdict({ membership: { role: "ADMIN", leftAt: null }, superadmin: false })).toBe("drop");
    expect(welcomeJobVerdict({ membership: { role: "PLAYER", leftAt: null }, superadmin: true })).toBe("drop");
  });
});

describe("welcomeDmKey: once per player per club", () => {
  it("names the club and the person, nothing else", () => {
    expect(welcomeDmKey("org1", "user1")).toBe("welcome-dm:org1:user1");
    expect(WELCOME_DM_KIND).toBe("welcome-dm");
  });
});

describe("welcomeDmSendAfter: 22:00 to 08:00 London is held until 08:00", () => {
  it("daytime (GMT): at once", () => {
    expect(welcomeDmSendAfter(new Date("2026-12-10T18:12:00Z"))).toBeNull();
    expect(welcomeDmSendAfter(new Date("2026-12-10T08:00:00Z"))).toBeNull();
    expect(welcomeDmSendAfter(new Date("2026-12-10T21:59:00Z"))).toBeNull();
  });

  it("22:00 GMT: held to 08:00 the next day", () => {
    expect(welcomeDmSendAfter(new Date("2026-12-10T22:00:00Z"))?.toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });

  it("after midnight GMT: held to 08:00 the same day", () => {
    expect(welcomeDmSendAfter(new Date("2026-12-11T03:30:00Z"))?.toISOString()).toBe("2026-12-11T08:00:00.000Z");
    expect(welcomeDmSendAfter(new Date("2026-12-11T07:59:00Z"))?.toISOString()).toBe("2026-12-11T08:00:00.000Z");
  });

  it("BST: 22:00 London is 21:00 UTC, and 08:00 London is 07:00 UTC", () => {
    expect(welcomeDmSendAfter(new Date("2026-07-10T20:59:00Z"))).toBeNull();
    expect(welcomeDmSendAfter(new Date("2026-07-10T21:00:00Z"))?.toISOString()).toBe("2026-07-11T07:00:00.000Z");
    expect(welcomeDmSendAfter(new Date("2026-07-11T06:30:00Z"))?.toISOString()).toBe("2026-07-11T07:00:00.000Z");
    expect(welcomeDmSendAfter(new Date("2026-07-11T07:00:00Z"))).toBeNull();
  });

  it("across the clock change: a join at 23:00 on the last Saturday of October (BST) waits for 08:00 GMT on Sunday", () => {
    // 24 Oct 2026 22:00 UTC = 23:00 BST. Clocks go back at 02:00 BST on 25 Oct.
    expect(welcomeDmSendAfter(new Date("2026-10-24T22:00:00Z"))?.toISOString()).toBe("2026-10-25T08:00:00.000Z");
    // 28 Mar 2026: 22:30 GMT Saturday; clocks go forward on Sunday, 08:00 BST = 07:00 UTC.
    expect(welcomeDmSendAfter(new Date("2026-03-28T22:30:00Z"))?.toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });
});
