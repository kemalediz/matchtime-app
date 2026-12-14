/**
 * A STRANGER'S DM GETS ONE WELCOME (Kemal, 14 Dec 2026, T606 part B): the
 * pure rules. Who may be answered at all (a person's own number, never a
 * group, a status broadcast, a channel or MatchTime's own number), who is a
 * stranger (no club of any kind, no player list profile, no sign-up or
 * club connect under way), which language, and the rolling 7 day limit.
 * Facts in, decisions out: no database, no model, no clock of its own.
 */
import { describe, expect, it } from "vitest";
import {
  STRANGER_WELCOME_KIND,
  STRANGER_WELCOME_WINDOW_MS,
  decideStrangerWelcome,
  isStranger,
  strangerWelcomeAddress,
  strangerWelcomeKeyPrefix,
  strangerWelcomeLang,
} from "../stranger-welcome-rules";

const BOTS = ["447700900001", "447700900002"];
const NOW = new Date("2026-12-14T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

describe("who may be answered at all", () => {
  it("a person's own number, as the Pi forwards it (digits)", () => {
    expect(strangerWelcomeAddress({ phone: "447700900777", botNumbers: BOTS })).toEqual({ ok: true, digits: "447700900777", numbers: ["447700900777"] });
  });

  it("the envelope's alternate phone when the chat id gave none; the same number twice is one number", () => {
    expect(strangerWelcomeAddress({ phone: "", altPhone: "905321234567", botNumbers: BOTS })).toEqual({ ok: true, digits: "905321234567", numbers: ["905321234567"] });
    expect(strangerWelcomeAddress({ phone: "447700900777", altPhone: "+44 7700 900777", botNumbers: BOTS })).toEqual({ ok: true, digits: "447700900777", numbers: ["447700900777"] });
  });

  it("two different numbers on one envelope: unsure who he is, so nobody is answered (review item 6)", () => {
    expect(strangerWelcomeAddress({ phone: "447700900777", altPhone: "447700900778", botNumbers: BOTS })).toEqual({ ok: false, why: "unsure" });
  });

  it("a 'phone' that is really his LID is not a number to answer (review item 6)", () => {
    expect(strangerWelcomeAddress({ phone: "123456789012345", lid: "123456789012345@lid", botNumbers: BOTS })).toEqual({ ok: false, why: "not-a-person" });
    expect(strangerWelcomeAddress({ phone: "", altPhone: "123456789012345", lid: "123456789012345:12@lid", botNumbers: BOTS })).toEqual({ ok: false, why: "not-a-person" });
    // A LID that is not his number changes nothing.
    expect(strangerWelcomeAddress({ phone: "447700900777", lid: "123456789012345@lid", botNumbers: BOTS }).ok).toBe(true);
  });

  it("no usable phone (an @lid sender with no resolved number): nobody to answer", () => {
    expect(strangerWelcomeAddress({ phone: "", botNumbers: BOTS })).toEqual({ ok: false, why: "no-phone" });
    expect(strangerWelcomeAddress({ phone: undefined, altPhone: null, botNumbers: BOTS })).toEqual({ ok: false, why: "no-phone" });
    expect(strangerWelcomeAddress({ phone: "12", botNumbers: BOTS })).toEqual({ ok: false, why: "no-phone" });
  });

  it("never a group, a status broadcast, a newsletter or channel, or any JID", () => {
    for (const phone of [
      "120363025246125486@g.us",
      "447700900123-1600000000",
      "447700900123-1600000000@g.us",
      "status@broadcast",
      "120363123456789012@newsletter",
      "123456789012345@lid",
      "447700900777@s.whatsapp.net",
      "120363025246125486",
    ]) {
      expect(strangerWelcomeAddress({ phone, botNumbers: BOTS }).ok, phone).toBe(false);
    }
    // A JID in the alternate field is refused just the same.
    expect(strangerWelcomeAddress({ phone: "", altPhone: "status@broadcast", botNumbers: BOTS }).ok).toBe(false);
  });

  it("never MatchTime's own numbers (the club number or the official one)", () => {
    expect(strangerWelcomeAddress({ phone: "447700900001", botNumbers: BOTS })).toEqual({ ok: false, why: "own-number" });
    expect(strangerWelcomeAddress({ phone: "+44 7700 900002", botNumbers: BOTS })).toEqual({ ok: false, why: "own-number" });
    expect(strangerWelcomeAddress({ phone: "447700900777", altPhone: "447700900001", botNumbers: BOTS })).toEqual({ ok: false, why: "own-number" });
  });
});

describe("who is a stranger", () => {
  const none = { liveMemberships: 0, poolProfiles: 0, organiserRecords: 0, signUpCodes: 0, usersNeverInAClub: 0, aliasMatches: 0 };

  it("nothing of any kind on record: a stranger", () => {
    expect(isStranger(none)).toBe(true);
  });

  it("any live membership (ordinary or guest) is not a stranger", () => {
    expect(isStranger({ ...none, liveMemberships: 1 })).toBe(false);
  });

  it("any player list profile (any status) or pending sign-up for his number is not a stranger", () => {
    expect(isStranger({ ...none, poolProfiles: 1 })).toBe(false);
  });

  it("an organiser mid club connect or setup is not a stranger", () => {
    expect(isStranger({ ...none, organiserRecords: 1 })).toBe(false);
  });

  it("a web sign-up code ever asked for his number (PhoneOtp, used or not) is not a stranger (review item 6)", () => {
    expect(isStranger({ ...none, signUpCodes: 1 })).toBe(false);
  });

  it("a User row that was never in any club (mid sign-up or setup on the web) is not a stranger (review item 6)", () => {
    expect(isStranger({ ...none, usersNeverInAClub: 1 })).toBe(false);
  });

  it("his LID known from a club connect or a group add is not a stranger (review item 6)", () => {
    expect(isStranger({ ...none, aliasMatches: 1 })).toBe(false);
  });
});

describe("the language", () => {
  it("Turkish only for a +90 number, English for everyone else", () => {
    expect(strangerWelcomeLang("905321234567")).toBe("tr");
    expect(strangerWelcomeLang("447700900777")).toBe("en");
    expect(strangerWelcomeLang("4915112345678")).toBe("en");
    // A 90 inside the number is not the country code.
    expect(strangerWelcomeLang("447790900777")).toBe("en");
  });
});

describe("at most one welcome per number per rolling 7 days", () => {
  const prefix = strangerWelcomeKeyPrefix("447700900777");

  it("the key names the number, closed by a separator so one number is never another's prefix", () => {
    expect(prefix).toBe("stranger-welcome:447700900777:");
    expect(STRANGER_WELCOME_KIND).toBe("stranger-welcome");
    expect(STRANGER_WELCOME_WINDOW_MS).toBe(7 * DAY);
  });

  it("never welcomed: the first key", () => {
    expect(decideStrangerWelcome({ digits: "447700900777", newest: null, now: NOW })).toEqual({ send: true, key: `${prefix}1` });
  });

  it("welcomed less than 7 days ago: nothing", () => {
    for (const ago of [0, 1000, DAY, 6 * DAY, 7 * DAY - 1]) {
      expect(decideStrangerWelcome({ digits: "447700900777", newest: { key: `${prefix}1`, createdAt: new Date(NOW.getTime() - ago) }, now: NOW }), String(ago)).toEqual({
        send: false,
        why: "welcomed-recently",
      });
    }
  });

  it("7 days or more since the last one: the next key, so two racing requests claim the same one and only one wins", () => {
    expect(decideStrangerWelcome({ digits: "447700900777", newest: { key: `${prefix}1`, createdAt: new Date(NOW.getTime() - 7 * DAY) }, now: NOW })).toEqual({
      send: true,
      key: `${prefix}2`,
    });
    expect(decideStrangerWelcome({ digits: "447700900777", newest: { key: `${prefix}5`, createdAt: new Date(NOW.getTime() - 30 * DAY) }, now: NOW })).toEqual({
      send: true,
      key: `${prefix}6`,
    });
  });

  it("a newest row in the future (clock skew) still counts as recent", () => {
    expect(decideStrangerWelcome({ digits: "447700900777", newest: { key: `${prefix}1`, createdAt: new Date(NOW.getTime() + DAY) }, now: NOW }).send).toBe(false);
  });

  it("a key whose counter cannot be read never reuses a key: it is skipped over", () => {
    const d = decideStrangerWelcome({ digits: "447700900777", newest: { key: `${prefix}x`, createdAt: new Date(NOW.getTime() - 8 * DAY) }, now: NOW });
    expect(d.send).toBe(true);
    if (d.send) expect(d.key).not.toBe(`${prefix}x`);
  });
});
