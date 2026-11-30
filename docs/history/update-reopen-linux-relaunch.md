# Update and reopen on Linux (relaunch)

**Symptom:** on Omarchy/Hyprland the app quit after Update and reopen but never came back.

**Evidence (and what is not proven):**
- Real launch chain: desktop entry -> `orc-launch.sh` -> `orc-app.sh` -> electron, under uwsm (`systemd-run --user --scope ... gtk-launch`). Chromium also moves each instance into its own transient scope `app-the\x2dorc-<pid>.scope` (journal; `KillMode=control-group`). The old relauncher was a child of the app, so it lived in that scope, and its output went to `/dev/null`, so a failed start left no trace.
- A stand-in (scratch Electron app, own userData, inside `systemd-run --user --scope`) relaunched fine with the old bash loop, so a scope teardown / lock race was NOT reproduced. The exact failure on the owner's machine could not be reproduced without touching the live app; the old code gave no log to read.

**Fix (defensive, logs the cause next time):**
- New `scripts/orc-relaunch.sh <old-pid> <app-dir>`: waits for the old pid, unsets inherited `ELECTRON_RUN_AS_NODE`/`ORC_SMOKE_OUT`/`ORC_STATE_FILE`, starts electron, logs everything to `~/.local/state/the-orc/relaunch.log` (`ORC_RELAUNCH_LOG` overrides), retries up to 3 times if it exits within 10 s (e.g. single-instance lock not yet free).
- `relaunchAfterExit()` on Linux (when `/usr/bin/systemd-run` exists) starts that script via `systemd-run --user --scope --unit orc-relaunch-<pid>` so it is not in the dying app's scope. macOS (and Linux without systemd) keeps a plain detached `bash` spawn, now of the same script.
- Verified with a scratch app dir and a fake electron under a scope (script runs, logs, retries). If it still fails, read `relaunch.log`.
