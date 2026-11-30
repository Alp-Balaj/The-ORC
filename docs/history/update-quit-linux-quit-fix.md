# Update and reopen: the old app never quit (Linux)

**Evidence:** relaunch.log showed only "waiting for pid 3638" at 16:49:46; electron 3638 stayed alive with its claude children (inspected read-only via ps).
**Root cause (not provable from code alone):** `updateApp` only called `app.quit()`. The code has no `preventDefault` on before-quit/close, so the quit was a graceful quit with no deadline. On the live app it never completed (the window/renderer or the pty/claude children kept the process alive), and nothing forced exit. The relauncher then waited 60s and started electron, which exited at once on the single-instance lock (log: 3 tries, exit code 0 after 0-1s).
**Fix:**
- `src/main/app-update.ts`: `quitWithDeadline()` = `app.quit()`, then after 6s run the registered save-and-stop routine and `app.exit(0)`. `index.ts` registers it via `setBeforeForcedExit` (saveNow, freeze, appRunner/missions shutdown, control.close), the same steps as window-all-closed. Sessions resume from the saved state.
- `scripts/orc-relaunch.sh`: waits 20s (was 60s) for the pid, then SIGKILLs it if the event loop is wedged, then starts electron (existing retry loop kept).
**Verified:** `pnpm typecheck`. Scripted check: a process ignoring SIGTERM plus a fake electron; the relauncher killed it and started the "new build". Not run: a real Electron quit (the live app holds the lock; no windowed run allowed).

## Verifier follow-up
- **Orphaned children on SIGKILL:** `orc-relaunch.sh` now snapshots the old pid's descendants (recursive `pgrep -P`, only that tree), SIGTERMs them, waits 2s, SIGKILLs them, then SIGKILLs the app. Sessions resume from the state saved before quit began. Scripted check: a SIGTERM-ignoring parent with a child; the child was stopped and the new build started.
- **Double shutdown:** `stopAll()` in `index.ts` saves each time but runs appRunner/missions shutdown and `control.close()` once (run-once flag); used by window-all-closed and the forced exit.
- **Unit test:** the logic moved to `src/main/quit-deadline.ts` (injected quit/cleanup/exit/timer); `tests/quit-deadline.test.ts` (added to `tests/free.sh`) checks save-first, forced exit at the deadline, nothing extra before it. `quitWithDeadline` now also saves before `app.quit()`.
- **Main process wedged so the 6s timer never fires:** covered by the relauncher's SIGKILL after 20s; no further change.
- **Real electron through the script:** not run. The live ORC holds the single-instance lock and a windowed run is barred; only fake-electron scripted checks were done.
