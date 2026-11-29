---
name: project_pi_deploy_and_duplicate_sends
description: "NEVER bare `systemctl restart` the Pi bot — use scripts/deploy-pi.sh; orphan processes caused a 30+ duplicate-message incident"
metadata: 
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-08-27T20:01:04.764Z
---

**Never restart the MatchTime bot with a bare `sudo systemctl restart matchtime-bot.service`. Always use `scripts/deploy-pi.sh` on the Pi.**

```bash
ssh davidediz@matchtime-pi.tail1437f5.ts.net 'cd ~/matchtime-bot && sudo ./scripts/deploy-pi.sh'
```

**Why:** on 2026-07-19 a customer's WhatsApp group got **30+ copies of the same roster post in ~20 minutes**. Repeated `systemctl restart` had left node processes running OUTSIDE systemd's cgroup, so bots accumulated (two full trees, `MainPID` tracked only one). All were logged into the same WhatsApp account and all polled due-posts every 30s; the dedupe key was only written on ACK (after the LLM compose + send), so **every process got the same instruction and every one sent it**. They then all ACKed the same key, which upserts → exactly ONE `SentNotification` row. **The DB looked perfectly healthy while the group was flooded** — do not trust the DB alone when investigating duplicate sends; check the Pi process count.

`systemctl restart` alone CANNOT fix this: it only stops what it owns. `deploy-pi.sh` kills orphans by process pattern (cgroup membership is exactly what they escaped), verifies zero, starts once, and verifies EXACTLY ONE, exiting non-zero otherwise.

**Fixed in PR #9 (`822ed77`):** claim-on-dispatch (the `SentNotification` row is now created when an instruction is handed out, using the `@unique` on `key`; losers get P2002 and skip) + a circuit breaker (`MAX_GROUP_MESSAGES_PER_HOUR = 10`) + a startup instance lock. Trade-off, deliberate: delivery is now **at-most-once** — a bot that dies mid-send drops that message rather than repeating it.

**Diagnostic gotcha:** `pgrep -f "sh -c node --env-file"` also matches the invoking SSH shell's own command line. Exclude `$$`/`$PPID` or you'll chase phantom instances (this wasted real time).

**Also:** the scheduler only starts inside `client.on("ready")` (`whatsapp-bot/src/index.ts`), so if WhatsApp auth is lost (QR loop) the bot does not poll at all and NOTHING sends, queued or not. Queued BotJobs persist and fire ~30s after a successful QR scan.

Full detail: `MDs/SESSION-HANDOFF-2026-08-27.md`. See [[feedback_ship_workflow]] and [[feedback_subagent_dev_and_review]].

**Update 2026-11-29:** a pull-based timer (matchtime-autodeploy.timer, *:02/5) now deploys main to the Pi via deploy-pi.sh, holding restarts 2h before to 1h after kickoff, with health rollback. Pause: sudo systemctl stop matchtime-autodeploy.timer. HomeTenant runs its own at *:04/5. See MDs/pi-autodeploy.md.
