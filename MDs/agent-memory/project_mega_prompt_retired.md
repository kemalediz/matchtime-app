---
name: project_mega_prompt_retired
description: The 19,850-token mega-prompt was deleted 2026-09-06; every route is now owned by router→extractor→engine→composer with NO fallback, and the revert is git revert
metadata:
  type: project
---

**2026-09-06 (`8dc64fb`, §10 step 8): `SYSTEM_PROMPT` and `analyzeBatch` are deleted.**
Every message now goes router → extractor → engine → composer. `score`, `admin_ops`,
`question` and `balancer` got real owners; `unsure` joined the attendance engine.

**Why it matters, beyond the code:**

- **There is no fallback.** "Fail open" used to mean "the analyzer decides this
  message". It now means **silence plus an operator DM**. Every failure mode changed
  meaning, not just implementation.
- **The revert is `git revert`.** `ROUTER_GATE_ENABLED` and `ATTENDANCE_ENGINE_ENABLED`
  were deleted from the code — a switch whose off position is "nobody handles
  attendance" is not a revert. The four step-7 flags default **ON unless explicitly
  off**. Stale values may still sit in Vercel; they are inert.
- **The bot lost range and gained predictability.** Measured: 38 of 48 tagged questions
  answered, 0 accidental silences, but 10 unanswerable — who hasn't paid, the score
  situation, stats, "what are our options", an unresolvable third party. The mega-prompt
  answered those.

**Watch for:** a new route added without an owner is silently unowned. Anything that
used to lean on the prompt's generality now needs a deterministic answer written for it.

**How to apply:** never describe a route as "handled" without checking it has a wired
owner — step 7 part 1 shipped `runAnswerBatch` with **zero production callers** and its
flags were inert switches for weeks before anyone noticed. Grep for a caller, don't
trust the flag. Related: [[project_interaction_contract]],
[[feedback_dryrun_prompts_before_shipping]], [[project_terminal_shortcircuit_bug_class]].
