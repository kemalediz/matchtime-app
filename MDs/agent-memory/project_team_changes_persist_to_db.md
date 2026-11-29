---
name: project-team-changes-persist-to-db
description: "A team/line-up change must be written to TeamAssignment in the DB, not just posted as a chat message — the pre-match auto-reminder reads the DB"
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

MatchTime posts a **scheduled match-day teams reminder** before kickoff that reads the saved `TeamAssignment` rows from the DB. So **changing the teams = writing to the DB**, not just sending a WhatsApp message.

Incident 2026-06-09 (Sutton FC, match cmpvvfqs3000104jsban4is5p): a "swap the colours" this morning was (a) misclassified as a regenerate → produced wrong teams, then (b) "fixed" by posting a colour-swapped *chat message only* — the saved TeamAssignment was never updated (the DB write was blocked by the auto-classifier + Kemal had said "don't do extra stuff"). Hours later the pre-match auto-reminder posted the stale DB teams, contradicting the morning message. Kemal: "i thought you retained the teams?" — correct, it wasn't retained. Resolved by setting TeamAssignment to the approved line-up (Red: Kemal, Mojib, Mauricio, Aydın, Adam, Omar Laher, David / Yellow: Wasim, Idris Yildiz, Mustafa Cayir, Abid Kazmi, Ibrahim Sahin, Najib, Habib) after explicit confirmation, then posting a clean "correct line-up" message.

**Self-service Edit-teams UI (shipped 2026-06-09, commit 7f6b8a9):** `/admin/matches/[matchId]/teams` now has Swap colours, per-player ⇄ move / ✕ remove, a "confirmed-but-not-on-a-team" panel with →Red/→Yellow to slot replacements, and a "dropped" flag on team-assigned players no longer confirmed. Actions in `src/app/actions/teams.ts`: swapTeamColours, movePlayerToOtherTeam, addToTeam, removeFromTeam (all admin-gated). So admins can fix line-ups without DB writes — prefer pointing them here over manual surgery. Note: team assignments still don't AUTO-follow post-generation squad changes (a drop leaves the slot stale); the UI surfaces it for a 2-click fix rather than auto-resolving.

**Lessons:** (1) When a team change is requested, persist it to TeamAssignment — a chat message alone diverges from the source of truth. The shipped `handleColorSwapIfApplicable` (analyze/route.ts) does persist colour flips; arbitrary line-up corrections still need a DB write or a proper UI. (2) The auto-classifier repeatedly blocks manual prod team-data writes — get explicit user confirmation, then it passes. (3) **Product gap to build:** an admin "Edit teams" screen so line-up corrections never need DB surgery. See [[feedback-fix-root-cause-not-manual]].
