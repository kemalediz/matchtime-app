#!/bin/sh
#
# install-pi-autodeploy.sh: install (or refresh) the MatchTime auto-deploy
# timer on the Pi. Idempotent: safe to run again after the unit files change.
#
#   sudo sh ~/matchtime-bot/scripts/install-pi-autodeploy.sh
#
# Copies scripts/systemd/matchtime-autodeploy.{service,timer} into
# /etc/systemd/system, reloads systemd, enables and starts the timer, then
# prints the state of our timer AND HomeTenant's (read-only: HomeTenant's
# units are only ever listed, never written, enabled, stopped or started).
#
# Also checks, without changing anything, that davidediz can run
# deploy-pi.sh with sudo non-interactively (the auto-deploy needs that).
# See MDs/pi-autodeploy.md for the exact sudoers rule if it cannot.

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

systemctl enable --now matchtime-autodeploy.timer
echo "--> matchtime-autodeploy.timer enabled and started"

# ── Can the auto-deploy restart the bot? (read-only check) ────────────
DEPLOY="$ROOT/scripts/deploy-pi.sh"
if sudo -u "$RUN_AS" sudo -n -l /bin/sh "$DEPLOY" >/dev/null 2>&1; then
  echo "--> sudo: $RUN_AS may run '/bin/sh $DEPLOY' without a password"
else
  echo "" >&2
  echo "WARNING: $RUN_AS cannot run '/bin/sh $DEPLOY' with sudo -n." >&2
  echo "         The auto-deploy will fail at the restart step (and roll back)." >&2
  echo "         Add the rule in MDs/pi-autodeploy.md (section 'sudo')." >&2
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
