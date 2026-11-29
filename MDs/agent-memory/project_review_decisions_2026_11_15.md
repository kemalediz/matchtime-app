---
name: project-review-decisions-2026-11-15
description: "Kemal's decisions (via PA, 2026-11-15) from the retroactive reviews: /play daily totals only, opened needs a real interaction, staff = Kemal only, players see only switched-on help topics, last-12-months span approved"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-15T23:36:37.826Z
---

Decisions from the retroactive two-review round, 2026-11-15 (CressoftPA, with Kemal's authority):

- **A. /play visit log:** keep only daily totals per code and browser type; no per-visit rows. Backfill the totals, then delete the existing per-visit rows (PoolVisitEvent). Why: at our traffic an hour-stamped row could be matched to a named sign-up.
- **B. "Opened"** counts only after a real tap, scroll or key; the 5-second visible rule let scanners through.
- **C. Staff exclusion:** only Kemal's own browsers, not every club organiser.
- **D. "First game free" on club-sutton-fc, gt, rd, pr:** HELD for Kemal (offer question). Keep fb, fb1, fb2, nd only until he answers.
- **E. Players' help menu:** players see only switched-on topics; organisers keep "(off here)".
- **F. "Last year" questions:** add a last-12-months span to unified answers; real-model sandbox tests for that feature only, capped $2.
- Deleted WhatsApp messages: purge the text from storage (not hide), Pi deploy included.

How to apply: don't re-ask these; D stays as is until Kemal answers. Related: [[feedback-two-reviews-and-coverage]], [[project-first-game-free]], [[project-unified-answers]].

**Coverage plan approved (PA, 2026-11-15 late):** 16 work packages in risk order (WP-0 scripts+budget stops, WP-H fixtures, then money and privacy), ~5 agents at a time, plan file in the session scratchpad (test-coverage-inventory.md). All test phone numbers move to 07700 900xxx with a guard test. **No live run of any kind until every real person's name (players, Kemal) is out of tests, sim specs and the incident corpus** (part of WP-H). The 10 live tests red since 9 Nov get diagnosed in code, never papered over. Report per package: pass/fail, traced causes, real calls and cost.

**Last MoM answer (PA, 2026-11-16, option b):** a result posted to the group is told exactly as announced (store winner + tally at the announcement moment; one small migration). A result that is final but was never posted: name the winner only, no vote counts, once the vote is over. Never call a vote open when it isn't, never promise an announcement that won't come. Own PR (split out of #605), two reviews, small real-model check after WP-H. Organiser-pick clubs: a correction after posting wins (the latest pick is the answer), PA 2026-11-16. Monthly payments help (tracking-only) also split out: it claimed a settings switch that doesn't exist.

**Deleted/edited WhatsApp messages (#606), PA 2026-11-16:** delete for everyone = MatchTime forgets the words and cancels what it was about to do from that message. An author's edit = MatchTime forgets the ORIGINAL words only; it acts on what it already read (as before) and never re-reads edits. Why: six review rounds of "edits change actions" kept producing timing bugs. Edits changing actions would be a separate feature if Kemal wants it.

**Staff test sign-ups (#607), PA 2026-11-16:** a test sign-up (verified superadmin session + "This is a test sign-up" tick) behaves exactly like a real player in every operational flow (offers, rounds, posts, squad, guests page, badges). It is left out ONLY of the measurement numbers: funnel steps, codes page "All time", pool funnel page and CSV, offer health, analytics. Why: hiding test players operationally kept creating contradictions (a test player filling a round still posts "filled").

**Form notes on delete/edit (#606), PA 2026-11-16:** a delete or edit of ANY message about a player's form note clears that note's written reason and all its copies (rating-history line, MatchTime's "Noted" acks); the adjustment amount stays. Over-clearing a still-valid reason is accepted (only loses words). Why: precise per-message matching kept producing edge cases; only 3 notes in prod.

**Live checks with made-up names (Kemal, 2026-11-16 evening):** "made up names are fine, it doesn't matter, do the fixes". A live-model check whose cases use only made-up names may run without waiting for the WP-H fixture scrub. Cost caps still apply (per-feature under $2, report calls + cost).
