---
name: project-interaction-contract
description: "MatchTime bot behaviour model (2026-06-18) — @Match Time tag contract, conservative-by-default gating, deterministic match selection, tentative follow-up DM, onboarding intro"
metadata: 
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
---

**MatchTime's group-message behaviour was overhauled 2026-06-18 for commercialisation** — the bot is now CONSERVATIVE and PREDICTABLE (acts only when clearly warranted, silent on banter). Guiding principle: **"LLM extracts, code decides."** If asked "why didn't MT respond to X?", it's almost always the interaction contract working as intended.

**The interaction contract** (`src/lib/interaction-contract.ts`, commit `19f43e3`):
- **Tag-free actions:** a player's OWN self-attendance — intents `in`/`out`/`conditional_in`/`replacement_request` with no third-party `registerFor` — plus match-score reports, the admin squad-from-list pipeline, **AND (2026-06-29, PR #4 `bd3305d`) untagged third-party IN-adds** — a `registerFor` whose entries are ALL `action:"IN"` ("Add Rashad", "my mate Kieran's in", "Ayoub snatched that spot"). Kemal chose "auto-register, confidence-gated" over a confirm-prompt. The LLM is biased to register only a CONCRETE present/affirmative NAMED add (DO/DON'T list in the analyzer prompt); future/vague/conditional/lament/question → no register. Live-LLM validated 5/5 on all 9 transcript cases (`e2e/sim/auto-register-adds-live.spec.ts`, `npm run test:sim:live:adds`).
- **Require `@Match Time` tag** (in groups): questions, generate/show teams, stats, reminders, payments, and any op that DROPS/BENCHES/SWAPS-OUT another player (a `registerFor` with any non-IN entry). Untagged → forced `noise` (no action/reply/react). DMs to MT are always treated as directed (no tag needed).
- **Relay guard** (`analyze/route.ts`, PR #4): the "in-intent safety net" no longer force-joins the SENDER when the verdict is a third-party `registerFor` add (`intent:"in"` + `registerAttendance:null` + `registerFor`). Critical now IN-adds are tag-free — a casual "add X" must never silently register the non-playing relayer on a paid match. Genuine self-joins set `registerAttendance:"IN"` so are untouched.
- **Tag detection** (FIXED 2026-06-29, PR #3 `b86c420`): WhatsApp now emits @-mentions as opaque `@lid` JIDs; the old `mentionedIds.includes(selfId)` compared the bot's `@c.us` wid against an `@lid` mention → always false → tagged admin commands were silently dropped as "untagged". Now the Pi computes `botMentioned` via resolved `Contact.isMe` + all bot identity forms (`isSelfMention` in `smart-analysis.ts`), and the server text-fallback (`match time`/`matchtime`/`@mt`) fires whenever `botMentioned !== true` (not just when undefined). See [[project_whatsapp_lid_dms]].
- **Hypothetical/past seatbelt** (`looksLikeHypotheticalOrPast`): "if I was in", "I would've been in", "I was in last week" never become attendance writes even if the LLM slips.

**Deterministic match selection** (`src/lib/registration-match-select.ts` → `selectRegistrationMatch`): every read AND write use the SAME match = soonest active match dated ≥ today, IGNORING fullness/attendanceDeadline, blocked while any non-completed earlier match exists. Fixes the 2026-06-18 bug where a full squad silently rolled new "In"s onto next week's empty match.

**Tentative availability follow-up** (`src/lib/tentative-followup.ts` + `TentativeAvailability` table, commit `a005e69`): a `conditional_in` ("leg's hurting, I'll check closer", "maybe") records a tentative row and schedules a DM at **kickoff − `TENTATIVE_FOLLOWUP_LEAD_MS` (24h, single tunable constant)** asking for a firm in/out (clamped to now+5min if inside the window). Send-time guard skips+resolves if already CONFIRMED/DROPPED/BENCH, squad full, or match done. Dispatches via the existing BotJob/due-posts path (no Pi change). Resolution: a firm IN/OUT in group or DM reply.

**Onboarding intro teaches all this** (commit `7e37dad`): short on-add intro (reply YES/EVERYTHING/named parts), then a feature-aware "How to use me" block at setup-complete via `buildHowToUseMe(features)`, plus an `@Match Time help` fast-path. Only fires for new groups behind `ONBOARDING_AUTOSTART` (see [[project-onboarding-phase1]]).

**Commercialisation safety net:** every incident becomes a permanent test. `e2e/sim/interaction-contract.spec.ts` is seeded with the REAL 2026-06-18 Sutton Lads banter transcript as case #1; classification-sensitive cases are live-validated against the real model (`npm run test:sim:live`). Per the global TDD rule, analyzer/prompt changes MUST be live-validated, not just stubbed.

**Status (2026-06-18 end of day):** Pi redeployed to `7e37dad` (has `botMentioned` forwarding + onboarding history-fetch) — service active. The descriptive onboarding intro + `@Match Time help <topic>` commands shipped (`26c4b8e`, server-side, no Pi change). **Sutton Lads CHURNED** — removed MT from their group during the incident (the rollover + banter bugs that this overhaul fixes, but the fix landed too late for them); org now dormant/paused, data retained (see [[project-sutton-lads-momrating-only]]). Next: prove the whole overhaul on a throwaway 15-player test group (add MT → descriptive intro → conservative behaviour → history-seeded enrichment) before re-approaching any real group.

**Update 2026-11-02 (Kemal, PR #494):** in the players' group NO attendance message needs a tag, from anyone: own IN/OUT/maybe, a teammate in or out, a stated replacement, and the bench. The separate admin-only bench guard in engine.ts ("only an admin may bench X") was kept pending Kemal's decision. Team (Red/Yellow) swaps, questions, payments, reminders still need a tag. HQ still acts only on a real tag.
