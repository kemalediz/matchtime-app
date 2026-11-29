---
name: feedback-fix-root-cause-not-manual
description: "When MT misbehaves on a class of request, fix the code so MT handles it itself — don't do manual one-off prod data surgery / reposts"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

When MT mishandles a request (e.g. 2026-06-09 "swap the colours and keep the same teams" was classified as generate_teams_request and ran a full rebalance), Kemal's priority is the **durable code fix** so MT picks up that *class* of request itself going forward — NOT hand-editing the production DB to patch the single instance.

His words: "fix this going forward these kinds of requests may come and MT should be able to pick them up and apply the instructions, don't do extra stuff."

**Why:** one-off DB surgery doesn't scale, risks wrong reconstructed values (the auto-classifier rightly blocked an agent-reconstructed team-assignment write), and the same bug recurs next week. The fix belongs in the analyzer/handler.

**How to apply:** for a reported MT misbehaviour, default to (1) reproduce/confirm the misclassification, (2) add a deterministic handler/guard or prompt fix so MT handles it, (3) ship. Only do manual prod data correction if the user explicitly asks — present the exact values and get approval first. Keep it scoped: "don't do extra stuff" = don't also repost to the live group, restore old state, etc., unless asked. Pattern example: `handleColorSwapIfApplicable` mirrors `handleTeamSwapIfApplicable` in `src/app/api/whatsapp/analyze/route.ts`. See [[feedback-ship-workflow]].
