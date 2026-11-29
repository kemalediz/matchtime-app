---
name: feedback-ship-workflow
description: "After landing commits on main, just push + Pi-restart + run the regression harness — don't stage commits and hand the wheel back"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

After landing commits on `main` in this repo, run the full ship workflow autonomously — don't stop at "commits ready, your call to push." The expected sequence:

1. `git push` (the commits are on main; this repo's branch model is straight-to-main per Hermes-co-developer convention).
2. SSH the Pi to pull + restart the bot, per the standing rule in `MDs/skills.md`:
   ```
   ssh davidediz@matchtime-pi.tail1437f5.ts.net 'cd ~/matchtime-bot && git pull --ff-only && sudo systemctl restart matchtime-bot.service'
   ```
   Run this even when changes don't touch `whatsapp-bot/` — keeps the Pi's tree in sync.
3. After Vercel reports the new deploy Ready (give it ~1–2 min; don't tight-loop on the `●` glyph), run the relevant regression harness — e.g. `npx tsx --env-file=.env scripts/test-squad-from-list.ts` for squad-from-list work, the matching `test-*-remote.ts` for whatever subsystem just changed.

**Why:** The user has shipped this way for months; pausing to ask "ready to push?" is friction they explicitly flagged. Their words: "you were doing them before, I never had to run these commands."

**How to apply:** Default to running steps 1–3 after any clean tsc-passing commit on main. Still confirm before destructive ops (force-push, hard reset, dropping anything) and before actions that would write to shared prod state without being a normal deploy (e.g. one-off scripts that mutate live data — those still need explicit approval).

Related: [[reference-pi-deploy]] when it gets written.
