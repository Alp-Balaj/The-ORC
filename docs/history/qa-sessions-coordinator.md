# qa-sessions (coordinator notes)

QA sessions rebuilt on the current architecture (one coordinator per mission, workers merged into
the mission branch, no leads). The old lead-based attempt (integration/new-feature @ 9d243c1) was
used as a reference only.

- Backend: `docs/history/qa-sessions-qa-backend.md` (contract: agent role and model role `qa`,
  QaRunView/QaFinding/QaSkip, MissionView.qaRuns, run_qa / report_qa MCP tools, runQa / qaSkips
  preload, persistence).
- Renderer: `docs/history/qa-sessions-qa-ui.md` (QaControls.tsx, header Run QA + badge, skip-QA
  dialog on both Merge to main buttons, QA model row, replay screens).

## Owner decisions applied
- QA runs only on demand: the header Run QA button, or the coordinator's optional `run_qa`. Nothing
  starts it automatically, and integrate (into the ORC branch) has no QA references.
- Merge to main is never blocked. When any mission about to go to main has no passed latest QA run,
  the owner gets "Are you sure you want to skip QA?" with Yes and No. The main session's
  `merge_to_main` tool asks the same question even when skipMergeConfirm is on.
- There is no hold state, no override and no "QA before" setting.

## Verified
- `pnpm typecheck` and `pnpm build` pass on the merged mission branch.
- The hidden replay (`ORC_SMOKE_SCENARIO=replay`) passes every QA check. Screens read by the coordinator:
  - `qa-header-running`
  - `qa-header-badge-expanded`
  - `qa-skip-dialog`
  - `qa-model-settings`
- Two replay checks unrelated to QA fail: the overview git graph needs more than 3 commits, and the
  commit detail check depends on it. orc-sandbox has lost its history and now has one commit, which
  was re-inited with the owner's OK.

## Not verified
- A real QA session end to end: start it, `report_qa`, then the [The ORC] message to the coordinator
  and the restart → error path. That needs billed Claude sessions, which were not run.
- `tests/e2e.sh` expects the `orc-baseline` tag (4599c7a) in orc-sandbox, which no longer exists.
