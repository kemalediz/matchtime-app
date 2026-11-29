# Pi auto-deploy (29 Nov 2026)

Kemal's rule: deploy means push to main. Vercel deploys the app; the Pi now
deploys the bot by itself, pulling from git.

**Trust model, plainly:** push access to `main` is effectively root on the
Pi. Whatever lands on main is run, `deploy-pi.sh` under sudo included, within
five minutes. That is the existing model (main was already deployed to the
Pi by hand after every push); the auto-deploy only removes the human step.

## How it works

`matchtime-autodeploy.timer` fires at `*:02/5` (02, 07, 12 ... past the hour)
and runs `scripts/pi-autodeploy.sh` once, as `davidediz`, in
`/home/davidediz/matchtime-bot`.

1. Takes `/tmp/matchtime-autodeploy.lock`. `deploy-pi.sh` takes the same lock
   when run by hand, so a manual restart and the timer never overlap.
2. If a restart began and did not finish (see "never down" below), brings the
   bot up first and stops there.
3. `git fetch origin main`. Up to date means origin/main is the **deployed
   commit** (the one the running bot is on, kept in
   `.git/matchtime-autodeploy-deployed`), not HEAD. So a run interrupted after
   its fast-forward (timeout, power loss, a stopped service) is redone on the
   next tick.
4. Refuses, changing nothing: tracked changes in the checkout, not on `main`,
   HEAD or the deployed commit not an ancestor of origin/main, or an incoming
   change to a secret or session path (any `.env*` except the tracked
   `.env.example`, `whatsapp-bot/.baileys_auth*`, `.wwebjs_auth*`,
   `.wwebjs_cache`, `.dm-pacing.json`, `.message-changes.json`, `*.pem`).
   Untracked files (`bot.log`, `bot.err.log`, the session, `.env`, the
   `.bak` file) are fine and never touched.
5. Skips a known-bad commit (below).
6. Nothing under `whatsapp-bot/` or `scripts/deploy-pi.sh` changed since the
   deployed commit: fast-forward, record it as deployed, no restart.
7. Asks the app `GET /api/whatsapp/restart-window`. While a live club has a
   match kicking off in the next 2 hours, or one that kicked off in the last
   hour, the answer is a hold and nothing changes. No answer is treated the
   same way (fail closed). The next tick asks again.
8. Fast-forward. `npm install` in `whatsapp-bot/` only when
   `whatsapp-bot/package.json` changed (the bot has no committed lockfile, so
   `install`, not `ci`). If it fails: `git reset --hard` to the deployed
   commit and reinstall its dependencies. The bot is not restarted; it keeps
   running the old code it already loaded.
9. `sudo -n /bin/sh scripts/deploy-pi.sh --lock-held`, the only sanctioned
   restart.
10. Waits up to 300 seconds for the new process to report a heartbeat:
    `GET /api/whatsapp/restart-health?since=<restart time>` is healthy once a
    monitored club has a `BotHealth` row whose `processStartedAt` is after the
    restart. After a cold start the bot has to start tsx, connect Baileys,
    list its groups, read its clubs (up to three tries five seconds apart) and
    then wait 15 seconds for its first heartbeat; usually under a minute.
    - Healthy: recorded as deployed.
    - The endpoint never gave a usable answer (curl failure, timeout, non-200
      or not a health answer, every poll): **no rollback**, because
      `deploy-pi.sh` already proved exactly one instance. Logged loudly as
      `AUTODEPLOY HEALTH UNVERIFIED` and recorded as deployed.
    - A clear "not healthy" answer after the 300 seconds, or `deploy-pi.sh`
      failed: **rollback**. Reset to the deployed commit, install if needed,
      `deploy-pi.sh` again, logged as `AUTODEPLOY ROLLBACK`.

Every `git reset --hard` is checked. A failed one is logged loudly and the run
stops; `cd ~/matchtime-bot && git status` to see why.

### A known-bad commit stays out

A commit that failed is marked in `.git/matchtime-autodeploy-failed`. It is
skipped, and so is any later tip that changed nothing under `whatsapp-bot/` or
`deploy-pi.sh` since it: a docs push does not bring it back, a fix to the bot
pushed on top deploys. An install failure gets three tries (it may be the
network); a failed restart or health check gets one. Delete the file to retry
by hand.

### Never down

Before each `deploy-pi.sh` the script writes
`.git/matchtime-autodeploy-restart-pending`, and removes it when
`deploy-pi.sh` succeeds. While it exists (the rollback's restart failed too, or
a run died half way), every tick resets to the deployed commit and runs
`deploy-pi.sh` again until exactly one bot runs. The match window and the
failed mark do not stop this. A bot that is down also shows on the bot-health
dashboard, because its heartbeats stop; there are no DMs or emails.

Both endpoints are read-only and use the bot's existing auth (`x-api-key` =
`WHATSAPP_API_KEY`, read from `whatsapp-bot/.env`). The rules are in
`src/lib/restart-window-rules.ts`.

## Pause, resume, run by hand

```bash
sudo systemctl stop matchtime-autodeploy.timer     # pause (until reboot or start)
sudo systemctl disable --now matchtime-autodeploy.timer   # pause across reboots
sudo systemctl start matchtime-autodeploy.timer    # resume
sh ~/matchtime-bot/scripts/pi-autodeploy.sh --dry-run    # what would it do now?
sudo systemctl start matchtime-autodeploy.service  # one run now
```

A restart by hand is still `sudo sh ~/matchtime-bot/scripts/deploy-pi.sh`. It
refuses with exit 4 while the auto-deploy holds the lock; wait a minute, or
pause the timer first. An urgent fix during a match window is held by the
auto-deploy; restart by hand if it really cannot wait.

## Logs

```bash
journalctl -u matchtime-autodeploy -n 50 --no-pager
journalctl -u matchtime-autodeploy --since today | grep -E 'DECISION|ROLLBACK|UNVERIFIED|deployed OK'
systemctl list-timers matchtime-autodeploy.timer
```

Every run that does anything prints one `DECISION:` line: `recover`,
`fast-forward-no-restart`, `hold`, `window-unreachable`, `deploy`,
`refuse-dirty`, `refuse-diverged`, `refuse-branch`, `refuse-secrets` or
`skip-failed`.

## Install (once, and after the unit files change)

```bash
cd ~/matchtime-bot && git pull --ff-only
sudo sh ~/matchtime-bot/scripts/install-pi-autodeploy.sh --deployed <commit the bot is running>
```

Idempotent. It copies `scripts/systemd/matchtime-autodeploy.{service,timer}`
to `/etc/systemd/system`, reloads systemd, records the deployed commit (only
if none is recorded yet, written as `davidediz`), enables and starts the
timer, checks that `davidediz` can run `deploy-pi.sh` with `sudo -n` (it has
`NOPASSWD: ALL` today), and prints the state of both our timer and
HomeTenant's. Pass `--deployed` on the first install: the `git pull` above
moves HEAD past the commit the bot is actually running, and without the flag
the first run would record HEAD.

## Sharing the Pi with HomeTenant

HomeTenant runs its own bot (`~/hometenant-bot`, `hometenant-bot.service`) with
a byte-identical start command line, and its own auto-deploy
(`hometenant-autodeploy.service` / `.timer` at `*:04/5`, lock
`/tmp/hometenant-autodeploy.lock`, working in `~/hometenant-bot` and
`~/hometenant-src`).

- Ours runs at `*:02/5`, theirs at `*:04/5`, so they never start together
  (`AccuracySec=1s` keeps ours from drifting).
- Different locks, different units, different checkouts. Nothing of ours names
  their units, processes, paths or lock; the script refuses to run from a path
  or with a lock that mentions hometenant.
- The restart is `deploy-pi.sh`, which only kills processes whose working
  directory is inside `~/matchtime-bot/whatsapp-bot`. Never `pkill -f`, never
  `systemctl restart`.
- The installer reads HomeTenant's timer state and never writes, enables,
  stops or starts it.

## First run (29 Nov 2026)

Installed 07:47 UK. First tick 07:52 deployed cc6cb334 to f1a50d35 (deploy-pi.sh changed): one instance, HomeTenant untouched, healthy after 15 s. A docs-only push then fast-forwarded with no restart.
