---
name: project-teams-supersede-squad
description: "Once teams are generated, the TEAMS are the announcement — no squad roster posts; a replacement inherits the dropped player's slot and is never regenerated"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-15T18:32:15.443Z
---

**Kemal's rule, 2026-09-15, after a live incident.** Once a match reaches `TEAMS_GENERATED`, the team sheet supersedes the squad roster as the thing MatchTime announces. Three parts:

1. **A replacement for a dropped player INHERITS that player's team slot.** Teams are NOT regenerated. The other players do not move, because the group has already read the sheet. Regeneration stays an explicit admin request.
2. **One message, and it is the TEAMS, not the squad.** It names who is out, who replaces them, and re-declares both line-ups, marking the incoming player in the team they joined (`Shahrokh  (replacing Wasim)`).
3. **No 14-name squad roster is posted at all after teams exist.** Kemal: *"There is no point listing all the 14 players after the teams were announced."*

**Why:** on 2026-09-15 Wasim dropped at 19:14 with kickoff at 21:30 and Amir offered Shahrokh a minute later. Both attendance writes were correct, but nothing touched `TeamAssignment` — Wasim stayed on Yellow, Shahrokh was on no team, and the posted sheet was silently wrong for two hours. Yellow would have turned up with six. MatchTime also posted the 14-name roster twice in a row. Same class as [[project_team_changes_persist_to_db]].

**How to apply:** prefer a STATE check over correlating two messages — "a confirmed player is on no team while a team holds someone no longer in the squad" self-heals regardless of message order or batch, which matters because the drop and the replacement came from two different people in two different batches. Don't duplicate the `slot_opened` post (drop with no replacement, shipped `c1df0e8`): a slot that opens and refills is ONE message.

**Related decisions made the same day:**
- **Team generation unified on the blended rating** (`computePlayerRating`: `(sumPeer + seed×3) / (peerCount + 3)`). The dashboard path's Elo-blended formula is deleted. **Elo `matchRating` is leaderboard-only** and deliberately has no say in team selection.
- **The balancer is NOT deterministic** — `balancePositionAware`'s 1,000-iteration hill-climb picks swaps with `Math.random()`. 401 runs over one squad gave 19 distinct sheets. "Regenerate" is a genuine reroll, not a recomputation. Kemal has not yet decided whether to change that.
- **Rating decay:** inactive players drop off the leaderboard after 3 months; the balancer is left alone. Rust is already handled per-match by `rating-adjuster.ts`'s ±2 delta, which is temporary, evidence-backed and self-correcting. **The club's break is 1.5 months**, so 3 months is deliberately double it and a break can never empty the table.
