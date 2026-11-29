---
name: project-self-join
description: "Self-join + owner approval for new WhatsApp groups: all 7 slices merged 2026-09-29, flag SELF_JOIN_ENABLED still OFF; Pi deploy of slices 5/6 + #150 pending; live test needs a second phone"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-29T12:57:15.739Z
---

Plan `MDs/self-join-and-approval-plan-2026-09-28.md`. Kemal accepted every section-13 recommendation on 2026-09-29. PRs: #145 (silence rails), #147 (PlatformJob channel, queueOwnerDm limited to approvals), #146 (organiser web: draft club + weekly game + connect code button; MatchTime number server-only), #149 (connect DM), #151 (group add links club as pending, approval DM to Kemal, unsolicited groups auto-left after 48h), #152 (APPROVE/REJECT by DM, /admin/clubs, hello post, cap 8). AI cap #140/#141 gives pending clubs $0.

**Why:** Kemal refuses to publish the MatchTime number; strangers must not be able to get MatchTime into spam groups (WhatsApp ban would hit Sutton too).

**How to apply / state:** `SELF_JOIN_ENABLED` is OFF in prod. Before turning it on: deploy the Pi (`scripts/deploy-pi.sh`, away from Tuesday match time) for #149/#151/#150; set `SELF_JOIN_APPROVER_PHONES` (Kemal's mobile), `MATCHTIME_WA_NUMBER`; MatchTime phone privacy "Groups: Everyone"; run the second-phone test script in PR #152. Sutton is protected (no approvedAt, can't be suspended/left). Open decision #7: a second WhatsApp number for testing. Kemal's first prospect group plays 8-a-side (preset added in #148). See [[feedback_no_ops_alert_dms]].


**UPDATE 2026-10-01:** SELF_JOIN_ENABLED=1 in Vercel prod (Kemal asked), with SELF_JOIN_APPROVER_PHONES=[number removed] (Kemal) and MATCHTIME_WA_NUMBER=[number removed]. In-group self-setup is retired while it is on (decision 4). Kemal testing with another phone number.

**UPDATE 2026-10-05:** self-join copy reworded (#174), F3 learned setup merged off (#196), F2 Pi re-check on re-add live (#194). Club fee billing is live for approved self-join clubs, see [[project-club-fee-billing]].
