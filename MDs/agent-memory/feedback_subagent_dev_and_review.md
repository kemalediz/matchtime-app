---
name: feedback_subagent_dev_and_review
description: Always delegate dev/code tasks to a subagent that opens a PR; main thread reviews the code before merging; TDD always
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-08-27T16:59:26.965Z
---

For any **development / code-writing task** (features, fixes, refactors — anything that produces code), **delegate the implementation to a subagent** that does the work on a branch and opens a PR. The main thread (me) then **reviews the code the subagent produced and only merges the PR after that review passes**. Never write+merge dev code straight from the main thread without that review gate.

**TDD always** — red → green → refactor, tests written first, on every change. No feature/fix is "done" without tests (unit + e2e/Playwright; live-LLM validation for anything depending on an LLM verdict). Instruct the subagent to follow red→green→refactor explicitly. See [[project_interaction_contract]] and the Cressoft global TDD rule in CLAUDE.md.

**Why:** Kemal wants a review checkpoint between generation and merge — the subagent generates, the main thread is the reviewer/gatekeeper. Catches bugs the generator misses and keeps the main thread in control of what ships.

**How to apply:**
- Dev task → spawn a subagent (Opus 4.8 default; Fable 5 only for genuinely gnarly work). Have it branch, TDD, push, open a PR.
- Review the diff myself (read the code, run/verify tests green) before merging.
- Quick non-dev ops (a prod data cleanup, a one-off query, reading a config) I still do inline — the rule is about *dev/code* work. See [[feedback_fix_root_cause_not_manual]].
- **Don't stretch the "ops" carve-out** (Kemal pulled me up on this 2026-08-27). A read-only peek or a one-line data flip is ops. A script with real logic that writes to prod is NOT — that goes through a subagent + PR + review like any other code. If I catch myself writing a 40-line `scripts/*.ts` and running it against the live DB, that's the signal I've drifted.
- **Parallel agents MUST get isolated worktrees.** Made this mistake twice (2026-07-20, and again 2026-08-31 with four agents in one checkout). Symptoms: one agent runs `git checkout main` mid-task and another's commit lands on the wrong branch; uncommitted work from three agents piles up in one tree; a shared embedded-Postgres port means one agent's test run wipes another's fixtures. Spawn each with `isolation: "worktree"`, or give each an explicit `git worktree`. Reviewing is also safer from a worktree: never review or test a PR in a checkout other agents are writing to.
- **Prefer the shipped feature over a bypass script.** Once an admin screen exists for a job (e.g. `/admin/block-bookings`, `/admin/matches/bulk`), use it — or drive it in the browser — rather than hand-rolling a script that does the same thing. Bypassing means the real code path never gets exercised and Kemal never sees the UI work.
- After merge, ship end-to-end per [[feedback_ship_workflow]] (push + deploy/Pi-restart + harness).
