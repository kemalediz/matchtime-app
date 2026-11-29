---
name: feedback-merge-to-main-no-open-prs
description: "Every change ends merged into main with no PR left open; deploy means push to main (auto-deploy from git), never manual deploys (Kemal 2026-11-29)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-29T02:11:23.816Z
---

Every change in every repo ends merged into main on GitHub; no PR is left open. "Deploy" means push to main, and production deploys automatically from git, not by manual deploy commands.

**Why:** Kemal, 29 Nov 2026 (relayed by CressoftPA): stale PRs (e.g. matchtime-app #258 from 14 Oct) and work left on branches.

**How to apply:** after review, merge the same day; close stale PRs with a reason. The Pi bot now auto-deploys from main too (matchtime-autodeploy.timer, *:02/5, live 29 Nov; MDs/pi-autodeploy.md); no manual Pi deploy needed after a merge. See [[feedback-ship-workflow]].
