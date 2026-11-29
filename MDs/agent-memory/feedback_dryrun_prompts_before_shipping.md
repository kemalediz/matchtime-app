---
name: feedback_dryrun_prompts_before_shipping
description: Kemal rates dry-running prompts against live state as the best way to test LLM behaviour; do it before shipping prompt changes, and report the raw output
metadata:
  type: feedback
---

Kemal, 2026-09-05, on being shown live composed output rather than a passing test:
**"this is very good way of testing if prompts are working."**

He is anxious about bugs reaching the Sutton FC group because it is the only live
group using MatchTime. A green unit test does not settle that for him; seeing the
actual text the model produces does.

**Why:** stubbed tests validate the verdict you assumed. LLM defects here are
non-deterministic and only show up over repeats: a 1-in-6 flip looks perfectly
green on a single run. Two real defects were found this way that no test in the
repo caught, one of which (`for on Tue 8 Sept 21:30's 7-a-side`) had been shipping
in match-day copy.

**How to apply:**
- For any prompt or LLM-classification change, run `scripts/dryrun-pipeline.ts`
  against live production state before shipping. Zero writes, costs real money,
  `REPEAT=n` for stability, `CHASES=1` for the five scheduled-chase kinds.
- **Repeat it.** A single run proves nothing about a probabilistic system. Report
  counts ("0 of 15 wrote"), never "it works".
- Paste the raw composed text into the reply. He reads the output, not the summary.
- When a case comes back unstable, say so with the split rather than rounding it
  to a pass.
- Watch the harness setup itself: two of my first cases silently tested nothing
  because the player named in the message was not actually in the staged squad.
- Related: [[feedback_subagent_dev_and_review]], [[project_interaction_contract]].
