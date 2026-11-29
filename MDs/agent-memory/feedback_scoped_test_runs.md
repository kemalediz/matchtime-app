---
name: feedback-scoped-test-runs
description: "Run only the tests of the feature a change touches, not the whole suite, when reviewing and shipping (Kemal 2026-10-28)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-09T11:34:32.550Z
---

Kemal (2026-10-28): "If a change is unrelated with a feature, run only those feature tests, not all the entire suite." Said after complaining features took too long to go live (a copy tweak waited ~25 min for my full re-run of web e2e 13 min, sims 5 min, vitest, build).

**Why:** speed to live; the full suite on every change was mostly wasted time and he was testing before deploys landed.

**How to apply:** for each PR, run tsc + build + the unit tests, Playwright specs and sims of the feature(s) the diff touches (and specs that import the changed modules). The full suite is no longer the default for every PR. My interpretation: still run it for wide-reaching changes (shared pipeline, router or extractor prompts, money or billing logic, the messaging layer) where "related" can't be scoped. Put the same scoping in subagent briefs. Paid live-LLM rules ([[feedback-ask-before-live-llm-suites]]) unchanged.

2026-11-07 lesson: scoped runs must ALWAYS include the repo-wide source guards (`src/lib/__tests__/*source-guard*.test.ts`, `wa-number-server-only.test.ts`). #557 passed its scoped run but broke two guards on main because a new file read WA_CLOUD_NUMBER; caught only by the next PR.

2026-11-09 lesson: the unit suite `npx vitest run src/lib src/app` takes ~20s, so run it WHOLE on every PR (scope only the slow e2e/sim/web runs). #563 changed copy and passed its scoped run but broke `copy-golden.test.ts` on main; #566 broke copy-golden, user-merge-schema-coverage (new User-linked column) and inbound-dm-characterisation, all invisible to its scoped run.
