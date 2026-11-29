---
name: feedback-no-ops-alert-dms
description: Kemal wants NO routine ops/health alerts by WhatsApp DM or email; put them on an owner dashboard. DMs are reserved for things he must act on (e.g. new-group approvals)
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-28T22:51:53.333Z
---

**Kemal, 2026-09-28:** *"remove these silly matchtime daily messages where it keep saying things I never look at ... These extra messages may prevent me from seeing approval requests for new groups. Also remove these daily emails ... Only put them into a dashboard on the website where i can click and see whenever i want."* He also said the "degraded" alerts were wrong: the group was working fine.

**Why:** he never read them, they buried the messages that matter, and several were false positives (see [[project_whatsapp_layer_outages]], alerting was already parked).

**How to apply:** never add a new ops/health alert that DMs or emails Kemal. Record it for the owner health dashboard (branch `feat/health-to-dashboard`, 2026-09-28). A WhatsApp DM to Kemal is only for something he must decide or do (new-group APPROVE/REJECT, see [[project_baileys_migration]]). Fix false positives at the source rather than alerting louder.
