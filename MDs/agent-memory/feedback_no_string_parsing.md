---
name: feedback-no-string-parsing
description: "Don't make MatchTime understand people via exact-phrase/regex matching; natural requests must be understood (router/model), not keyword lists"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-09T15:27:30.786Z
---

Kemal, 2026-10-16 (said "so many times"): "do not use string parsing as a general rule, and you are still doing it."
Trigger: FNF admins asked in HQ for a poster in their own words; the HQ graphics command only accepted the exact whole message "poster" / "team sheet" (src/lib/admin-group-graphics.ts parseGraphicsCommand), so nothing happened and nobody got a reply.

**Why:** real organisers and players write naturally; exact-string commands silently fail and make the product look broken.

**Tightened 2026-10-29 (Vets MNF monthly lists):** Kemal: "I don't want to use string patterns or string split and trying to understand what's going on by checking the string... I think LLM is needed there." A pasted list is NOT exempt: people never obey a format, so the model reads the whole list (numbering, sections, notes) and code only acts on its structured output. Every reading step must get enough of the group's recent messages as context to understand "like a human reading the group"; commands still need the @MatchTime tag, but understanding does not depend on phrasing. Only genuine codes (OTP digits, link tokens) stay deterministic.

**Tightened again 2026-10-30 (after the FNF HQ fixes #467/#468):** Kemal: "I don't want any string parsing at all." Fixing only the parser that broke is not enough: when a fix leaves other string parsers in production, remove them too (whole-codebase sweep), and say so in the report rather than listing them as "left alone".

**Tightened 2026-11-09 (David benched Davide):** NAME MATCHING counts too. resolvePerson's spelling "near miss" turned "David - Kemal's son" into member Davide and benched the owner. Kemal: "never use String matching i though you were already using AI for this". Who a named person is must be decided by the model with the club roster (ids, names, aliases) as context; code only validates the returned id. No exact, alias, prefix or edit-distance name matching in code for message handling (#570 removed the guesses; the model-picks-from-roster build followed).

**How to apply:** when a feature needs to understand what someone asked, route it through the model-based understanding (router/classifier) with recent-message context rather than adding phrase lists, regexes or string splits; code may gate only on facts (who sent it, what match is upcoming). Prefer making things happen automatically instead of requiring a command at all (e.g. the team sheet goes out on YES). Flag existing exact-phrase commands as debt when found. Prompt changes still need Kemal's approved live check ([[feedback-ask-before-live-llm-suites]]).
