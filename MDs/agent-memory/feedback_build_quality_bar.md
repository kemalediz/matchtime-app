---
name: build-quality-bar
description: "Kemal's quality bar for big MatchTime builds: modular, no duplication, TDD, sandboxed WhatsApp scenario per behaviour, Playwright, real AI only where the model reads something new, adversarial reviews on risky slices"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-25T00:24:15.376Z
---

For a big feature build (e.g. the local player pool, Oct 2026), Kemal asked for "as perfect and less buggy as possible" and repeated "do not miss my comment about the code quality":

1. Modular, the right architectural patterns: pure rules modules with no I/O plus thin adapters; one source of truth per concept; reuse existing modules; no duplicated logic.
2. A sandboxed WhatsApp conversation test (e2e/sim, the pool DSL in e2e/sim/pool) for EVERY scenario: happy paths, edge cases, abuse, privacy leaks, EN and TR.
3. Playwright for every page and flow, phone and desktop.
4. TDD red, green, refactor.
5. Real paid model runs only where a slice changes what the model reads.

**Why:** he wants big builds shipped with few bugs. On the pool build, independent adversarial reviews of the risky slices (stranger DMs, privacy, money, concurrency) found 40+ real bugs the builders' own tests missed, including one live since before (former admin regaining rights as a partner guest).

**How to apply:** put this bar in every build brief; split work into slices with file ownership; give each risky slice a second adversarial review and verify its findings before fixing; ship each slice behind a flag that is off so live clubs never change. Related: [[feedback-prompt-changes-side-by-side]], [[feedback-cost-report-and-cap]].
