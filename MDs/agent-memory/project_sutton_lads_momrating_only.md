---
name: project-sutton-lads-momrating-only
description: Sutton Lads CHURNED 2026-06-18 — removed MatchTime from their WA group after an incident; org now dormant (paused, data retained). Had full squad tracking 2026-06-12→18. Note the attendance-off gate that still exists for other MoM-only orgs
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

**Sutton Lads** (org `cmplc3znw0000719kj8f1gkon`, WA group `120363258429151096@g.us`).

**⚠️ CHURNED 2026-06-18 — DORMANT.** The group **removed MatchTime** after an incident where the bot scrapped/regenerated teams and then started asking "silly questions about next week's availability" (root cause: full-squad rollover + banter mis-classification — both fixed same day in the interaction-contract overhaul, but the fix landed AFTER they left). Org is **paused** (`whatsappBotEnabled=false`), all data **retained/dormant** (Kemal's call 2026-06-18: leave it, don't wipe), 0 pending BotJobs. Not an active client; do NOT treat it as live. Recoverable only by a fresh re-add. The flag state below describes what it HAD while active (2026-06-12→18).

**As of 2026-06-12 it has FULL squad tracking enabled** (mirrors Sutton FC `cmnnwhdx30000zfr85q18lyy9` **minus payments**), at Amir's request. Flags now: `featureAttendance=true`, `featureBench=true`, `featureTeamBalancing=true`, `featureReminders=true`, `featureMomVoting=true`, `featurePlayerRating=true`, `featureStatsQa=true`, `featureSquadFromList=false` (moved from paste-the-list to real IN/OUT). Payments stay OFF (`paymentCollectionEnabled=false`, `paymentTrackingEnabled=false`) — they pay at the venue. A plain-English announcement was posted to the group when this was switched on.

**History — it WAS "MoM + ratings only" (no attendance) until 2026-06-12.** Don't assume it's still that. The earlier `featureSquadFromList=true` paste-list mode is now off.

The attendance-off machinery still exists in code for *any* MoM-only org (it just no longer applies to Lads now that `featureAttendance=true`): the `ATTENDANCE_OFF_OVERRIDE` block in `src/lib/message-analyzer.ts` + the verdict-loop guard in `src/app/api/whatsapp/analyze/route.ts` that drop `in`/`out`/`replacement_request` when `featureAttendance` is false (added 2026-06-08, commit 3ee0419, after MT posted "0/14 — need 14 players" into the Lads group while attendance was off). If a future org wants MoM/ratings only, that gate is the mechanism.

See [[feedback-ship-workflow]].
