---
name: feedback-ask-before-live-llm-suites
description: "Live-model test rules: sandbox WhatsApp tests use the real production model+prompts on the dev key; per-feature runs pre-approved under $2, one full-suite run under $20 (2026-11-15); history of the 2026-09 spend"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-18T17:32:09.716Z
---

**Kemal, 2026-09-19:** *"dont run dry runs unless a very major feature which touches the prompts is implemented AND always ask for my approval before running live suites going forward."*

**Why:** September 2026 billed **$184.60** for MatchTime, 74% of his total. `MDs/llm-spend-september-2026.md` MEASURED the split: production made **77** router calls all month (114 analyzed messages, 65 of them noise, one question); the harnesses made about **18,500**. That is **~$3.58 production, ~$181 development**. `e2e/run.ts` calls `loadEnv()` on the repo-root `.env` so the suites use the PRODUCTION key, and the real cost of running MatchTime (about **$4 per club per month**, $0.0037 per message, $0.79 per match week) was invisible underneath our own testing. The expensive days (1, 11, 16, 17 Sept) were commit-heavy days, not match days; 16 Sept was the outage when the bot was down.

**CURRENT RULE (Kemal via CressoftPA, 2026-11-15, same as HomeTenant):**
1. Sandboxed WhatsApp conversation tests use the REAL model, the same model and prompts as production, on `ANTHROPIC_API_KEY_DEV`.
2. A change that touches a feature runs only that feature's sandbox tests with the real model. Pre-approved, capped at $2 per run; stop before crossing it. Report calls and cost every time.
3. Missing sandbox tests get written for ALL bot features (the coverage plan, [[feedback-two-reviews-and-coverage]]), then the full suite runs ONCE. Pre-approved, capped at $20; stop before $20.
4. Made-up players and simulated numbers only, no real WhatsApp sends.
5. Test code also gets a code review (one fresh reviewer since 2026-11-16, see [[feedback-two-reviews-and-coverage]]).
Report: per-feature pass/fail table, failures with a diagnosis traced in code, calls and cost.
Anything outside those two caps still needs Kemal's yes first ([[feedback-cost-report-and-cap]]).

**UPDATE (Kemal, 2026-10-18): "any LLM change should trigger end to end real life tests (paid)".** A change to any prompt or LLM behaviour now ALWAYS gets real paid end-to-end tests on the dev key, without asking first: the failing case(s) once, one full pass of every affected live suite (covering existing behaviours, not just the new one), report calls and cost. What still needs his approval is the prompt change itself (old vs new side by side, [[feedback-prompt-changes-side-by-side]]). Non-LLM changes still never trigger live runs. The text below is the earlier rule, superseded on "ask first" for LLM changes.

**How to apply (pre-2026-10-18).** Both conditions must hold before a live run: the change touches the PROMPTS (router, extractor, composer, classification, a new language), AND Kemal approved that specific run in that conversation. Schema, arithmetic, UI, copy, migrations, crons and refactors never qualify: the seven-slice club-scoped ratings rebuild needed zero live runs. When approved, use the smallest subset that exercises the change and report the number of model calls made.

**Default test plan is the CHEAP one (Kemal, 2026-09-24: "goingforward pick these test plans to keep the costs low").** Propose this shape by default: (1) the known failing case(s) run ONCE, no repeats (Kemal 2026-09-29: "run it only once, no need to run 20"), (2) ONE full pass of the relevant gate, not three, (3) other affected groups once. Say plainly what one pass cannot prove (an occasional miss can slip through) and that it will be caught live. Only propose three-run certification if Kemal asks. Context: router rewrite #132, where a $4.10 three-run plan became a $1.45 one-run plan.

**Do not over-correct.** Unit tests and the Playwright web suite make NO model calls, cost nothing, and stay mandatory on every change (35 web specs, ~30s). The rule in [[feedback_dryrun_prompts_before_shipping]] that a stubbed test cannot prove a prompt is still right; what changed is who decides when to spend the money.

Written into `Cressoft/CLAUDE.md` and `matchtime/CLAUDE.md` on 2026-09-19. A separate development API key is being wired so production spend is legible on its own.
