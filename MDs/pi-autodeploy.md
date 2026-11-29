# Pi auto-deploy (29 Nov 2026)

Kemal's rule: deploy means push to main. Vercel deploys the app; the Pi now
deploys the bot by itself, pulling from git.

## How it works

`matchtime-autodeploy.timer` fires at `*:02/5` (02, 07, 12 ... past the hour)
and runs `scripts/pi-autodeploy.sh` once, as `davidediz`, in
`/home/davidediz/matchtime-bot`.

1. Takes a lock (`/tmp/matchtime-autodeploy.lock`), so runs never overlap.
2. `git fetch origin main`. Nothing new: exits quietly.
3. Refuses, changing nothing, if the checkout has tracked changes, is not on
   `main`, or HEAD is not an ancestor of `origin/main`. Untracked files
   (`bot.log`, the WhatsApp session, `.env`) are fine and never touched.
4. Nothing under `whatsapp-bot/` or `scripts/deploy-pi.sh` changed:
   fast-forward, no restart.
5. Otherwise asks the app `GET /api/whatsapp/restart-window`. While a live
   club has a match kicking off in the next 2 hours, or one that kicked off in
   the last hour, the answer is a hold and nothing changes. No answer is
   treated the same way (fail closed). The next tick asks again.
6. Fast-forward, `npm install` in `whatsapp-bot/` (the bot has no committed
   lockfile, so `install`, not `ci`). If it fails, `git reset --hard` to the
   old commit; the running bot was never touched.
7. `sudo -n /bin/sh scripts/deploy-pi.sh`, the only sanctioned restart.
8. Waits up to 2.5 minutes for the new process to report a heartbeat:
   `GET /api/whatsapp/restart-health?since=<restart time>` is healthy once a
   monitored club has a `BotHealth` row whose `processStartedAt` is after the
   restart (the bot posts one 15 seconds after it connects). If `deploy-pi.sh`
   failed, or no heartbeat arrives: **rollback**, i.e. reset to the old commit,
   `npm install`, `deploy-pi.sh` again, logged between `####` lines as
   `AUTODEPLOY ROLLBACK`.

A commit that failed is not retried until a newer commit lands on main, so a
bad build cannot restart the bot every five minutes. The mark is
`.git/matchtime-autodeploy-failed`; delete it to retry the same commit. An
install failure gets three tries (it may be the network); a failed restart or
health check gets one.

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

An urgent fix during a match window is still held. Restart by hand with
`sudo sh ~/matchtime-bot/scripts/deploy-pi.sh` after `git pull --ff-only` and
`npm install` if it really cannot wait.

## Logs

```bash
journalctl -u matchtime-autodeploy -n 50 --no-pager
journalctl -u matchtime-autodeploy --since today | grep -E 'DECISION|ROLLBACK|deployed OK'
systemctl list-timers matchtime-autodeploy.timer
```

Every run that does anything prints one `DECISION:` line: `fast-forward-no-restart`,
`hold`, `window-unreachable`, `deploy`, `refuse-dirty`, `refuse-diverged`,
`refuse-branch` or `skip-failed`.

## Install (once, and after the unit files change)

```bash
cd ~/matchtime-bot && git pull --ff-only
sudo sh ~/matchtime-bot/scripts/install-pi-autodeploy.sh
```

Idempotent. It copies `scripts/systemd/matchtime-autodeploy.{service,timer}`
to `/etc/systemd/system`, reloads systemd, enables and starts the timer, checks
the sudo rule below, and prints the state of both our timer and HomeTenant's.

## sudo

The auto-deploy runs `sudo -n /bin/sh /home/davidediz/matchtime-bot/scripts/deploy-pi.sh`
and never prompts. The installer reports whether that works. If it does not,
add exactly this, and nothing wider:

```bash
sudo visudo -f /etc/sudoers.d/matchtime-autodeploy
```
```
davidediz ALL=(root) NOPASSWD: /bin/sh /home/davidediz/matchtime-bot/scripts/deploy-pi.sh, /usr/bin/sh /home/davidediz/matchtime-bot/scripts/deploy-pi.sh
```

(`/usr/bin/sh` too because `/bin` is a link to `/usr/bin` on current Raspberry
Pi OS.) Note that `deploy-pi.sh` is owned by `davidediz`, so this rule is only
as strong as that account; that is already true of today's manual deploys.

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
