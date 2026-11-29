---
name: project-multi-language-turkish
description: "Multi-language support started 2026-09-16, Turkish first, for Erdal's group (target Friday 2026-09-18): Phase 1 = reading Turkish attendance; Phase 2+ = the bot speaking the group's language via Organisation.language"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-16T16:54:00.275Z
---

**Kemal, 2026-09-16 evening:** *"now let's plan and implement the support for whatsapp group with different languages, starting with Turkish."*

**Why now:** Erdal (a Sutton FC player, phone [number removed], stats link issued 2026-09-16) runs a large Turkish-speaking football group and agreed to try MatchTime; Kemal drafted a Turkish promo message for him to share (in Erdal's voice, "Ne dersiniz?" close). Target: Erdal adds the bot Friday 2026-09-18.

**Measured before any change** (`MDs/second-group-readiness-erdal-2026-09-16.md`, REPEAT=10, live): full Turkish sentences already read correctly ("varım", "ben varım", "geliyorum", "gelemiyorum", "bu hafta yokum" 10/10); the BARE forms that dominate real traffic are lost at the Haiku router ("yok", "yokum" routed `none` 10/10; "var" registers 0/10); hedges ("belki", "bakarız", "kesin değil") safely produce no firm IN but no tentative either. Everything the bot SAYS is English; `Organisation` has no language field.

**Three NO-GOs found the same day, all still true unless fixed:**
1. `ONBOARDING_AUTOSTART=1` is ON in prod (memory used to say off) and has never fired (0 sessions); with it on, adding the bot to a new group posts the ENGLISH intro and stalls (Pi flush list frozen at `ready`). Set it to 0 before adding Erdal's group, or fix the flush list. Set-up for Friday = a script like `scripts/enable-sutton.ts` + one Pi restart.
2. Turkish bare forms lost (Phase 1 fixes this).
3. **Two matches from one group is unsupported**: `selectRegistrationMatch` sends every IN to the soonest open match org-wide; "cuma varım" landed on Tuesday. Erdal's group runs two matches; Friday must be ONE fixture, said plainly to him.

**Plan (in flight 2026-09-16 evening):**
- Phase 1 (Fable agent): language line + Turkish examples in router and attendance extractor prompts; Turkish vocabulary in the deterministic floor (`gate.ts` FLOOR_IN/FLOOR_OUT); "belki" → tentative like English "maybe". Acceptance: bare forms 10/10, hedges 0 firm of 30, and the English veto metric (attendance-routed-`none` over 373 gold messages, 3 live runs) stays 0, 0, 0.
- Phase 2+ (design agent): `Organisation.language` (default "en"), typed per-language string table with English fallback and a missing-key build failure for deterministic composers; a language instruction for LLM-composed chases/answers; composition guards taught Turkish; Sutton stays "en" byte-identical (prove with snapshot tests). Design doc: `MDs/multi-language-design-2026-09-16.md`.

**How to apply:** never let a Turkish string be model-authored where a number or name is involved (§6.4 composition rule holds per language). Kemal is a native speaker and reviews the Turkish string file himself. See [[project_self_in_never_floor_dropped]], [[project_interaction_contract]], [[project_onboarding_phase1]].

**Progress + decisions, 2026-09-16/17:**
- Merged: Phase 0 `43f203a` (#92: `Organisation.language` column applied to prod BEFORE deploy, `src/lib/i18n/` skeleton, 178-case English golden snapshot `src/lib/i18n/__tests__/__snapshots__/copy.en.snap`, eight bare `format()` UTC bugs fixed), Phase 1 `5833f35` (#90: Turkish reading; bare var/yok/yokum 10/10; hedges → tentative; English veto 0,0,0 after a "Zeeshan OUT" regression was sent back once).
- Kemal's decisions: **"sen" in DMs, plural imperatives in the group**; he reviews `src/lib/i18n/strings.tr.ts` only once Phase 2 is COMPLETE; **Erdal = one fixture for now** (two matches per group stays unsupported). Erdal is only talking to his group Friday; the bot is added after that.
- Phase 2 (group-facing Turkish copy) started 2026-09-17 in slices: week-one subset → rest of group copy → LLM chases. English golden must pass unchanged on every PR.
- Onboarding flag: Kemal decided (2026-09-17) to KEEP `ONBOARDING_AUTOSTART=1` and have self-setup fixed properly (reply flush list, getChatById snapshots, language detection + Turkish copy/parsing, session shadowing, a short intro). He will add MatchTime to Erdal's group himself, and must NOT add it until the fix is merged, deployed to the Pi, and proven on a throwaway test group he creates (the agent writes the live test plan).
- 2026-09-17: self-setup fixed and deployed (`ba5d3d4`, #94; `OnboardingSession.language` column applied to prod first); Phase 2 merged as one PR (`99c16b0`, #96, 139 keys; #93/#95 closed as superseded). **Kemal reviewed the Turkish (copy.tr.snap, onboarding.tr.snap, strings.tr.ts) and approved it with no changes.** In flight: Turkish team commands (one form per action, understood by the router/extractor) and Phase 3 (all private DMs in Turkish, "sen" register; reminder labels; legacy setup; DM reply vocabulary; the English intro_attendance 👍→✅ fix as a deliberate English byte change). Still waiting on Kemal: the throwaway-group live test of self-setup before Erdal's group.
- 2026-09-17 later: Turkish team commands merged (`ad63784`, #97: one form each, all tagged: `takımları kur`, `takımları yeniden kur`, `takımları göster`, `X ile Y'yi değiştir`, `renkleri değiştir`); Phase 3 merged (`5d0962f`, #98: every player DM in the match org's language, "sen"; Turkish fee confirm evet/tamam/✅/hayır, "harika maç 👍" releases nothing; "hepsi 8" = £8 each, "toplam 104" splits; English changed only in the deliberate 👍→✅ intro sentence). Everything a player sees is now Turkish for a `tr` org; still English: admin-only notices and the Pi's voice-note/photo reply.
- In flight: fix for a LIVE English bug found by #97 (an unapplied "@Match Time swap X and Y" falls through to attendance and DROPS X, 10/10); Q&A given pre-rendered Turkish day names (one answer said Cumartesi for a Friday); `STATS_REQUEST` regex converted to a model-read question topic so "istatistiklerim" works.
