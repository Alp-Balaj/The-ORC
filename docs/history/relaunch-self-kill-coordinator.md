# Relaunch self-kill (Update and reopen on Linux)

## Confirmed cause
`relaunchAfterExit` (src/main/app-update.ts) starts the relauncher with `systemd-run --user --scope ... bash scripts/orc-relaunch.sh <app-pid> <appDir>`.
`--scope` execs in place, so the relauncher bash is a direct child of the old app. The script's `descendants "$pid"`
(recursive `pgrep -P`) therefore returns the relauncher's own pid and its command-substitution subshells, and
`kill -TERM $kids` kills the relauncher itself. Nothing after that line runs: no "starting electron".

Stand-in reproduction (HEAD script, old spawn, old app ignores SIGTERM, relauncher pid 563826 is a child of the stand-in):
```
--- 2026-11-30 20:53:19 relaunch: waiting for pid 563815, app dir .../scratchpad/appdir
old pid 563815 still alive after 20s; stopping its children (563824 563825 563826 564227 564228 564240 564229 ) then SIGKILL
```
563826 is the relauncher. The log ends there, and the fake electron marker file stayed empty.

## Fix (scripts/orc-relaunch.sh)
- The script records its own pid and every ancestor (`ps -o ppid=` walk). `descendants` skips anything in that chain
  and never descends into it, so the relauncher and its subshells can never be in the kill list. The old app pid itself
  is still SIGKILLed as before.
- Explicit reason line on every exit: cd failure, normal exit after a run of 10s or more, "giving up after 3 quick
  exits" (the message names a single-instance lock held by a manual launch as a likely cause). An EXIT trap logs
  the final status (it captures `$?` first, since `$(date)` in the trap would reset it). HUP/INT/TERM handlers log
  and exit. Handlers are used rather than `trap '' TERM HUP`, because ignored dispositions survive exec into electron.
- Env unsets unchanged. Nothing else inherited was judged necessary to unset.

Why no detach (setsid/re-exec): the guard alone fixes the self-kill and works with the old spawn. Detaching would
add a re-exec and a marker variable, and a setsid assumption that macOS plain-bash spawns lack. Not worth it.

## Verified with a stand-in (scratch only, no repo tests)
Stand-in old app, scratch app dir with a fake electron that logs its PPID and SigIgn. Normal-launch SigIgn is
`0000000000000000`, the same as under the relauncher, for all runs.
- Old spawn (systemd-run --scope), clean exit: "starting electron (try 1)", electron ran 12s, "done", status 0.
- Old spawn, hang: kill list is `563824 563825`-style sleeps only (relauncher excluded); "starting electron" at +24s;
  electron ran; status 0; no stray processes; no `orc-relaunch-test-*` units left.
- Plain `bash` spawn (no systemd), hang: same result as above.
- Fake electron exits at once: three tries, then "giving up after 3 quick exits ...", status 1.
- Bad app dir: "cannot cd to ...; not starting electron", status 1.
- External TERM to the relauncher while waiting: "got a signal; stopping", status 1.
- The owner's `~/.local/state/the-orc/relaunch.log` was not touched (mtime and sha256 checked).

## Go-live
- scripts/orc-relaunch.sh: goes live on the update that installs it. The old app spawns the new script, which carries the
  guard, so it works with the old spawn code.
- src/main/app-update.ts: unchanged in this mission. No spawn change is needed; `--scope` stays (a transient service
  would not inherit WAYLAND_DISPLAY or ORC_RELAUNCH_LOG).
