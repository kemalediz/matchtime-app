---
name: project-club-scoped-ratings
description: "COMPLETE 2026-09-20: ratings split into a per-club rating (balancer + clubmates) and a private overall; the Sutton Lads contamination of 9 Sutton FC players is fixed and the global columns are dropped"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-22T13:53:09.419Z
---

**Kemal, 2026-09-18:** *"it is better to have an average overall rating and club rating separately. The stats page for a player registered in a club sees club ratings of others in the same club but not the overall rating. The overall rating can only be seen by that player, no one else."*

**It is not a future multi-club problem, it is live.** Verified by a read-only prod probe on 2026-09-18: 2,226 `Rating` rows, Sutton Football Club 1,768 and the dormant Sutton Lads 458; 23 users hold two memberships; **9 of Sutton FC's 43 rated members have Sutton Lads scores inside the `take: 60` window that `src/lib/team-generation.ts` reads with no org filter**. Amir 6.424 today vs 7.037 club-only, which is 30th to 13th in the draft order. Sutton Lads is churned, so it never self-corrects.

**Design (merged `988fe31`): `MDs/club-scoped-ratings-design-2026-09-18.md`.** Seven slices. Club rating = that club's ratings only, prior = `Membership.seedRating ?? club mean ?? 5.0`; overall = simple average of every rating, private to the player; `seedRating` and `matchRating` (Elo) move from `User` to `Membership`.

**Kemal's settled decisions:**
1. Overall rating is the SIMPLE average across all clubs, not club-weighted.
2. Nothing carries into a new club: the first ratings given there are the starting point, no seed inherited, no other club's numbers.
3. Club admins DO see club ratings. Only the player sees their own overall.
4. A new club's admin IS offered the seed editor at setup, same as Sutton FC was set up. Seeds live on the membership, so nothing leaks between clubs.
5. When slice 2 ships and the 9 players' numbers move, tell the two Sutton admins, not the group.

**Still open:** whether 1 or 2 club ratings show shrunk or raw; whether a club you LEFT keeps its ratings in your overall (designed yes); whether the Elo is worth keeping per club or retiring (only 36 of 143 users have ever moved off 1000).

**PR #79 must merge first** (slice 0): it deletes one of three rival rating formulas and takes Elo out of team selection. Its comments claiming `team-generation.ts` is "the only code that decides who is on which team" are FALSE: `src/app/api/cron/generate-teams/route.ts` has a third step-function formula, writes `TeamAssignment`, and is scheduled live at `0 12 * * *`. Slice 3 removes it.

See [[project_teams_supersede_squad]], [[feedback_always_consider_languages]], [[feedback_subagent_dev_and_review]].

**UPDATE 2026-09-20: COMPLETE.** All seven slices merged and live (#79, #103, #104, #106, #107, #105, #108, then #110, #111, #114). The contamination described above is FIXED: the balancer reads only the match's own org. `User.seedRating` and `User.matchRating` were DROPPED from production on 2026-09-20 after the slice 7 deploy went live; a backup of all 143 users is in `user-global-ratings-backup-2026-09-19.json` (repo root, gitignored). Kemal's later decisions: the PLAYER sees the RAW average of club ratings actually given, the BALANCER keeps the shrunk number (#110); a seed is never shown to a player, only a real peer rating produces a visible number (#111). The three open questions were settled: left-club ratings stay in the private overall, and the Elo leaderboard stays per club.
