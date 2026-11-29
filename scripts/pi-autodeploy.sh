#!/bin/sh
#
# pi-autodeploy.sh: pull-based auto-deploy of the MatchTime WhatsApp bot.
#
# Runs on the Raspberry Pi as davidediz, every five minutes at *:02/5, from
# matchtime-autodeploy.timer (scripts/systemd/). Kemal's rule (29 Nov 2026):
# deploy means push to main; production deploys itself from git. This is the
# Pi half of that. See MDs/pi-autodeploy.md for how to pause it and read logs.
#
# ── What one run does ─────────────────────────────────────────────────
#   1. Takes a flock on /tmp/matchtime-autodeploy.lock, so runs never overlap.
#   2. git fetch origin main. Already there: exit quietly.
#   3. Refuses (non-zero) when the checkout has TRACKED changes, is not on
#      main, or HEAD is not an ancestor of origin/main. Untracked files
#      (bot.log, the WhatsApp session, .env) are fine and never touched.
#   4. Nothing under whatsapp-bot/ (or deploy-pi.sh) changed: fast-forward,
#      no restart.
#   5. Otherwise asks the app whether a restart is allowed now
#      (GET /api/whatsapp/restart-window): no live club may have a match
#      kicking off in the next 2 hours or one that kicked off in the last
#      hour. A hold, or NO ANSWER, changes nothing; the next tick retries.
#      Fail closed: no answer means no restart.
#   6. Fast-forward, npm install in whatsapp-bot. Install fails: git reset
#      --hard to the old commit (the running bot was never touched), mark
#      the commit, exit non-zero.
#   7. sudo -n /bin/sh scripts/deploy-pi.sh, the ONLY sanctioned restart
#      (it stops the unit, kills only OUR cwd-scoped orphans, starts exactly
#      one instance, and fails otherwise).
#   8. Waits up to ~2.5 minutes for the new process to report a heartbeat
#      (GET /api/whatsapp/restart-health?since=<restart time>). deploy-pi.sh
#      failed, or no heartbeat: ROLL BACK (reset --hard to the old commit,
#      npm install, deploy-pi.sh again), mark the commit as bad, log loudly.
#
# A commit that failed is not retried until main moves past it (otherwise a
# bad build would restart the bot every five minutes). The mark lives in
# .git/matchtime-autodeploy-failed; delete it to force a retry. An install
# failure is retried up to 3 times (it may be the network); a failed restart
# or a failed health check is not retried at all.
#
# ── The Pi is shared with HomeTenant ──────────────────────────────────
# HomeTenant runs its own bot here (~/hometenant-bot, hometenant-bot.service)
# with a byte-identical start command line, and its own auto-deploy
# (hometenant-autodeploy.service/.timer at *:04/5, lock
# /tmp/hometenant-autodeploy.lock, in ~/hometenant-bot and ~/hometenant-src).
# This script only ever touches THIS checkout (derived from its own path),
# its own lock file, and matchtime-bot.service via deploy-pi.sh. It never
# names a HomeTenant unit, process, path or lock, and refuses to run from a
# checkout whose path mentions hometenant.
#
# ── Usage ─────────────────────────────────────────────────────────────
#   sh scripts/pi-autodeploy.sh            one run (what the timer does)
#   sh scripts/pi-autodeploy.sh --dry-run  fetch and decide, print
#                                          "DECISION: <what>", change nothing
#
# ── Environment ───────────────────────────────────────────────────────
#   MT_NPM                        npm to use (default: npm on PATH)
#   MT_AUTODEPLOY_HEALTH_TIMEOUT  seconds to wait for a heartbeat (default 150)
#   MT_AUTODEPLOY_HEALTH_INTERVAL seconds between health polls (default 15)
# Test-only (refused unless MT_AUTODEPLOY_TEST=1; used by
# src/lib/__tests__/pi-autodeploy.test.ts against throwaway git repos):
#   MT_AUTODEPLOY_ROOT            the checkout, instead of <this script>/..
#   MT_AUTODEPLOY_LOCK            the lock file
#   MT_AUTODEPLOY_DEPLOY_CMD      run instead of sudo deploy-pi.sh
#   MT_AUTODEPLOY_FAKE_WINDOW     allowed | hold | unreachable
#   MT_AUTODEPLOY_FAKE_HEALTH     healthy | unhealthy | unreachable
#
# Logs go to stdout/stderr only; the journal keeps them
# (journalctl -u matchtime-autodeploy).

set -u

TAG="matchtime-autodeploy"
log() { printf '%s: %s\n' "$TAG" "$*"; }
err() { printf '%s: %s\n' "$TAG" "$*" >&2; }
loud() {
  err "########################################################"
  err "$*"
  err "########################################################"
}

TEST="${MT_AUTODEPLOY_TEST:-0}"
DRY=0
for _a in "$@"; do
  case "$_a" in
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,70p' "$0"; exit 0 ;;
    *) err "unknown argument: $_a"; exit 64 ;;
  esac
done

if [ "$TEST" != "1" ]; then
  for _v in MT_AUTODEPLOY_ROOT MT_AUTODEPLOY_LOCK MT_AUTODEPLOY_DEPLOY_CMD MT_AUTODEPLOY_FAKE_WINDOW MT_AUTODEPLOY_FAKE_HEALTH; do
    eval "_set=\${$_v+x}"
    if [ -n "$_set" ]; then
      err "ERROR: $_v is a test-only setting (needs MT_AUTODEPLOY_TEST=1). Refusing."
      exit 3
    fi
  done
  if [ "$(id -u)" = "0" ]; then
    err "ERROR: run as davidediz, not root (root would leave root-owned files in the checkout)."
    err "       Only deploy-pi.sh runs under sudo, and this script calls it itself."
    exit 3
  fi
fi

# ── Where "ours" is: derived from this script's own path ───────────────
_self=$0
case "$_self" in
  /*) ;;
  *) _self="$(pwd)/$_self" ;;
esac
SCRIPT_DIR=$(cd -P "$(dirname "$_self")" && pwd)
ROOT="${MT_AUTODEPLOY_ROOT:-$SCRIPT_DIR/..}"
ROOT=$(cd -P "$ROOT" && pwd) || { err "ERROR: checkout not found: $ROOT"; exit 3; }
BOT_DIR="$ROOT/whatsapp-bot"
LOCK="${MT_AUTODEPLOY_LOCK:-/tmp/matchtime-autodeploy.lock}"
NPM="${MT_NPM:-npm}"
HEALTH_TIMEOUT="${MT_AUTODEPLOY_HEALTH_TIMEOUT:-150}"
HEALTH_INTERVAL="${MT_AUTODEPLOY_HEALTH_INTERVAL:-15}"
MAX_INSTALL_ATTEMPTS=3
# The paths whose change needs the bot restarted.
BOT_PATHS="whatsapp-bot scripts/deploy-pi.sh"

case "$ROOT$LOCK" in
  *hometenant*|*HomeTenant*)
    err "ERROR: $ROOT / $LOCK looks like HomeTenant's. This script is MatchTime's only. Refusing."
    exit 3
    ;;
esac

decision() {
  # One line a human (and the tests) can grep for.
  log "DECISION: $*"
}

# ── Reading the bot's .env without executing it ───────────────────────
env_value() {
  _f="$BOT_DIR/.env"
  [ -f "$_f" ] || return 0
  sed -n "s/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}$1[[:space:]]*=[[:space:]]*//p" "$_f" \
    | tail -n 1 | tr -d '\r' \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

API_URL=""
API_KEY=""
load_api() {
  API_URL=$(env_value MATCHTIME_API_URL)
  [ -n "$API_URL" ] || API_URL="https://matchtime.ai"
  API_URL=${API_URL%/}
  API_KEY=$(env_value WHATSAPP_API_KEY)
}

# api_get <path> → body on stdout; 0 only for HTTP 200. The key goes to curl
# on stdin (-H @-), never on a command line where ps would show it.
api_get() {
  if [ -z "$API_KEY" ]; then
    err "no WHATSAPP_API_KEY in $BOT_DIR/.env"
    return 1
  fi
  _tmp=$(mktemp) || return 1
  _code=$(printf 'x-api-key: %s\n' "$API_KEY" \
    | curl -sS --max-time 10 -H @- -o "$_tmp" -w '%{http_code}' "$API_URL$1" 2>/dev/null) || _code="000"
  cat "$_tmp"
  rm -f "$_tmp"
  [ "$_code" = "200" ]
}

# window_allowed → 0 allowed, 1 hold, 2 no answer
window_allowed() {
  if [ "$TEST" = "1" ] && [ -n "${MT_AUTODEPLOY_FAKE_WINDOW:-}" ]; then
    case "$MT_AUTODEPLOY_FAKE_WINDOW" in
      allowed) WINDOW_BODY='{"allowed":true,"holds":[]}'; return 0 ;;
      hold) WINDOW_BODY='{"allowed":false,"holds":[{"org":"Test FC","kickoffLondon":"Sun 29 Nov 19:30"}]}'; return 1 ;;
      *) WINDOW_BODY=""; return 2 ;;
    esac
  fi
  if ! WINDOW_BODY=$(api_get /api/whatsapp/restart-window); then return 2; fi
  case "$WINDOW_BODY" in
    *'"allowed":true'*) return 0 ;;
    *'"allowed":false'*) return 1 ;;
    *) return 2 ;;
  esac
}

# health_once <since> → 0 healthy, 1 not yet, 2 no answer
health_once() {
  if [ "$TEST" = "1" ] && [ -n "${MT_AUTODEPLOY_FAKE_HEALTH:-}" ]; then
    case "$MT_AUTODEPLOY_FAKE_HEALTH" in
      healthy) HEALTH_BODY='{"healthy":true,"verified":true,"expected":1,"reported":1}'; return 0 ;;
      unhealthy) HEALTH_BODY='{"healthy":false,"verified":true,"expected":1,"reported":0}'; return 1 ;;
      *) HEALTH_BODY=""; return 2 ;;
    esac
  fi
  if ! HEALTH_BODY=$(api_get "/api/whatsapp/restart-health?since=$1"); then return 2; fi
  case "$HEALTH_BODY" in
    *'"healthy":true'*) return 0 ;;
    *) return 1 ;;
  esac
}

# wait_healthy <since> → 0 once the new process has reported
wait_healthy() {
  _waited=0
  while :; do
    health_once "$1"
    _r=$?
    if [ "$_r" = "0" ]; then
      case "$HEALTH_BODY" in
        *'"verified":false'*) log "health: no monitored club to report, cannot verify (deploy-pi.sh saw exactly one process)" ;;
        *) log "health: new process reported ($HEALTH_BODY)" ;;
      esac
      return 0
    fi
    if [ "$_r" = "2" ]; then log "health: endpoint gave no answer (${_waited}s)"; else log "health: no heartbeat from the new process yet (${_waited}s)"; fi
    if [ "$_waited" -ge "$HEALTH_TIMEOUT" ]; then return 1; fi
    sleep "$HEALTH_INTERVAL"
    _waited=$((_waited + HEALTH_INTERVAL))
  done
}

run_install() {
  log "npm install in whatsapp-bot"
  (cd "$BOT_DIR" && "$NPM" install --no-audit --no-fund) 9>&-
}

run_deploy() {
  if [ "$TEST" = "1" ] && [ -n "${MT_AUTODEPLOY_DEPLOY_CMD:-}" ]; then
    sh -c "$MT_AUTODEPLOY_DEPLOY_CMD" 9>&-
    return $?
  fi
  # -n: never prompt. Needs the NOPASSWD rule in MDs/pi-autodeploy.md (or
  # the Pi's existing passwordless sudo for davidediz).
  sudo -n /bin/sh "$ROOT/scripts/deploy-pi.sh" 9>&-
}

FAILED_FILE=""
mark_failed() {
  # mark_failed <sha> <attempts> <reason>
  printf '%s %s %s\n' "$1" "$2" "$3" > "$FAILED_FILE"
}

commit_line() { git log -1 --format='%h %s' "$1" 2>/dev/null; }

# roll_back <old> <new> <reason>: the full rollback after a restart.
roll_back() {
  _old=$1; _new=$2; _why=$3
  mark_failed "$_new" "$MAX_INSTALL_ATTEMPTS" "$_why"
  loud "AUTODEPLOY ROLLBACK: $(commit_line "$_new") -> back to $(commit_line "$_old") ($_why)"
  git reset --hard --quiet "$_old"
  if ! run_install; then
    loud "AUTODEPLOY ROLLBACK: npm install of the OLD commit failed too. Human needed."
  fi
  _since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! run_deploy; then
    loud "AUTODEPLOY ROLLBACK FAILED: deploy-pi.sh failed on the OLD commit too. The bot may be DOWN. Human needed now:
  journalctl -u matchtime-bot -n 100 --no-pager ; sudo sh $ROOT/scripts/deploy-pi.sh"
    return 1
  fi
  if wait_healthy "$_since"; then
    loud "AUTODEPLOY ROLLED BACK to $(commit_line "$_old"); the bot is healthy on it. $(git rev-parse --short "$_new") will not be retried; push a fix to main (or delete $FAILED_FILE to retry)."
  else
    loud "AUTODEPLOY ROLLED BACK to $(commit_line "$_old") but the bot has NOT reported since. Human needed: journalctl -u matchtime-bot -n 100 --no-pager"
  fi
  return 0
}

main() {
  _fsha=""; _fcount=0; _freason=""
  # ── 1. one run at a time ────────────────────────────────────────────
  if command -v flock >/dev/null 2>&1; then
    exec 9>>"$LOCK" || { err "ERROR: cannot open lock $LOCK"; return 1; }
    if ! flock -n 9; then
      log "another run holds $LOCK; skipping this tick"
      return 0
    fi
  elif [ "$TEST" = "1" ]; then
    log "(test) no flock on this machine; lock skipped"
  else
    err "ERROR: flock not found (util-linux). Refusing to run without the lock."
    return 1
  fi

  cd "$ROOT" || return 1
  if ! git rev-parse --git-dir >/dev/null 2>&1; then
    err "ERROR: $ROOT is not a git checkout"
    return 1
  fi
  FAILED_FILE="$(git rev-parse --absolute-git-dir)/matchtime-autodeploy-failed"

  # ── 2. anything new? ────────────────────────────────────────────────
  if ! git fetch --quiet origin main; then
    err "ERROR: git fetch origin main failed; nothing changed"
    return 1
  fi
  OLD=$(git rev-parse HEAD)
  NEW=$(git rev-parse refs/remotes/origin/main)
  if [ "$OLD" = "$NEW" ]; then
    [ "$DRY" = "1" ] && decision "up-to-date $(git rev-parse --short HEAD)"
    return 0
  fi

  # ── 3. refuse anything that is not a clean fast-forward ─────────────
  _branch=$(git symbolic-ref --quiet --short HEAD || echo "(detached)")
  if [ "$_branch" != "main" ]; then
    decision "refuse-branch"
    err "ERROR: checkout is on $_branch, not main. Refusing; fix by hand."
    return 1
  fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    decision "refuse-dirty"
    err "ERROR: the checkout has tracked changes. Refusing to deploy over them:"
    git status --short --untracked-files=no >&2
    return 1
  fi
  if ! git merge-base --is-ancestor "$OLD" "$NEW"; then
    decision "refuse-diverged"
    err "ERROR: HEAD $(git rev-parse --short "$OLD") is not an ancestor of origin/main $(git rev-parse --short "$NEW"). Refusing; fix by hand."
    return 1
  fi

  # A commit that already failed is not retried until main moves on.
  if [ -f "$FAILED_FILE" ]; then
    read -r _fsha _fcount _freason < "$FAILED_FILE" || true
    if [ "${_fsha:-}" = "$NEW" ] && [ "${_fcount:-0}" -ge "$MAX_INSTALL_ATTEMPTS" ]; then
      decision "skip-failed $(git rev-parse --short "$NEW")"
      log "$(git rev-parse --short "$NEW") failed before (${_freason:-}); waiting for a newer commit on main. Delete $FAILED_FILE to retry."
      return 0
    fi
  fi

  _changed=$(git diff --name-only "$OLD" "$NEW" -- $BOT_PATHS)

  # ── 4. nothing for the bot: fast-forward only ───────────────────────
  if [ -z "$_changed" ]; then
    decision "fast-forward-no-restart $(git rev-parse --short "$OLD")..$(git rev-parse --short "$NEW")"
    [ "$DRY" = "1" ] && return 0
    git merge --ff-only --quiet "$NEW" || { err "ERROR: fast-forward failed"; return 1; }
    log "fast-forward, no restart: $(commit_line "$OLD") -> $(commit_line "$NEW")"
    return 0
  fi

  # ── 5. the match-window hold ────────────────────────────────────────
  load_api
  window_allowed
  _w=$?
  if [ "$_w" = "1" ]; then
    decision "hold"
    log "hold: a live club's match is near, not restarting for $(git rev-parse --short "$NEW") now. $WINDOW_BODY"
    return 0
  fi
  if [ "$_w" = "2" ]; then
    decision "window-unreachable"
    err "no answer from $API_URL/api/whatsapp/restart-window; failing closed, nothing changed. Next tick retries."
    return 1
  fi

  decision "deploy $(git rev-parse --short "$OLD")..$(git rev-parse --short "$NEW")"
  if [ "$DRY" = "1" ]; then
    log "would restart for: $(printf '%s' "$_changed" | tr '\n' ' ')"
    return 0
  fi

  # ── 6. fast-forward and install; a failed install never restarts ────
  log "deploying $(commit_line "$OLD") -> $(commit_line "$NEW")"
  git merge --ff-only --quiet "$NEW" || { err "ERROR: fast-forward failed"; return 1; }
  if ! run_install; then
    _prev=0
    if [ "${_fsha:-}" = "$NEW" ]; then _prev=${_fcount:-0}; fi
    mark_failed "$NEW" "$((_prev + 1))" "npm-install-failed"
    git reset --hard --quiet "$OLD"
    run_install || err "npm install of the old commit failed too; the running bot is untouched"
    loud "AUTODEPLOY: npm install failed for $(commit_line "$NEW"). Checkout reset to $(commit_line "$OLD"); the bot was NOT restarted. Attempt $((_prev + 1)) of $MAX_INSTALL_ATTEMPTS."
    return 1
  fi

  # ── 7. the one sanctioned restart ───────────────────────────────────
  _since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  log "restarting via deploy-pi.sh"
  if ! run_deploy; then
    roll_back "$OLD" "$NEW" "deploy-pi-failed"
    return 1
  fi

  # ── 8. did it come back? ────────────────────────────────────────────
  if ! wait_healthy "$_since"; then
    roll_back "$OLD" "$NEW" "no-heartbeat-after-restart"
    return 1
  fi

  rm -f "$FAILED_FILE"
  log "deployed OK: $(commit_line "$OLD") -> $(commit_line "$NEW")"
  return 0
}

# Everything runs inside main: the shell has parsed the whole function before
# git replaces this file on disk during the fast-forward.
main
exit $?
