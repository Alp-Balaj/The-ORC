#!/usr/bin/env bash
# Starts the stable copy again after the running ORC has exited (Update and reopen).
#   scripts/orc-relaunch.sh <old-pid> <app-dir>
# Everything is logged to ~/.local/state/the-orc/relaunch.log (ORC_RELAUNCH_LOG overrides).
pid="$1"; app="$2"
log="${ORC_RELAUNCH_LOG:-$HOME/.local/state/the-orc/relaunch.log}"
mkdir -p "$(dirname "$log")"
[ "$(wc -c <"$log" 2>/dev/null || echo 0)" -gt 1048576 ] && : >"$log"
exec >>"$log" 2>&1 </dev/null
# Every exit leaves a line saying how it ended (the explicit reason lines below say why; this one says the status).
trap 'rc=$?; echo "$(date "+%T") relaunch: script exiting with status $rc"' EXIT
trap 'echo "$(date "+%T") relaunch: got a signal; stopping (electron, if running, is not touched)"; exit 1' HUP INT TERM
echo "--- $(date '+%F %T') relaunch: waiting for pid $pid, app dir $app (relauncher pid $$)"
for _ in $(seq 1 67); do kill -0 "$pid" 2>/dev/null || break; sleep 0.3; done
# Pids this script must never kill: its own pid and every ancestor. The relauncher is a child of the old app
# when systemd-run starts it, so the old app's tree contains it; killing it here made the relaunch stop silently.
self_chain=" $$ "
p=$$
while p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ') && [ -n "$p" ] && [ "$p" -gt 1 ]; do self_chain="$self_chain$p "; done
# The app force-exits itself after a few seconds; if it is still here after 20s (event loop wedged), SIGKILL it.
# State was saved before quit began, and sessions resume from it on the next launch.
descendants() {
  local c
  for c in $(pgrep -P "$1" 2>/dev/null); do
    case "$self_chain" in *" $c "*) continue ;; esac
    echo "$c"; descendants "$c"
  done
}
if kill -0 "$pid" 2>/dev/null; then
  # Only the old app's own process tree: stop its claude/pty children first (SIGTERM, then SIGKILL) so they release
  # their sessions and worktrees; the sessions resume from the saved state. Snapshot before killing the parent.
  kids=$(descendants "$pid" | tr '\n' ' ')
  echo "old pid $pid still alive after 20s; stopping its children ($kids) then SIGKILL"
  [ -n "$kids" ] && kill -TERM $kids 2>/dev/null
  sleep 2
  [ -n "$kids" ] && kill -KILL $kids 2>/dev/null
  kill -9 "$pid" 2>/dev/null; sleep 1
fi
kill -0 "$pid" 2>/dev/null && echo "old pid $pid still alive; starting anyway"
cd "$app" || { echo "$(date '+%T') relaunch: cannot cd to $app; not starting electron"; exit 1; }
# Inherited from the old app, not wanted by the new one.
unset ELECTRON_RUN_AS_NODE ORC_SMOKE_OUT ORC_STATE_FILE ELECTRON_NO_ATTACH_CONSOLE
for try in 1 2 3; do
  start=$(date +%s)
  echo "$(date '+%T') starting electron (try $try)"
  node_modules/.bin/electron .
  code=$?
  dur=$(( $(date +%s) - start ))
  echo "$(date '+%T') electron exited with code $code after ${dur}s"
  # A long run means the user closed it; a quick exit may be the single-instance lock not yet released.
  if [ "$dur" -ge 10 ]; then echo "$(date '+%T') relaunch: electron ran ${dur}s, so the user closed it; done"; exit 0; fi
  sleep 2
done
echo "$(date '+%T') relaunch: giving up after 3 quick exits (each under 10s). Another instance may hold the single-instance lock (e.g. the app was launched by hand); not starting again"
exit 1
