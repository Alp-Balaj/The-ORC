# P13: main session as primary interface

- MCP tools for the main session only: `merge_to_main`, `push`, `missions_summary` (control-server.ts RoleTools.main).
- merge/push each ask the human once via the broker in `src/main/main-tools.ts` -> `main-confirm:changed` -> `MainConfirmDialog.tsx`. Settings `skipMergeConfirm` / `skipPushConfirm` (default off) live in userData/main-tool-settings.json, toggled in the header settings menu.
- `missionsSummary(views)` in main-tools.ts is the swap point for the future communication package; also appended to `list_missions`.
- Git `permissions.deny` unchanged on all sessions. `mainSessionPrompt` rewritten.
- Notes: no confirm timeout; push of a non-default branch shows no ahead count.
