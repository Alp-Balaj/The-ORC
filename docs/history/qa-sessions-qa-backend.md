# QA sessions: main-process side (mission qa-sessions, worker qa-backend)

QA runs only on demand. Nothing starts it automatically. Integrate, integrate_mission and the queue's
auto-integrate never look at QA. Merge to main never refuses because of QA. It only asks the human.
This version reuses the prompt and ideas from `integration/new-feature` (9d243c1, the old lead
architecture), minus everything that was tied to leads or gating.

## Contract (src/shared/types.ts, preload, IPC)

```ts
type AgentRole = 'coordinator' | 'worker' | 'merger' | 'qa'
type ModelRole = 'coordinator' | 'worker' | 'subagent' | 'advisor' | 'verifier' | 'qa'   // DefaultRoleModels.qa = 'sonnet'

interface QaFinding { severity: 'high' | 'medium' | 'low'; title: string; detail: string }
interface QaRunView {
  id: string
  startedAt: number
  endedAt: number | null
  state: 'running' | 'passed' | 'failed' | 'error'   // error = ended without a verdict
  trigger: 'button' | 'coordinator'
  commit: string            // mission branch HEAD when the run started
  focus: string | null
  sessionName: string       // "<mission>/qa-N"
  findings: QaFinding[]
  summary: string | null    // report_qa summary, or why it errored ("interrupted by restart", "stopped by you", ...)
}
interface QaSkip { missionId: string; name: string; state: 'none' | 'running' | 'failed' | 'error' }

MissionView.qaRuns: QaRunView[]   // oldest first, latest last
```

- Preload `runQa(missionId, focus?) → Promise<{ ok, message, run? }>` goes to IPC `missions:run-qa` (id, focus?)
  with trigger 'button'. If a run is already going, it returns `ok: false`, `run` = the running one, and a
  status message.
- Preload `qaSkips(repo) → Promise<QaSkip[]>` goes to IPC `orc:qa-skips`. It lists missions with
  `integrated && !mergedToMain` whose latest run is missing or not `passed`. This is the brief's literal
  predicate. It is a bit wider than `integratedIn` (the missions Merge to main ends), because it also
  includes missions that have newer unintegrated work.
- The renderer shows its "skip QA?" prompt when this list is non-empty.
- QA sessions are AgentView entries with `role: 'qa'`, `branch: null` and `cwd` = the mission worktree.
  - The human's Stop on the card (`stopWorker`) ends the run as `error` ("stopped by you").
  - Once the run ends, the agent is shut down, so `shownAgents` hides it.

## MCP tools (control-server.ts)
- `run_qa({ focus? })` is for the coordinator only (`RoleTools.coordinator`). It returns at once
  ("Started QA session …") and the findings follow as an `[The ORC]` message. The coordinator prompt
  describes it as optional and on demand.
- `report_qa({ verdict: 'pass'|'fail', summary, findings: [{severity, title, detail}] })` is for QA sessions only.
- The qa role's tool set is report_qa, ask_human and search_history. The other handlers refuse a qa caller:
  - spawn_agent, stop_agent, integrate_mission, set_ready and propose_split are coordinator-only.
  - report_done tells it to use report_qa.
- Both tools are in `OrcTools` (pre-approved).

## How a run starts (`Missions.runQa`)
1. Refusals:
   - a running run returns it;
   - the mission is paused;
   - one is already starting (`qaStarting`);
   - the mission is stopped or already in main;
   - the worktree is missing.
2. It records `commit` = `git rev-parse HEAD` in the mission worktree and computes the diff stat against
   the base (`combinedDiff`).
3. It launches the agent: name `qa-N`, role `qa`, parent = the coordinator, cwd = the mission worktree.
   - Prompt: `qaPrompt` in claude-launch.ts, with the brief, the workers' done summaries, the diff stat,
     the focus and the gate command.
   - Model: `mission.models.qa`. Effort: medium (`defaultEffort` for 'qa').
   - Like every session: the mission's permission mode, the git-write deny, and the Agent/Task deny.
4. It pushes the `QaRunView`, then adds a feed entry.

The prompt forbids editing the mission's files or creating files in the worktree (scratch work goes in its
scratchpad). It forbids billed and e2e tests and says to end with report_qa. This is enforced by the
prompt only, apart from the git deny.

## How a run ends
- **report_qa:** `qaEnd` sets the state, findings, summary and endedAt, marks the agent shutDown, writes
  a record section and a feed entry, and kills the session 400 ms later (`endAgent`). If the mission is
  running, it delivers `[The ORC] QA PASSED|FAILED (session, commit, focus). summary Findings: 1. [sev] title: detail …`
  to the coordinator. The coordinator gets this on every run, including button runs, capped at about 3.5k characters.
- **Error:** the run becomes `error` and the coordinator gets the reason. This happens when the session:
  - exits without a verdict (`terminalExited`);
  - is stopped by the human (`stopWorker`);
  - goes down with the mission (`stopMission`). Here no message is sent, because the mission is no longer running.
- **Restart:** `running` runs are restored as `error` with summary "interrupted by restart". QA agents are
  dropped on restore, like merge agents, and `restartMission` never brings them back. Old snapshots load
  with `qaRuns: []`. A saved `models` without a `qa` key gets `'sonnet'`; an explicit `null` is kept.

## Merge to main
- `mergeToMain` and `mergeMainNow` take no QA parameter and never refuse for QA.
- The main session's `merge_to_main` tool (index.ts) asks through `mainConfirms` whenever `qaSkips(repo)`
  is non-empty, even with `skipMergeConfirm`. The detail line reads "Are you sure you want to skip QA? No
  passed QA run: a (never run), b (failed)". Answering No returns 'cancelled by human'.

## Notes for the UI
- A crashed QA session is not a mission failure: `missionFailure` skips role `qa`. `shownAgents` still shows
  the crashed card until it is dismissed.
- A QA session that ends its turn without calling report_qa keeps its run `running` and blocks new runs.
  The way out is the human's Stop on its card (`stopWorker` → `error`).
- `src/renderer/src/lib/ready.ts:14` counts every live non-coordinator agent as a worker, so a running QA
  session (merge null) keeps `missionReady` false. Filter `a.role !== 'qa'` there if QA should not affect
  readiness (renderer, owned by qa-ui).

## Left out
- From the reference: gating (qaBefore, holds, override), lead/integration targets, and the throwaway QA worktree.
  QA now tests the shared mission worktree.
- No live-agent limit check for a QA run.
- The renderer needs `qa: 'QA'` in `roleLabel` (src/renderer/src/components/ModelFields.tsx). Until the UI
  worker adds it, `pnpm typecheck` fails on that one line.
- `tests/compat-load.test.ts` was not edited: its model literals are deliberately old-format saved
  states, and tests/ is outside the tsconfig.
