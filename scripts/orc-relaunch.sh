#!/usr/bin/env bash
# Starts the stable copy again after the running ORC has exited (Update and reopen).
#   scripts/orc-relaunch.sh <old-pid> <app-dir>
# Everything is logged to ~/.local/state/the-orc/relaunch.log (ORC_RELAUNCH_LOG overrides).
pid="$1"; app="$2"
log="${ORC_RELAUNCH_LOG:-$HOME/.local/state/the-orc/relaunch.log}"
mkdir -p "$(dirname "$log")"
[ "$(wc -c <"$log" 2>/dev/null || echo 0)" -gt 1048576 ] && : >"$log"
exec >>"$log" 2>&1 </dev/null
echo "--- $(date '+%F %T') relaunch: waiting for pid $pid, app dir $app"
for _ in $(seq 1 67); do kill -0 "$pid" 2>/dev/null || break; sleep 0.3; done
# The app force-exits itself after a few seconds; if it is still here after 20s (event loop wedged), SIGKILL it.
# State was saved before quit began, and sessions resume from it on the next launch.
if kill -0 "$pid" 2>/dev/null; then echo "old pid $pid still alive after 20s; SIGKILL"; kill -9 "$pid" 2>/dev/null; sleep 1; fi
kill -0 "$pid" 2>/dev/null && echo "old pid $pid still alive; starting anyway"
cd "$app" || { echo "cannot cd to $app"; exit 1; }
# Inherited from the old app, not wanted by the new one.
unset ELECTRON_RUN_AS_NODE ORC_SMOKE_OUT ORC_STATE_FILE ELECTRON_NO_ATTACH_CONSOLE
for try in 1 2 3; do
  start=$(date +%s)
  echo "$(date '+%T') starting electron (try $try)"
  node_modules/.bin/electron .
  code=$?
  echo "$(date '+%T') electron exited with code $code after $(( $(date +%s) - start ))s"
  # A long run means the user closed it; a quick exit may be the single-instance lock not yet released.
  [ $(( $(date +%s) - start )) -ge 10 ] && exit 0
  sleep 2
done
