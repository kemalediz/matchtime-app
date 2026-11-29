---
name: project-self-in-never-floor-dropped
description: "A self-declared IN from a known squad member is NEVER dropped by the extractor confidence floor; the floor stays for OUT/BENCH and third-party claims (Kemal, 2026-09-16)"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-16T15:23:19.666Z
---

**Kemal's rule, 2026-09-16:** *"self-declared IN from a known squad member should [n]ever be dropped by a confidence floor at all."* Not lowered, not rerouted: no floor applies to that claim shape.

**Why:** on 2026-09-16 Idris posted the single word "in" for next Tuesday. Router: `self_att` (correct). Extractor: sender claim at confidence **0.6**, under the 0.7 floor in `src/lib/pipeline/engine.ts`, so the engine wrote nothing, planned no tick, and he got no acknowledgement. Five other bare INs in the same batch registered fine on the same model (Sonnet 5), so this was one hedged reading, not a model that cannot read "in". The asymmetry: a wrong self-IN costs one tick to undo; a dropped one costs a player his place and his trust. The floor still makes sense where a wrong guess REMOVES someone (OUT/BENCH) or ADDS a third party onto a paid match.

**How to apply:**
- `self` + polarity `IN` + sender resolved to a current club member (`Membership.leftAt == null`) bypasses the confidence floor entirely. Unknown senders keep the floor.
- Kemal also asked whether the global floor should drop 0.7 → 0.5; that is decided on the corpus table of [0.5, 0.7) claims by type, not by taste. Do not lower it globally without those numbers.
- Do NOT "fix" this by prompting the extractor to report higher confidence; that hides the signal.
- Related: the polite hedge "if there is someone who can take my place, then please do" registers as a drop only 2 of 10 (read as contingent). Different mechanism, same family: the pipeline is too willing to do nothing on a message a human reads as unambiguous. See [[project_interaction_contract]], [[feedback_silent_on_failed_reacts]].
