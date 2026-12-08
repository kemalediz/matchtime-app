/**
 * "@Match Time help partners" tells organisers and players how a guest who
 * played joins the club's group (Kemal, 8 Dec 2026), in English and
 * Turkish, only while GUEST_GROUP_INVITE_ENABLED is on (help describes
 * what is live).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHelpReply, type HelpFeatures } from "../onboarding-conversation";
import { GUEST_GROUP_INVITE_TABLES } from "../i18n/guest-group-invite";

const FEATURES = { partners: { active: 1 } } as unknown as HelpFeatures;

afterEach(() => vi.unstubAllEnvs());

describe("help partners: a guest who played joining the group", () => {
  for (const lang of ["en", "tr"] as const) {
    it(`${lang}: organisers hear how they answer, players what may happen`, () => {
      vi.stubEnv("GUEST_GROUP_INVITE_ENABLED", "1");
      expect(buildHelpReply("partners", FEATURES, lang, { audience: "admin" })).toContain(GUEST_GROUP_INVITE_TABLES[lang].help_admin);
      expect(buildHelpReply("partners", FEATURES, lang, { audience: "group" })).toContain(GUEST_GROUP_INVITE_TABLES[lang].help_player);
      expect(buildHelpReply("partners", FEATURES, lang, { audience: "player" })).toContain(GUEST_GROUP_INVITE_TABLES[lang].help_player);
    });
  }

  it("not mentioned while the flag is off", () => {
    vi.stubEnv("GUEST_GROUP_INVITE_ENABLED", "");
    const s = buildHelpReply("partners", FEATURES, "en", { audience: "admin" });
    expect(s).not.toContain(GUEST_GROUP_INVITE_TABLES.en.help_admin);
  });
});
