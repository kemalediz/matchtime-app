---
name: feedback-cost-report-and-cap
description: "Always report the cost of paid work (calls + $); anything over $2 needs Kemal's approval first (2026-10-21, general rule)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-21T16:30:38.226Z
---

Kemal, 2026-10-21: "You need to always report to me about costs and anything over 2 dollars should be approved by me. Save this as a general rule." Saved globally in ~/.claude/CLAUDE.md too.

**Why:** he saw repeated Playwright runs and could not tell what they cost.

**How to apply:** every update that involved paid work states calls and dollars; say explicitly when something is free. In MatchTime the Playwright/e2e suite pins ANTHROPIC_API_KEY to "" (`e2e/helpers/env.ts` ~283) and its 529s come from a loopback stub, so non-live e2e runs cost $0 in API (verified 2026-10-21). Live runs on the dev key ([[feedback-ask-before-live-llm-suites]]) are still reported, and need his yes before spending more than $2 per run or per task. Put the $2 stop in every subagent brief.
