---
name: feedback-partner-asks-simple
description: "Partner clubs are on/off only: an active pairing means the club can ask; no \"when to ask\" setting, no automatic asks (Kemal 2026-11-08)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-08T19:43:53.530Z
---

Kemal, 2026-11-08: "I want to get rid of these confusing settings. If it is enabled for a club, it is enabled for all, no automatic calling or anything. It is either on or off."

**Why:** he paired Monday night vets with Sutton FC and FNF and expected it to work; the separate partnerAskWhen=off setting silently blocked the Vets from asking, and the automatic pool ask was a second hidden switch.

**How to apply:** when he says "make X a partner / turn X on", that alone must make it work. Don't add per-club switches or automatic behaviour on top of a feature he describes as on/off; if a hidden setting would block what he asked for, fix it in the same step. Removal PR in flight 2026-11-08 (partnerAskWhen, partnerAskTime, poolAutoAsk, the auto sweep; cut-off and partnerApproval kept). Related: [[feedback-no-string-parsing]].
