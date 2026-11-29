#!/bin/sh
#
# install-pi-autodeploy.sh: install (or refresh) the MatchTime auto-deploy
# timer on the Pi. Idempotent: safe to run again after the unit files change.
#
#   sudo sh ~/matchtime-bot/scripts/install-pi-autodeploy.sh --deployed <sha>
#
# --deployed <sha>: the commit the bot is RUNNING right now. Needed on the
# first install, because the auto-deploy decides "up to date" by comparing
# origin/main with .git/matchtime-autodeploy-deployed, and the checkout's HEAD
# may already be ahead of the running bot (a git pull without a restart).
# Written as davidediz, only when the file does not exist yet; an existing
# file is left alone and printed. Without the flag on a first install the
# auto-deploy seeds the file with HEAD on its first run.
#
# Copies scripts/systemd/matchtime-autodeploy.{service,timer} into
# /etc/systemd/system, reloads systemd, enables and starts the timer, then
# prints the state of our timer AND HomeTenant's (read-only: HomeTenant's
# units are only ever listed, never written, enabled, stopped or started).
#
# Also checks, without changing anything, that davidediz can run
# deploy-pi.sh with sudo non-interactively (the auto-deploy needs that; the
# Pi's davidediz has NOPASSWD: ALL today).

set -eu

UNITS="matchtime-autodeploy.service matchtime-autodeploy.timer"
DEST=/etc/systemd/system
RUN_AS=davidediz

_self=$0
case "$_self" in
  /*) ;;
  *) _self="$(pwd)/$_self" ;;
esac
SCRIPT_DIR=$(cd -P "$(dirname "$_self")" && pwd)
ROOT=$(cd -P "$SCRIPT_DIR/.." && pwd)
SRC="$SCRIPT_DIR/systemd"

SEED=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --deployed)
      SEED="${2:-}"
      [ -n "$SEED" ] || { echo "ERROR: --deployed needs a commit" >&2; exit 64; }
      shift 2
      ;;
    *) echo "ERROR: unknown argument: $1" >&2; exit 64 ;;
  esac
done

if [ "$(id -u)" != "0" ]; then
  echo "ERROR: run with sudo: sudo sh $ROOT/scripts/install-pi-autodeploy.sh" >&2
  exit 3
fi

# The service hard-codes this checkout. Installing from anywhere else would
# run a script the unit does not point at.
if [ "$ROOT" != "/home/$RUN_AS/matchtime-bot" ]; then
  echo "ERROR: expected the checkout at /home/$RUN_AS/matchtime-bot, this is $ROOT." >&2
  echo "       The unit's WorkingDirectory and ExecStart point there; fix those first." >&2
  exit 3
fi

for u in $UNITS; do
  case "$u" in
    matchtime-*) ;;
    *) echo "ERROR: refusing to install a unit that is not MatchTime's: $u" >&2; exit 3 ;;
  esac
  if [ ! -f "$SRC/$u" ]; then
    echo "ERROR: missing $SRC/$u" >&2
    exit 3
  fi
done

changed=0
for u in $UNITS; do
  if [ -f "$DEST/$u" ] && cmp -s "$SRC/$u" "$DEST/$u"; then
    echo "--> $u unchanged"
  else
    install -m 0644 -o root -g root "$SRC/$u" "$DEST/$u"
    echo "--> installed $DEST/$u"
    changed=1
  fi
done

if [ "$changed" = "1" ]; then
  systemctl daemon-reload
  echo "--> systemctl daemon-reload"
fi

# ── The deployed-commit record (before the timer can first fire) ─────
# git runs as davidediz: the checkout is theirs, and root's git would refuse
# it as "dubious ownership" anyway.
DEPLOYED_FILE="$ROOT/.git/matchtime-autodeploy-deployed"
if [ -s "$DEPLOYED_FILE" ]; then
  echo "--> deployed commit already recorded: $(cat "$DEPLOYED_FILE")"
elif [ -n "$SEED" ]; then
  FULL=$(sudo -u "$RUN_AS" git -C "$ROOT" rev-parse --verify --quiet "$SEED^{commit}") || {
    echo "ERROR: $SEED is not a commit in $ROOT" >&2
    exit 3
  }
  sudo -u "$RUN_AS" sh -c 'printf "%s\n" "$1" > "$2"' sh "$FULL" "$DEPLOYED_FILE"
  echo "--> recorded the running bot as $FULL"
else
  echo "--> no deployed commit recorded; the first run will record HEAD ($(sudo -u "$RUN_AS" git -C "$ROOT" rev-parse --short HEAD))"
  echo "    If the bot is running an older commit, re-run with --deployed <sha> before the timer fires."
fi

systemctl enable --now matchtime-autodeploy.timer
echo "--> matchtime-autodeploy.timer enabled and started"

# ── Can the auto-deploy restart the bot? (read-only check) ────────────
DEPLOY="$ROOT/scripts/deploy-pi.sh"
if sudo -u "$RUN_AS" sudo -n -l /bin/sh "$DEPLOY" --lock-held >/dev/null 2>&1; then
  echo "--> sudo: $RUN_AS may run '/bin/sh $DEPLOY' without a password"
else
  echo "" >&2
  echo "WARNING: $RUN_AS cannot run '/bin/sh $DEPLOY' with sudo -n." >&2
  echo "         The auto-deploy will fail at the restart step (and roll back)." >&2
  echo "         It needs passwordless sudo for that one command." >&2
fi

# ── State of both products' timers (HomeTenant's read-only) ───────────
echo ""
echo "==> timers on this Pi"
systemctl list-timers --all --no-pager matchtime-autodeploy.timer hometenant-autodeploy.timer || true
echo ""
state() {
  _s=$(systemctl "$1" "$2" 2>/dev/null) || true
  printf '%s' "${_s:-not-found}"
}
for t in matchtime-autodeploy.timer hometenant-autodeploy.timer; do
  printf '%-32s enabled=%-10s active=%s\n' "$t" "$(state is-enabled "$t")" "$(state is-active "$t")"
done
