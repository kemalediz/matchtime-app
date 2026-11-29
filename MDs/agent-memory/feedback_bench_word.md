---
name: feedback-bench-word
description: "MatchTime always says \"bench\" (Turkish \"yedek\") in all copy, the same for every club; never switch to \"waiting list\" per club"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-16T14:08:39.289Z
---

Kemal, 2026-10-12 (one word everywhere, PR #244) and reconfirmed 2026-10-16: "I just want to use the bench keyword in match time all the time, and I don't want to change it based on the club." PR #284 ("the waiting list (the bench)" for players) was closed unmerged.

**Why:** one consistent term across all clubs; confusion is handled by explaining when asked (a reply quoting MatchTime counts as a tag since #285), not by changing the word.

**How to apply:** don't propose "waiting list", "reserves" or per-club wording; src/lib/i18n/__tests__/bench-vocabulary.test.ts enforces it.
