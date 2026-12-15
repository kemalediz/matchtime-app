/**
 * THE REFUSED SWAP SAYS SO (2026-09-17).
 *
 * Before this, a swap the fast path could not apply produced no reply
 * at all: `handleTeamSwapIfApplicable` returned null for every refusal,
 * the message went on to the attendance pipeline, and the only thing
 * the owner ever saw was a player dropped (TR26 / TR27). The owner is
 * now told the swap was NOT applied, why, and that nobody was dropped,
 * in the group's language.
 */
import { describe, it, expect } from "vitest";
import { buildSwapRefusedReply } from "../group-copy";
import { buildSwapDeferredReply } from "../group-copy";
import { en } from "../i18n/strings.en";
import { tr } from "../i18n/strings.tr";

// Review of 7b13f781 (T629): an organiser asking before the teams exist is
// told how to make them; a player that the organiser will share them.
describe("who asked: organiser or player", () => {
  it("teams not made, a refused swap", () => {
    const why: SwapRefusal = { reason: "teams-not-generated" };
    expect(buildSwapRefusedReply({ a: "David", b: "Sam", why, lang: "en", organiser: true })).toContain(en.swap_refused_teams_not_generated_organiser);
    expect(buildSwapRefusedReply({ a: "David", b: "Sam", why, lang: "en", organiser: false })).toContain(en.swap_refused_teams_not_generated);
    expect(buildSwapRefusedReply({ a: "David", b: "Sam", why, lang: "tr", organiser: true })).toContain(tr.swap_refused_teams_not_generated_organiser);
    expect(en.swap_refused_teams_not_generated_organiser).toContain("@Match Time generate the teams");
  });

  it("teams not made, a deferred swap", () => {
    expect(buildSwapDeferredReply({ a: "Ali", b: "Sam", lang: "en", organiser: true })).toBe(en.swap_deferred_organiser({ a: "Ali", b: "Sam" }));
    expect(buildSwapDeferredReply({ a: "Ali", b: "Sam", lang: "en", organiser: false })).toBe(en.swap_deferred({ a: "Ali", b: "Sam" }));
    expect(buildSwapDeferredReply({ a: "Ali", b: "Sam", lang: "tr", organiser: true })).toBe(tr.swap_deferred_organiser({ a: "Ali", b: "Sam" }));
    expect(en.swap_deferred_organiser({ a: "Ali", b: "Sam" })).toContain("@Match Time generate the teams");
  });
});
import type { SwapRefusal } from "../team-slot-swap";

const WHYS: SwapRefusal[] = [
  { reason: "unknown-name", name: "Zork" },
  { reason: "ambiguous-name", name: "Omar", candidates: ["Omar One", "Omar Two"] },
  { reason: "teams-not-generated" },
  { reason: "same-player" },
  { reason: "nobody-is-playing" },
  { reason: "receiver-not-confirmed", name: "Baki Aydin" },
  { reason: "both-hold-slots", name: "Elvin Aliyev" },
  { reason: "no-slot-to-move", name: "Elvin Aliyev" },
];

describe("buildSwapRefusedReply", () => {
  it("English: says it did not swap, why, and that nobody was dropped", () => {
    expect(
      buildSwapRefusedReply({ a: "David", b: "Zork", why: WHYS[0], lang: "en" }),
    ).toBe(
      "I haven't swapped *David* and *Zork*. I can't find a player called *Zork* for this match. " +
        "Use the name they're registered under. Nothing changed and nobody was dropped.",
    );
  });

  it("Turkish: the same, in Turkish", () => {
    expect(
      buildSwapRefusedReply({ a: "David", b: "Sait Demir", why: { reason: "teams-not-generated" }, lang: "tr" }),
    ).toBe(
      "*David* ve *Sait Demir* için değişiklik yapmadım. Takımlar henüz çıkmadı, organizatör maçtan önce paylaşacak. " +
        "Hiçbir şey değişmedi, kimse çıkarılmadı.",
    );
  });

  for (const lang of ["en", "tr"] as const) {
    for (const why of WHYS) {
      it(`${lang}: ${why.reason} names what it is about and never says a player was dropped`, () => {
        const text = buildSwapRefusedReply({ a: "David", b: "Sait Demir", why, lang });
        expect(text).toContain("*David*");
        if ("name" in why) expect(text).toContain(`*${why.name}*`);
        if (why.reason === "ambiguous-name") expect(text).toContain("Omar One, Omar Two");
        expect(text).not.toMatch(/[—–]/);
        expect(text).toMatch(lang === "en" ? /nobody was dropped\.$/ : /kimse çıkarılmadı\.$/);
      });
    }
  }

  it("an unknown language falls back to English", () => {
    expect(buildSwapRefusedReply({ a: "A", b: "B", why: { reason: "same-player" }, lang: "xx" })).toMatch(
      /^I haven't swapped/,
    );
  });
});
