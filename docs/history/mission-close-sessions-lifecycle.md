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

## run_app (removed)
A main-only `run_app(name)` MCP tool was added and then **removed** (see `mission-close-sessions-run-app-button.md`). It is replaced by a Run app / Stop app button in the Main session header (`MainSessionActions.tsx`, IPCs `app:run-orc` / `app:orc-exists`) that runs the ORC branch. No `run_app` tool, confirm type or prompt line exists any more; `stop_mission` is untouched.

## Verification pass (verify-fixes)
- `tests/free.sh`: first run FAILED at the hidden UI replay (typecheck, unit tests, `control-server.smoke` all PASS). Cause: this mission's Run app button made the Main session action bar wider than the right panel (button clipped, horizontal scrollbar, layout 10px short). Fixed with `flex-wrap` on the action bar (`App.tsx`) and on `MainSessionActions`' row. Second run: typecheck, unit tests, replay and crash/quit recovery all PASS. Read `screenshot-19-header-main-session.png`: Integrate, Merge to main, Run app (disabled, no ORC branch/run command in the sandbox) and Stop all fit in one row.
- Integrated-but-unmerged missions stay open on purpose (the human may still talk to the coordinator). They are now labelled plainly in `list_missions` (lifecycle tag) and `missions_summary`: integrated, waiting for Merge to main, sessions idle but still open, `stop_mission` closes them. No auto-close timer.
- New unit tests: `stop-agent.test.ts` (stopMissionRecorded writes `## Outcome` "stopped", once only) and `mission-flow.test.ts` (merge writes Outcome "merged").
- Flakiness: after the fix, one full free.sh run passed every stage (out2). Later reruns (labels/tests only changed since) failed different, unrelated replay checks each time (Integrate/merge steps; folded-coordinator checks), so the hidden replay looks timing-flaky under load. The last rerun was stopped by the human before finishing.
