---
name: project-unified-answers
description: Kemal 2026-11-10 decided every tagged question goes to ONE LLM answer over all club data; stop adding question categories; A/B before switching
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-10T20:24:06.237Z
---

Kemal, 2026-11-10: "any question that is being asked should go to other category and just answered by LLM after looking at all data. this way we can get rid of some of the categories as well and make the code simpler." Also: "I don't want you to keep creating categories."

**Why:** the day's misses (last MoM got the all-time table, "help teams" went to the team builder, "suggest the starting squad" went to the team maker) were all categorisation errors, not missing data.

**How to apply:**
- Never add a new question topic, table or category to fix a misread question; widen the data the single answer sees instead.
- Plan approved: build the unified answer behind flag UNIFIED_ANSWERS (off), A/B on a few hundred real questions (Sutton FC, FNF, Vets) old vs new on today's data, show Kemal a side-by-side page, then switch and delete the old topic code. Kemal raised the paid cap for this to $10 ("this is very important").
- Kept deterministic outside the model: the squad list post, help menus, the private my-stats DM link, payment details only to organisers (privacy by context filter per audience).
- Related: the open answer (#589/#590, 7-day chat via week-chat.ts) and the older club-summary refactor branch, which this builds on. See [[feedback-no-string-parsing]], [[feedback-one-architecture-all-groups]].

**Status 2026-11-11 23:18 UTC: SWITCHED ON.** Kemal said "merge and switch" after round 3 (A/B over 353 cases: better 71, same 281, worse 1; total A/B spend about $2.88 of the $10 cap). PR #595 merged as 23600f3f, UNIFIED_ANSWERS=1 in Vercel production. Rollback: remove UNIFIED_ANSWERS and redeploy (the old topic code is still there). Known open miss: FNF HQ "I meant the registered players". Next: watch live answers, then a separate cleanup PR that deletes the old question categories.
