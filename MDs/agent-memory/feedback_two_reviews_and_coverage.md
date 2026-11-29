---
name: feedback-two-reviews-and-coverage
description: "Every MatchTime code change gets ONE fresh code review before shipping; I fix and verify, no follow-up review rounds (Kemal via PA, 2026-11-16, replaces the 2026-11-15 two-review rule); full e2e coverage plan still stands"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-16T12:45:08.011Z
---

**CURRENT RULE (Kemal via CressoftPA, 2026-11-16, replaces the two-review rule):** every code change gets ONE code review by one fresh reviewer agent (Opus, general-purpose, never a fork) before shipping. I fix what it finds, verify the fixes myself (tests, tsc, build, the relevant gates), then ship. **No second reviewer and no follow-up review rounds.**

**Why:** on the night of 15-16 Nov the two-review rule plus repeat rounds spawned 114 reviewer agents (PRs went 5 to 12 rounds); Kemal: it slows development and costs tokens.

**How to apply:** one review per PR, briefed with the diff and the PR goal only, never my conclusions. After fixing, I check the fixes myself rather than sending them back for another review. Keep briefs tight in scope: several of those rounds came from my own over-reach in the briefs (#607 hiding test players everywhere, #610 the "which games?" DM, #611 "paid" in coverage).

Still standing from 2026-11-15: **coverage for all functionality**: Playwright e2e for every web flow and sandboxed WhatsApp conversation tests for every bot flow, made-up people and simulated numbers only, no real WhatsApp sends; risk-ordered plan in the session scratchpad (test-coverage-inventory.md). Cost caps for live runs are in [[feedback-ask-before-live-llm-suites]].

Related: [[feedback-cost-report-and-cap]], [[feedback-build-quality-bar]], [[feedback-cressoftpa-is-kemal]].
