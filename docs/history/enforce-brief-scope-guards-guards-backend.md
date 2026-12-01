# enforce-brief-scope-guards: guards-backend

## Read-only missions
- `Mission.readOnly/reportPath` (default `docs/audit/`), persisted, in `MissionView`. `StartMissionRequest.readOnly/reportPath`; `start_mission` MCP params `read_only`, `report_path`.
- If `read_only` is omitted and the brief matches `detectReadOnlyBrief` (src/shared/read-only.ts), start_mission does NOT start and returns a `suggestReadOnly` text for the main session to ask the human.
- Every launch (`startSession`) gets `ReadOnlyDenyRules` (src/main/read-only.ts: rm/mv/cp/sed -i/dotnet ef...). Edit/Write/NotebookEdit and shell redirects/tee are enforced in the PreToolUse hook (`missions.hookEvent` -> `checkReadOnlyTool` -> `denyReply`, JSON permissionDecision deny): allowed only under reportPath. The hook command fails open if the app is down.
- Human-only switch: `setMissionReadOnly(id, readOnly, {confirmed:true, reason?})`. The hook layer lifts at once; static deny rules of already-running sessions stay until restart; new workers and relaunches use the new settings.
- spawn_agent refuses tasks matching `taskImpliesWriting` in read-only missions. Prompts carry `readOnlyRules`.

## Verifier blocks merge
- `mergeMission` (integrate_mission, human integrate, approveReview, auto-integrate) and `mergeToMain` refuse on latest FAIL unless `{override:true, reason}`; override is written to the record ("Verifier override") and `verifierOverrides`.
- Read-only: `applyReadOnlyCheck` forces FAIL when the diff touches files outside reportPath.
- `MainConfirmRequest.verifierBlocks`; `answerMainConfirm(id, ok, override)`.

## Scope sign-offs
- `ask_human scope_change:true` -> on the human's answer an approval is stored (`approvals`), written as "Approvals / scope sign-offs", and passed to the Verifier prompt (template now has a SCOPE paragraph). Coordinator/worker prompts carry `ScopeRule`.

## Status
tests/free.sh: typecheck and 9 checks PASS, one step FAILs ("FAIL 1"); not investigated (stopped by the human). Not run: any live check of the hook denial.
