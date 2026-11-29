---
name: project_terminal_shortcircuit_bug_class
description: In analyze/route.ts a terminal continue/short-circuit silently deletes every guard below it — three separate incidents on 2026-09-01/03
metadata: 
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-03T13:21:32.634Z
---

`src/app/api/whatsapp/analyze/route.ts` is a long per-message loop of guards, safety
nets and gates. **Any branch that `continue`s (or peels a message out of the batch)
silently skips EVERY guard below it.** This has now caused three separate defects, all
found within two days:

1. **The recruit fast path** (`statsRequestIds.add(m.waMessageId) // peel off the LLM
   batch regardless`) claimed a two-intent message and threw away the attendance half.
   Live incident 2026-09-01: Kemal wrote "Najib is out. We need one more player" and MT
   replied "the squad is already full". Fixed in PR #33 by deleting the regex.
2. **PR #29's guest-name-ask terminal branch** discarded the sender's own
   `registerAttendance` when one message both offered a guest and stated the sender's own
   IN/OUT. Caught in review before merge.
3. **Step 6's engine short-circuit** (PR #44 work) would have bypassed PR #39's
   pasted-roster clamp, re-introducing the exact non-determinism #39 had just fixed.

**Why:** the loop's guards are positional, not declarative. Nothing enforces that a new
short-circuit considers what it skips, and the failure is silent in every case — no
error, no log, just a guard that never runs.

**How to apply:**
- Reviewing ANY new terminal branch in that loop, ask **"what does this `continue`
  skip?"** — not "does the new code do the right thing?". The second question does not
  find this class; the first does. (The step-6 agent stated exactly this after finding
  its own instance.)
- Prefer **not owning** a shape over reimplementing a shipped guard inside the new
  branch. Step 6's fix was to leave any message matching `parsePastedRoster()` to the
  analyzer, where #39's rules already run, rather than duplicating them.
- When a branch legitimately is terminal, enumerate the guards below it in a comment and
  say why each is covered, subsumed, or deliberately not applicable.
- Related: [[project_interaction_contract]], [[feedback_subagent_dev_and_review]].
