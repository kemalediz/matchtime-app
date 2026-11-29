---
name: feedback-no-apply-that-queues-messages
description: "Never run an --apply script that queues player DMs or posts without Kemal's explicit go for that run, even if the club is muted"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-03T11:31:49.403Z
---

On 2026-11-03 I started `--apply` on a script that recorded the Vets' 2 Nov game AND queued 11 rating DMs (club muted, so they'd send on unmute). Kemal stopped it mid-run: "don't send the DMs!", "wait for my signal". He also wanted admin-set seeds kept ("that must be Davide").

**Why:** queuing a message is sending it; mute only delays it. He wants to see everything work end to end (sandbox) before players hear anything.
**How to apply:** split data writes from message queuing; show the plan, then wait for an explicit "send" before anything is queued. Never overwrite seeds an admin set. Related: [[feedback_no_fnf_announcements]], [[feedback_build_quality_bar]].
