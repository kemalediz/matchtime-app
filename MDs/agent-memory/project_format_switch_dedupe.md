---
name: project_format_switch_dedupe
description: "Format-switch ghost-match bug — generate-matches dedupes by instant proximity, and the two formats of one fixture can have DIFFERENT kickoff times"
metadata: 
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
---

`switchMatchFormat` (src/app/actions/matches.ts) re-points a Match's `activityId` to the other-format Activity (e.g. Tuesday 7-a-side → 5-a-side) and sets `maxPlayers`, but **leaves the old Activity `isActive: true` and does NOT change `Match.date`**. The daily `generate-matches` cron (`0 0 * * *`, Vercel) then used to regenerate an empty "ghost" match for the still-active old-format Activity → bot chased "0/14 for 7-a-side". Hit Sutton FC 2026-06-27..29.

**Non-obvious gotcha that bit twice:** the two Activities for the *same* recurring fixture can carry **different configured kickoff times** — Sutton FC prod: `tuesday-7aside`="21:30", `tuesday-5aside`="21:15". So the first fix (dedupe slot by exact `(orgId, venue, dayOfWeek, time)`) FAILED — 21:30 ≠ 21:15 looked like different slots, ghost came back even after deploy.

**Current fix (commit 1298a81):** generate-matches dedupes on `(orgId, venue, dayOfWeek)` + the real **match INSTANT** (`Match.date`) within **±90 min** of the computed `matchDate` (`src/lib/match-slot.ts`, `SLOT_TIME_TOLERANCE_MS`). The instant is the source of truth (switch keeps the original date), immune to activity-`time` config drift. ±90 min absorbs format tweaks + the historical ±1h BST mis-stamp; ≥~2h apart = genuinely distinct sessions, still generate. Defense-in-depth: `bot-scheduler.ts` co-timed tie-break (lower `id` wins) in `next-upcoming-match.ts` (commit 6900408).

**Third bug, same family (2026-07-14, commit `c65559b`, PR #7):** the scheduler's rollover guard (`src/lib/next-upcoming-match.ts`, `isNextUpcomingForPosting`) suppressed next week's match only when an earlier live match shared the same **`activityId`**. After switching THIS week's match to 5-a-side, next week's 7-a-side match no longer shared an activityId → guard never fired → the bot announced NEXT week's match ("Say IN to join") while this week's was still live. Fixed by keying the guard on the recurring **fixture** — `isSameRecurringFixture(orgId, venue, dayOfWeek)`, now shared with `match-slot.ts`. Excludes `time` (formats differ: 21:30 vs 21:15) and has NO instant-proximity (compares matches a week apart). Multi-activity orgs preserved (different dayOfWeek/venue still independent). Side-effect to remember: a premature announce **consumes the `<matchId>:announce-match` SentNotification key**, so the match would never announce again — delete that key after fixing (but only AFTER deploying the fix, else it just re-announces).

**THE RULE:** *any* logic keyed on `activityId` is suspect, because `switchMatchFormat` re-points it. Three bugs so far (generator dedupe, exact-time slot key, rollover guard). When you touch activityId-keyed code, ask "what happens after a format switch?" Prefer the recurring-fixture key.

**Lesson:** a format switch is a per-match one-off by design (next week reverts to the active 7-a-side Activity). Don't assume the two formats share kickoff time — verify against real Activity rows. See [[feedback_fix_root_cause_not_manual]] and [[feedback_subagent_dev_and_review]].
