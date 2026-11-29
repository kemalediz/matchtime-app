#!/bin/sh
#
# pi-autodeploy.sh: pull-based auto-deploy of the MatchTime WhatsApp bot.
#
# Runs on the Raspberry Pi as davidediz, every five minutes at *:02/5, from
# matchtime-autodeploy.timer (scripts/systemd/). Kemal's rule (29 Nov 2026):
# deploy means push to main; production deploys itself from git. This is the
# Pi half of that. See MDs/pi-autodeploy.md for how to pause it and read logs.
#
# ── State (all in this checkout's .git, so it is ours alone) ──────────
#   matchtime-autodeploy-deployed         the commit the running bot is on:
#                                         written only after deploy-pi.sh
#                                         started it AND it passed health (or
#                                         after a fast-forward that changed
#                                         nothing the bot runs). "Up to date"
#                                         means origin/main == this, NOT HEAD,
#                                         so a run interrupted after its
#                                         fast-forward is redone next tick.
#                                         Seeded with HEAD on the first run.
#   matchtime-autodeploy-installed        the commit node_modules was last
#                                         installed for ("unknown" after a
#                                         failed or interrupted install).
#   matchtime-autodeploy-failed           "<sha> <attempts> <reason>": a bad
#                                         commit, not retried (see below).
#   matchtime-autodeploy-restart-pending  a deploy-pi.sh run began and did not
#                                         succeed. While it exists every tick
#                                         brings the bot up on the deployed
#                                         commit first, whatever the window or
#                                         the failed mark say: never leave the
#                                         bot down.
#
# ── What one run does ─────────────────────────────────────────────────
#   1. flock /tmp/matchtime-autodeploy.lock (deploy-pi.sh takes the same lock
#      when run by hand, so the two never overlap).
#   2. A restart is pending: recover (step 9) and stop.
#   3. git fetch origin main. origin/main is the deployed commit and HEAD is
#      on it: exit quietly.
#   4. Refuse, changing nothing: tracked changes, not on main, HEAD or the
#      deployed commit not an ancestor of origin/main, or an incoming change
#      to a secret or session path (.env*, whatsapp-bot/.baileys_auth, ...).
#   5. Skip a known-bad commit, and any later tip that changed nothing under
#      the bot paths since it (a docs push does not bring it back; a fix does).
#   6. Nothing under whatsapp-bot/ or deploy-pi.sh changed since the deployed
#      commit: fast-forward, record it as deployed, no restart.
#   7. Ask the app GET /api/whatsapp/restart-window. Hold (a live club's match
#      from 2h before to 1h after kickoff) or NO ANSWER: change nothing; the
#      next tick retries. Fail closed.
#   8. Fast-forward; npm install only if whatsapp-bot/package.json changed
#      (failure: reset --hard to the deployed commit, reinstall its
#      dependencies, no restart); sudo -n deploy-pi.sh --lock-held; then wait
#      up to 300s for a heartbeat from the new process
#      (GET /api/whatsapp/restart-health?since=<restart time>).
#        healthy                  -> record deployed.
#        endpoint never answered  -> do NOT roll back (deploy-pi.sh already
#                                    proved exactly one instance): log loudly,
#                                    record deployed.
#        clearly not healthy, or deploy-pi.sh failed -> ROLL BACK: reset to
#                                    the deployed commit, install if needed,
#                                    deploy-pi.sh again, mark the commit bad.
#   9. Recovery: reset to the deployed commit, install if needed,
#      deploy-pi.sh. Repeated every tick until exactly one bot runs. A bot that
#      is down also shows on the bot-health dashboard (heartbeats stop).
#
# Every git reset --hard is checked; a failed one is logged loudly and the run
# stops (a pending restart stays pending, so the next tick tries again).
#
# ── The Pi is shared with HomeTenant ──────────────────────────────────
# HomeTenant runs its own bot here (~/hometenant-bot, hometenant-bot.service)
# with a byte-identical start command line, and its own auto-deploy
# (hometenant-autodeploy.service/.timer at *:04/5, lock
# /tmp/hometenant-autodeploy.lock, in ~/hometenant-bot and ~/hometenant-src).
# This script only ever touches THIS checkout (derived from its own path),
# its own lock file, and matchtime-bot.service via deploy-pi.sh. It never
# names a HomeTenant unit, process, path or lock, and refuses to run from a
# checkout or with a lock whose path mentions hometenant.
#
# ── Usage ─────────────────────────────────────────────────────────────
#   sh scripts/pi-autodeploy.sh            one run (what the timer does)
#   sh scripts/pi-autodeploy.sh --dry-run  fetch and decide, print
#                                          "DECISION: <what>", change nothing
#
# ── Environment ───────────────────────────────────────────────────────
#   MT_NPM                        npm to use (default: npm on PATH)
#   MT_AUTODEPLOY_HEALTH_TIMEOUT  seconds to wait for a heartbeat (default 300)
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
    -h|--help) sed -n '2,100p' "$0"; exit 0 ;;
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
HEALTH_TIMEOUT="${MT_AUTODEPLOY_HEALTH_TIMEOUT:-300}"
HEALTH_INTERVAL="${MT_AUTODEPLOY_HEALTH_INTERVAL:-15}"
MAX_INSTALL_ATTEMPTS=3
# The paths whose change needs the bot restarted.
BOT_PATHS="whatsapp-bot scripts/deploy-pi.sh"
PACKAGE_JSON="whatsapp-bot/package.json"
# Secret and session paths a pushed commit must never write on the Pi: any
# .env* (the tracked .env.example template excepted), the WhatsApp sessions,
# the bot's local state files, keys. Mirrors the .gitignore files.
SECRET_RE='(^|/)\.env[^/]*$|^whatsapp-bot/\.(baileys_auth|wwebjs_auth|wwebjs_cache)|^whatsapp-bot/\.(dm-pacing|message-changes)\.json$|\.pem$'
SECRET_OK_RE='(^|/)\.env\.example$'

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

short() { git rev-parse --short "$1" 2>/dev/null || printf '%s' "$1"; }
commit_line() { git log -1 --format='%h %s' "$1" 2>/dev/null || printf '%s' "$1"; }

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
  load_api
  if ! WINDOW_BODY=$(api_get /api/whatsapp/restart-window); then return 2; fi
  case "$WINDOW_BODY" in
    *'"allowed":true'*) return 0 ;;
    *'"allowed":false'*) return 1 ;;
    *) return 2 ;;
  esac
}

# health_once <since> → 0 healthy, 1 clearly not healthy, 2 no usable answer
health_once() {
  if [ "$TEST" = "1" ] && [ -n "${MT_AUTODEPLOY_FAKE_HEALTH:-}" ]; then
    case "$MT_AUTODEPLOY_FAKE_HEALTH" in
      healthy) HEALTH_BODY='{"healthy":true,"verified":true,"expected":1,"reported":1}'; return 0 ;;
      unhealthy) HEALTH_BODY='{"healthy":false,"verified":true,"expected":1,"reported":0}'; return 1 ;;
      *) HEALTH_BODY=""; return 2 ;;
    esac
  fi
  load_api
  if ! HEALTH_BODY=$(api_get "/api/whatsapp/restart-health?since=$1"); then return 2; fi
  case "$HEALTH_BODY" in
    *'"healthy":true'*) return 0 ;;
    *'"healthy":false'*) return 1 ;;
    *) return 2 ;;
  esac
}

# wait_healthy <since> → 0 healthy, 1 clearly not healthy after the budget,
# 2 the endpoint never gave a usable answer.
#
# Why 300 seconds: after deploy-pi.sh returns (it already waited 10s after
# the start) the new process still has to start tsx, connect Baileys, list
# its groups, read its clubs (refreshOrgs: up to 3 tries 5s apart, and each
# fetch has no timeout of its own), and then wait the 15s before its first
# heartbeat (startBatchFlushTimer). Typically well under a minute; 300s
# leaves room for a slow WhatsApp connect without rolling back a good build.
wait_healthy() {
  _waited=0
  _clear=0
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
    if [ "$_r" = "1" ]; then
      _clear=1
      log "health: no heartbeat from the new process yet (${_waited}s) $HEALTH_BODY"
    else
      log "health: endpoint gave no usable answer (${_waited}s)"
    fi
    if [ "$_waited" -ge "$HEALTH_TIMEOUT" ]; then
      if [ "$_clear" = "1" ]; then return 1; fi
      return 2
    fi
    sleep "$HEALTH_INTERVAL"
    _waited=$((_waited + HEALTH_INTERVAL))
  done
}

# ── State files ───────────────────────────────────────────────────────
GITDIR=""
DEPLOYED_FILE=""
INSTALLED_FILE=""
FAILED_FILE=""
PENDING_FILE=""

read_state() { [ -f "$1" ] && sed -n '1p' "$1" | cut -d' ' -f1; }

# ── Checked git and install steps ─────────────────────────────────────
reset_to() {
  if ! git reset --hard --quiet "$1"; then
    loud "AUTODEPLOY: git reset --hard $(short "$1") FAILED. The checkout is in an unknown state. Human needed:
  cd $ROOT && git status"
    return 1
  fi
  return 0
}

run_install() {
  log "npm install in whatsapp-bot"
  (cd "$BOT_DIR" && "$NPM" install --no-audit --no-fund) 9<&-
}

# needs_install <target>: node_modules was not installed for a commit with
# the same whatsapp-bot/package.json as <target>.
needs_install() {
  _inst=$(read_state "$INSTALLED_FILE")
  [ -n "$_inst" ] || return 0
  [ "$_inst" = "unknown" ] && return 0
  git diff --quiet "$_inst" "$1" -- "$PACKAGE_JSON" 2>/dev/null && return 1
  return 0
}

# ensure_install <target>: install if needed; records what node_modules is for.
ensure_install() {
  if ! needs_install "$1"; then
    log "$PACKAGE_JSON unchanged, no npm install"
    return 0
  fi
  echo unknown > "$INSTALLED_FILE"
  if ! run_install; then
    return 1
  fi
  git rev-parse HEAD > "$INSTALLED_FILE"
  return 0
}

run_deploy() {
  if [ "$TEST" = "1" ] && [ -n "${MT_AUTODEPLOY_DEPLOY_CMD:-}" ]; then
    sh -c "$MT_AUTODEPLOY_DEPLOY_CMD" 9<&-
    return $?
  fi
  # -n: never prompt (davidediz has passwordless sudo on the Pi).
  # --lock-held: we hold the shared lock, so deploy-pi.sh must not wait on it.
  sudo -n /bin/sh "$ROOT/scripts/deploy-pi.sh" --lock-held 9<&-
}

# start_bot: deploy-pi.sh with the pending mark around it. The mark is left
# behind on failure (or if this run is killed), so the next tick recovers.
start_bot() {
  git rev-parse HEAD > "$PENDING_FILE"
  log "restarting via deploy-pi.sh on $(commit_line HEAD)"
  if run_deploy; then
    rm -f "$PENDING_FILE"
    return 0
  fi
  return 1
}

mark_failed() {
  # mark_failed <sha> <attempts> <reason>
  printf '%s %s %s\n' "$1" "$2" "$3" > "$FAILED_FILE"
}

record_deployed() {
  printf '%s\n' "$1" > "$DEPLOYED_FILE"
  rm -f "$FAILED_FILE"
}

# same_as_failed <tip>: the failed commit, or a later tip that changed
# nothing the bot runs since it (so a docs push does not bring it back).
FSHA=""
FCOUNT=0
FREASON=""
same_as_failed() {
  [ -n "$FSHA" ] || return 1
  [ "$FSHA" = "$1" ] && return 0
  git merge-base --is-ancestor "$FSHA" "$1" 2>/dev/null || return 1
  # shellcheck disable=SC2086
  git diff --quiet "$FSHA" "$1" -- $BOT_PATHS
}

# roll_back <deployed> <bad> <reason>
roll_back() {
  _old=$1; _new=$2; _why=$3
  mark_failed "$_new" "$MAX_INSTALL_ATTEMPTS" "$_why"
  loud "AUTODEPLOY ROLLBACK: $(commit_line "$_new") -> back to $(commit_line "$_old") ($_why)"
  git rev-parse HEAD > "$PENDING_FILE"
  reset_to "$_old" || return 1
  if ! ensure_install "$_old"; then
    loud "AUTODEPLOY ROLLBACK: npm install of the deployed commit failed too. Trying the restart anyway."
  fi
  _since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! start_bot; then
    loud "AUTODEPLOY ROLLBACK FAILED: deploy-pi.sh failed on $(commit_line "$_old") too. The bot may be DOWN.
  Every tick will retry deploy-pi.sh on this commit until exactly one bot runs.
  journalctl -u matchtime-bot -n 100 --no-pager ; journalctl -u matchtime-autodeploy -n 100 --no-pager"
    return 1
  fi
  wait_healthy "$_since"
  if [ "$?" = "1" ]; then
    loud "AUTODEPLOY ROLLED BACK to $(commit_line "$_old") but the bot has NOT reported since. Human needed: journalctl -u matchtime-bot -n 100 --no-pager"
  else
    loud "AUTODEPLOY ROLLED BACK to $(commit_line "$_old"). $(short "$_new") will not be retried; push a fix to main (or delete $FAILED_FILE to retry)."
  fi
  return 0
}

# recover <deployed>: a restart did not finish. Bring the bot up on the
# deployed commit, ignoring the window and the failed mark.
recover() {
  _dep=$1
  loud "AUTODEPLOY: a restart did not finish (pending since $(short "$(read_state "$PENDING_FILE")")). The bot may be down. Bringing it up on $(commit_line "$_dep")."
  if [ "$(git rev-parse HEAD)" != "$_dep" ]; then
    reset_to "$_dep" || return 1
  fi
  if ! ensure_install "$_dep"; then
    loud "AUTODEPLOY: npm install for $(short "$_dep") failed. Trying the restart anyway."
  fi
  _since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! start_bot; then
    loud "AUTODEPLOY: deploy-pi.sh failed again; the bot is still not up on $(commit_line "$_dep"). The next tick retries.
  journalctl -u matchtime-bot -n 100 --no-pager"
    return 1
  fi
  log "the bot is up again on $(commit_line "$_dep")"
  wait_healthy "$_since"
  if [ "$?" = "1" ]; then
    loud "AUTODEPLOY: the bot is running on $(short "$_dep") but has NOT reported. Human needed: journalctl -u matchtime-bot -n 100 --no-pager"
  fi
  return 0
}

main() {
  # ── 1. one run at a time (shared with deploy-pi.sh) ─────────────────
  if command -v flock >/dev/null 2>&1; then
    # Opened read-only: with fs.protected_regular an O_CREAT open of a /tmp
    # file another user created is refused, even to root, and deploy-pi.sh
    # (as root) takes this same lock.
    [ -e "$LOCK" ] || : >> "$LOCK" || { err "ERROR: cannot create lock $LOCK"; return 1; }
    exec 9<"$LOCK"
    if ! flock -n 9; then
      log "another run holds $LOCK (the timer, or a deploy-pi.sh by hand); skipping this tick"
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
  GITDIR=$(git rev-parse --absolute-git-dir)
  DEPLOYED_FILE="$GITDIR/matchtime-autodeploy-deployed"
  INSTALLED_FILE="$GITDIR/matchtime-autodeploy-installed"
  FAILED_FILE="$GITDIR/matchtime-autodeploy-failed"
  PENDING_FILE="$GITDIR/matchtime-autodeploy-restart-pending"

  # ── seed on first run ───────────────────────────────────────────────
  if [ ! -s "$DEPLOYED_FILE" ]; then
    if [ "$DRY" = "1" ]; then
      decision "would-seed deployed=$(short HEAD)"
      return 0
    fi
    git rev-parse HEAD > "$DEPLOYED_FILE"
    log "first run: recorded the running bot as $(commit_line HEAD) in $DEPLOYED_FILE"
  fi
  if [ ! -s "$INSTALLED_FILE" ] && [ "$DRY" != "1" ]; then
    read_state "$DEPLOYED_FILE" > "$INSTALLED_FILE"
  fi
  DEPLOYED=$(read_state "$DEPLOYED_FILE")
  if ! git cat-file -e "$DEPLOYED^{commit}" 2>/dev/null; then
    loud "AUTODEPLOY: $DEPLOYED_FILE names $DEPLOYED, which is not a commit here. Human needed."
    return 1
  fi

  if [ -f "$FAILED_FILE" ]; then
    read -r FSHA FCOUNT FREASON < "$FAILED_FILE" || true
    case "${FCOUNT:-}" in ''|*[!0-9]*) FCOUNT=0 ;; esac
  fi

  # ── tracked changes block everything, recovery included ─────────────
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    decision "refuse-dirty"
    err "ERROR: the checkout has tracked changes. Refusing to touch it:"
    git status --short --untracked-files=no >&2
    return 1
  fi

  # ── 2. a restart did not finish: bring the bot up first ─────────────
  if [ -f "$PENDING_FILE" ]; then
    decision "recover $(short "$DEPLOYED")"
    [ "$DRY" = "1" ] && return 0
    recover "$DEPLOYED"
    return $?
  fi

  # ── 3. anything new? ────────────────────────────────────────────────
  if ! git fetch --quiet origin main; then
    err "ERROR: git fetch origin main failed; nothing changed"
    return 1
  fi
  HEAD_SHA=$(git rev-parse HEAD)
  NEW=$(git rev-parse refs/remotes/origin/main)
  if [ "$NEW" = "$DEPLOYED" ] && [ "$HEAD_SHA" = "$DEPLOYED" ]; then
    [ "$DRY" = "1" ] && decision "up-to-date $(short "$NEW")"
    return 0
  fi

  # ── 4. refuse anything that is not a clean fast-forward ─────────────
  _branch=$(git symbolic-ref --quiet --short HEAD || echo "(detached)")
  if [ "$_branch" != "main" ]; then
    decision "refuse-branch"
    err "ERROR: checkout is on $_branch, not main. Refusing; fix by hand."
    return 1
  fi
  if ! git merge-base --is-ancestor "$HEAD_SHA" "$NEW" || ! git merge-base --is-ancestor "$DEPLOYED" "$NEW"; then
    decision "refuse-diverged"
    err "ERROR: HEAD $(short "$HEAD_SHA") or the deployed commit $(short "$DEPLOYED") is not an ancestor of origin/main $(short "$NEW"). Refusing; fix by hand."
    return 1
  fi
  _secrets=$( { git diff --name-only "$DEPLOYED" "$NEW"; git diff --name-only "$HEAD_SHA" "$NEW"; } \
    | sort -u | grep -E "$SECRET_RE" | grep -Ev "$SECRET_OK_RE" )
  if [ -n "$_secrets" ]; then
    decision "refuse-secrets"
    loud "AUTODEPLOY: origin/main $(short "$NEW") changes secret or session paths. Refusing to write them on the Pi; nothing changed:
$_secrets"
    return 1
  fi

  # ── 5. a known-bad commit stays out ─────────────────────────────────
  if same_as_failed "$NEW" && [ "$FCOUNT" -ge "$MAX_INSTALL_ATTEMPTS" ]; then
    decision "skip-failed $(short "$NEW")"
    log "$(short "$FSHA") failed before (${FREASON:-}) and nothing the bot runs changed since; waiting for a fix on main. Delete $FAILED_FILE to retry."
    return 0
  fi

  # shellcheck disable=SC2086
  _changed=$(git diff --name-only "$DEPLOYED" "$NEW" -- $BOT_PATHS)

  # ── 6. nothing for the bot: fast-forward only ───────────────────────
  if [ -z "$_changed" ]; then
    decision "fast-forward-no-restart $(short "$DEPLOYED")..$(short "$NEW")"
    [ "$DRY" = "1" ] && return 0
    git merge --ff-only --quiet "$NEW" || { err "ERROR: fast-forward failed"; return 1; }
    record_deployed "$NEW"
    log "fast-forward, no restart: $(commit_line "$DEPLOYED") -> $(commit_line "$NEW")"
    return 0
  fi

  # ── 7. the match-window hold ────────────────────────────────────────
  window_allowed
  _w=$?
  if [ "$_w" = "1" ]; then
    decision "hold"
    log "hold: a live club's match is near, not restarting for $(short "$NEW") now. $WINDOW_BODY"
    return 0
  fi
  if [ "$_w" = "2" ]; then
    decision "window-unreachable"
    err "no answer from ${API_URL:-the app}/api/whatsapp/restart-window; failing closed, nothing changed. Next tick retries."
    return 1
  fi

  decision "deploy $(short "$DEPLOYED")..$(short "$NEW")"
  if [ "$DRY" = "1" ]; then
    log "would restart for: $(printf '%s' "$_changed" | tr '\n' ' ')"
    return 0
  fi

  # ── 8. fast-forward, install if needed, restart, health ─────────────
  log "deploying $(commit_line "$DEPLOYED") -> $(commit_line "$NEW")"
  if [ "$HEAD_SHA" != "$NEW" ]; then
    git merge --ff-only --quiet "$NEW" || { err "ERROR: fast-forward failed"; return 1; }
  fi
  if ! ensure_install "$NEW"; then
    _prev=0
    if same_as_failed "$NEW"; then _prev=$FCOUNT; fi
    _n=$((_prev + 1))
    mark_failed "$NEW" "$_n" "npm-install-failed"
    loud "AUTODEPLOY: npm install failed for $(commit_line "$NEW"). Attempt $_n of $MAX_INSTALL_ATTEMPTS; the bot was NOT restarted; it keeps running $(short "$DEPLOYED") from memory. Resetting the checkout and node_modules to $(short "$DEPLOYED")."
    reset_to "$DEPLOYED" || return 1
    ensure_install "$DEPLOYED" || loud "AUTODEPLOY: npm install for $(short "$DEPLOYED") failed too. The bot keeps running, but a crash-restart would load broken node_modules. Human needed."
    return 1
  fi

  _since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! start_bot; then
    roll_back "$DEPLOYED" "$NEW" "deploy-pi-failed"
    return 1
  fi

  wait_healthy "$_since"
  _h=$?
  if [ "$_h" = "1" ]; then
    roll_back "$DEPLOYED" "$NEW" "no-heartbeat-after-restart"
    return 1
  fi
  record_deployed "$NEW"
  if [ "$_h" = "2" ]; then
    loud "AUTODEPLOY HEALTH UNVERIFIED: the restart-health endpoint never gave a usable answer in ${HEALTH_TIMEOUT}s. Not rolling back: deploy-pi.sh proved exactly one instance. Recorded $(short "$NEW") as deployed. Check the bot-health dashboard."
    return 0
  fi
  log "deployed OK: $(commit_line "$DEPLOYED") -> $(commit_line "$NEW")"
  return 0
}

# Everything runs inside main: the shell has parsed the whole function before
# git replaces this file on disk during the fast-forward.
main
exit $?
