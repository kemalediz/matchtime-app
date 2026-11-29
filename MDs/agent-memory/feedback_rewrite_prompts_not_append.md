---
name: feedback-rewrite-prompts-not-append
description: "When a change needs a prompt to understand something new, rewrite the whole prompt clearly; never append rules/examples to the end. A rewrite widens the live check to every existing behaviour"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-16T23:38:33.302Z
---

**Kemal, 2026-09-23:** *"when you do these changes do not make the prompt bigger and huge by always adding to the end, no, redo the entire prompt and make it clearer and explain what is needed much better"*

**Why:** it came after the third group stats answer in two days that discarded part of the question ("ratings" and "top 10" on 09-22; "the last 1 year" answered as 30 days on 09-23). Patched prompts define fields in several places, contradict themselves, and pile examples at the bottom by date.

**How to apply:** every brief that touches a prompt (router, extractor, composer, generic stats) must say "rewrite the prompt as a whole": one explanation of the task, each field defined once with when to leave it empty, each ruling stated once, examples grouped by meaning with English and Turkish side by side, before/after size reported, kept above the prompt-cache floor. **Because a rewrite can regress anything the prompt already did, the live check must cover every existing behaviour of that prompt, not just the new case**, and the approval request to Kemal must say so and size the budget to match (see [[feedback_ask_before_live_llm_suites]]). Written into `matchtime/CLAUDE.md` (commit `8fc2128`).

**Reinforced 2026-10-17 (Kemal):** "the prompts should be clean, instructive, not excessive and conflicting." The manager reads every changed prompt in full before merging (each rule once, no contradictions, no example piles, no longer than needed) and sends it back if not. Note the router prompt is deliberately kept UNDER Haiku's 4,096-token cache minimum (cost reason recorded in cache-threshold.test.ts); "keep it above the cache floor" applies to prompts that are meant to be cached.

**Refined 2026-10-31 (Kemal):** a small additive patch is acceptable only when it is quite small AND cannot change or conflict with any other behaviour; otherwise read the whole prompt and rewrite it. Same message restated the bar: TDD, sandboxed WhatsApp scenarios replicating every scenario, run the tests around the changed area, modular code, no spaghetti (see [[feedback-build-quality-bar]]).
