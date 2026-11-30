# mission-close-sessions / run-app-button

- Removed the `run_app` MCP tool (control-server tool + handler + RoleTools.main entry, main allow-list, prompt line, smoke test list, `run_app` confirm type). `stop_mission` untouched.
- Main session header (`MainSessionActions.tsx`) has a Run app / Stop app button. IPC `app:run-orc(repo)` runs the space's run command in the ORC worktree (`missionGit.orcPath`) through the same `appRunner.run` (id `orc:<repo>`, name `orc-integration`); `app:orc-exists(repo)` drives the disabled state. Errors show in a popover under the button.
- Not saved-restorable across ORC restarts: the restore check looks the id up as a mission and forgets it.
