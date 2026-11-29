---
name: feedback-one-architecture-all-groups
description: "Every WhatsApp group (players' chat, admin group/HQ, DMs) must use the same analysis pipeline and modules; never build parallel code paths or invent design rules Kemal didn't ask for"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-16T09:35:59.955Z
---

Kemal, 2026-10-16, angry: "Never duplicate the code. Never come up with ideas that you invent and I never told you... Every WhatsApp group should use the same architecture, same idea... use the existing architecture and the modules as much as possible before you invent new modules... don't make it very complicated and [don't] make the LLM prompt [too] long, otherwise it becomes conflicting."

Trigger: the admin-group (HQ) route had been built (slice 2a, 2026-09-30) as "never analysed, never a model call" with exact-string readers, a rule WE invented; so organisers' natural requests in HQ (poster, swaps) silently failed while the players' group understood the same wording via the AI pipeline.

**How to apply:**
- Before building any message handling for a new channel, route it through the existing pipeline (src/app/api/whatsapp/analyze + src/lib/pipeline) with channel context; don't create a parallel module.
- Never introduce design constraints (no-model, deterministic-only, etc.) Kemal didn't ask for; if one seems needed, ask him.
- Keep prompts short and coherent; rewrite whole, never append ([[feedback-rewrite-prompts-not-append]]).
- Related: [[feedback-no-string-parsing]].
- Live-check cost for this HQ rewrite was approved without a cap (2026-10-16); that approval is for this change only.
