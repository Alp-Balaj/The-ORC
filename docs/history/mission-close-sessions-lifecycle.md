# mission-close-sessions / lifecycle

## What was built
- `stop_mission(name)` (main role only, `control-server.ts` RoleTools.main; also in main-session allow list). Goes through the `MainConfirms` queue (dialog title/button handled in `MainConfirmDialog.tsx`; no skip setting: stopping is destructive, always confirm). Cancel returns `cancelled by human` unaltered. Confirm calls `Missions.stopMissionRecorded`: `stopMission` (kills coordinator + leads, state `stopped`, which restore does not resume) then writes `## Usage` and `## Outcome` (`stopped`) to the mission record. Returns stopped sessions and record path. The human's Stop button (`missions:stop` IPC) uses the same method.
- Finish trigger = **merge to main** (`Missions.mergeToMain`): it already stopped the sessions and wrote the "Merged" record; it now also writes `## Outcome` = `merged`. Chosen on purpose: after integrate_mission the coordinator may still get follow-up requests from the human, so an integrated-but-unmerged mission stays running and is labelled "awaiting merge to main"; the main session can `stop_mission` it.
- Lifecycle label (`lifecycleOf` in `main-tools.ts`): running / running+awaiting merge / finished (merged) / stopped, shown in each `## mission` heading of `list_missions`. Merged missions are cleared from the live list, so `list_missions` also prints "Past missions" parsed from the history records' `## Outcome` (`records.ts` `pastOutcomes`).
- Orphans (`orphans.ts`): `ps -eo pid,ppid,args`; a claude process that is not a tracked ORC terminal pid, nor a descendant of one or of the app, is reported (pid/name/cwd/command) at the end of `list_missions` and `missions_summary`. Read-only: nothing is ever killed. Windows: not reported.
- Main-session prompt (`claude-launch.ts`) describes all of it.

## Not done
- Missions stopped/merged before this change have no `## Outcome` section ("no outcome recorded").
- Not exercised end to end (billed/UI); only typecheck + unit tests.

## run_app (follow-up)
Main-only `run_app(name)`: confirm dialog (button "Run app"), then calls index.ts `runApp(id)`, the same function the UI's `app:run` IPC uses (builds the integration, `appRunner.run` starts a separate copy with its own data folder). Errors (no run command, merged mission) come back as text. Cancel returns `cancelled by human`. Prompt and allow list updated. Not launched in tests.
