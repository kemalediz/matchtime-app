---
name: hq-quiet-unless-tagged
description: "HQ (admin group): MatchTime does nothing and says nothing without a REAL tag; replies alone do not count (Kemal 2026-10-31)"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-30T23:59:04.131Z
---

Kemal, 2026-10-31: "i think it should get quiet for HQ unless it is tagged". Then, asked whether a reply to MatchTime counts: "real tag pls". MatchTime acts or speaks in HQ only on the Pi's real mention flag. An untagged reply to MatchTime and the name typed as text do not count. The model's "to MatchTime" judgement (router to_bot, extractor toMatchTime) no longer opens the gate in HQ. Scheduled posts to HQ are unaffected.

**Why:** organisers chatting after the 30 Oct match got "Most Man of the Match wins" (untagged "Who got motm") and "I can't do that from this group." (untagged "FNF refresh needed"). PR #481 gated questions only; the full gate followed.

**How to apply:** in HQ every "Yes", score, MoM name, swap and question needs a real tag, even when it replies to MatchTime. Supersedes the "clear single changes work untagged" part of [[hq-teams-tag-and-poster]]. Related: [[feedback-no-string-parsing]].
