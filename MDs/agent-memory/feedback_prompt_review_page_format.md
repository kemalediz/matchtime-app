---
name: feedback-prompt-review-page-format
description: "Kemal liked the prompt-approval page format (old vs new columns, meaning changes, live tests with calls and cost); reuse it for every prompt change"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-18T18:26:40.653Z
---

Kemal, 2026-10-18, on the payment-claim prompt review page (artifact RmQEjuyTv5atXtXSKWmPc4): "brilliant presentation, do this for other LLMs starting in priority".

The format that worked, one HTML artifact per prompt change:
- title + one line on what the model call does, PR number, "needs your approval";
- sizes old vs new (chars, % shorter), model;
- numbered "what changed in meaning" list (behaviour, not wording);
- old and new prompt in two columns (stack on phone), system prompt plus the user turn filled with the real incident case;
- live tests table: run, result, calls, cost, total.

**How to apply:** use it for every prompt change ([[feedback-prompt-changes-side-by-side]]). Priority order from the 2026-10-18 audit: payment claim (done) -> match availability DM -> question extractor -> fee confirm; router and attendance extractor last; DM intent / DM Q&A / chase composer need redesign into the shared pipeline, not a prompt polish.
