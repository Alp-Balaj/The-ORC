import { clipboard, contextBridge, ipcRenderer } from 'electron'
import type { VerifierOverride } from '../shared/read-only.ts'
import type { EnrollmentScan, GithubAccountView, MainConfirmRequest, MainToolSettings, MainSessionView, AppRunView, AutopilotPatch, AutopilotView, DiffView, MissionView, PermissionMode, PlanUsageView, QaRunView, QaSkip, QueueView, RoleModels, RulesView, SpaceView, StartMissionRequest, VerifierBlockView } from '../shared/types.ts'
import type { HistoryDetail, HistoryHit, HistoryList } from '../shared/history-types.ts'
import type { ClaudeAccountView } from '../shared/claude-accounts-types.ts'
import type { OverviewCommitDetail, OverviewLog } from '../shared/overview-types.ts'

export type SpacePatch = { gateCommand?: string | null; maxLive?: number; recordsDir?: string | null; runCommand?: string | null; models?: Partial<RoleModels>; usageThreshold?: number; idleStopMinutes?: number; maxParallel?: number; notifications?: boolean; autoIntegrate?: boolean; briefPreamble?: string; colorOverride?: string | null; initialsOverride?: string | null; active?: boolean }

function listen<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const fn = (_e: unknown, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.off(channel, fn)
}

const api = {
  githubStatus: (): Promise<GithubAccountView> => ipcRenderer.invoke('github:status'),
  githubConnect: (): Promise<GithubAccountView> => ipcRenderer.invoke('github:connect'),
  githubCancel: (): Promise<GithubAccountView> => ipcRenderer.invoke('github:cancel'),
  githubDisconnect: (): Promise<GithubAccountView> => ipcRenderer.invoke('github:disconnect'),
  updateApp: (): Promise<string> => ipcRenderer.invoke('app-update:run'),
  canRestartOnUpdate: (): Promise<boolean> => ipcRenderer.invoke('app-update:can-restart'),
  createDesktopShortcut: (accent?: string): Promise<{ status: 'created' | 'exists' | 'unsupported'; path?: string; message: string }> => ipcRenderer.invoke('desktop-shortcut:create', accent),
  listClaudeAccounts: (): Promise<ClaudeAccountView[]> => ipcRenderer.invoke('claude-accounts:list'),
  addClaudeAccount: (name: string): Promise<string> => ipcRenderer.invoke('claude-accounts:add', name),
  loginClaudeAccount: (id: string): Promise<void> => ipcRenderer.invoke('claude-accounts:login', id),
  cancelClaudeLogin: (id: string): Promise<void> => ipcRenderer.invoke('claude-accounts:cancel-login', id),
  submitClaudeLoginCode: (id: string, code: string): Promise<void> => ipcRenderer.invoke('claude-accounts:submit-code', id, code),
  setActiveClaudeAccount: (id: string): Promise<void> => ipcRenderer.invoke('claude-accounts:set-active', id),
  renameClaudeAccount: (id: string, name: string): Promise<void> => ipcRenderer.invoke('claude-accounts:rename', id, name),
  removeClaudeAccount: (id: string): Promise<void> => ipcRenderer.invoke('claude-accounts:remove', id),
  /** A space's main session (one per repo; it oversees only that repo's missions). */
  mainSession: (repoPath: string): Promise<MainSessionView> => ipcRenderer.invoke('main:get', repoPath),
  /** The main session's pending confirmation (merge_to_main, push), or null when none. */
  onMainConfirm: (cb: (r: MainConfirmRequest | null) => void) => listen<[MainConfirmRequest | null]>('main-confirm:changed', cb),
  /** `override` ({override:true, reason}) is required when the request's verifierBlocks has a blocking (FAIL) entry. */
  answerMainConfirm: (id: string, ok: boolean, override?: VerifierOverride): Promise<void> => ipcRenderer.invoke('main-confirm:answer', id, ok, override),
  getMainToolSettings: (): Promise<MainToolSettings> => ipcRenderer.invoke('main-tool-settings:get'),
  setMainToolSettings: (s: MainToolSettings): Promise<MainToolSettings> => ipcRenderer.invoke('main-tool-settings:set', s),
  /** Fires with the view of whichever repo's main session changed (view.repoPath). */
  onMainSession: (cb: (v: MainSessionView) => void) => listen<[MainSessionView]>('main:changed', cb),
  /** Starts a new session for that repo's main session; no-op when already running. */
  startMainSession: (repoPath: string): Promise<void> => ipcRenderer.invoke('main:start', repoPath),
  stopMainSession: (repoPath: string): Promise<void> => ipcRenderer.invoke('main:stop', repoPath),
  listMissions: (): Promise<MissionView[]> => ipcRenderer.invoke('missions:list'),
  resumedAtLaunch: (): Promise<{ id: string; name: string }[]> => ipcRenderer.invoke('missions:resumed-at-launch'),
  stopResumed: (): Promise<void> => ipcRenderer.invoke('missions:stop-resumed'),
  dismissResumed: (): Promise<void> => ipcRenderer.invoke('missions:dismiss-resumed'),
  startMission: (req: StartMissionRequest): Promise<string> =>
    ipcRenderer.invoke('missions:start', req),
  stopMission: (id: string): Promise<void> => ipcRenderer.invoke('missions:stop', id),
  restartMission: (id: string): Promise<void> => ipcRenderer.invoke('missions:restart', id),
  pauseMission: (id: string): Promise<void> => ipcRenderer.invoke('missions:pause', id),
  removeMission: (id: string): Promise<boolean> => ipcRenderer.invoke('missions:remove', id),
  resumeMission: (id: string): Promise<void> => ipcRenderer.invoke('missions:resume', id),
  updateSpace: (root: string, patch: SpacePatch): Promise<void> => ipcRenderer.invoke('spaces:update', root, patch),
  decideSplit: (id: string, approve: boolean, note: string | null): Promise<void> => ipcRenderer.invoke('missions:decide-split', id, approve, note),
  /** Checkpointed: approves the mission's diff review; integrate_mission then merges it into the ORC branch. */
  /** FAIL verdict: pass override {override:true, reason}; resolves with verifierBlock set when refused. */
  approveReview: (id: string, override?: VerifierOverride): Promise<{ ok: boolean; message: string; pending?: boolean; verifierBlock?: VerifierBlockView }> => ipcRenderer.invoke('missions:approve-review', id, override),
  /** HUMAN ONLY: switch read-only on/off. confirmation.confirmed must be true (else refused). Lifting: new workers are unrestricted; running sessions keep rm/mv/cp/sed -i/dotnet ef denied until restarted. */
  setMissionReadOnly: (id: string, readOnly: boolean, confirmation: { confirmed: boolean; reason?: string }): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('missions:set-read-only', id, readOnly, confirmation),
  stopWorker: (id: string, agent: string): Promise<void> => ipcRenderer.invoke('missions:stop-worker', id, agent),
  workerDiff: (id: string, agent: string): Promise<DiffView | null> => ipcRenderer.invoke('missions:worker-diff', id, agent),
  dismissAgent: (id: string, agent: string): Promise<void> => ipcRenderer.invoke('missions:dismiss-agent', id, agent),
  missionDiff: (id: string): Promise<DiffView | null> => ipcRenderer.invoke('missions:diff', id),
  integrationDiff: (id: string, n: number): Promise<DiffView | null> => ipcRenderer.invoke('missions:integration-diff', id, n),
  runGate: (id: string): Promise<void> => ipcRenderer.invoke('missions:run-gate', id),
  /** Starts a QA session on the mission's current work (one at a time: a second call returns the running one). */
  runQa: (missionId: string, focus?: string): Promise<{ ok: boolean; message: string; run?: QaRunView }> => ipcRenderer.invoke('missions:run-qa', missionId, focus),
  /** Missions awaiting Merge to main whose latest QA run is missing or did not pass (read-only). */
  qaSkips: (repo: string): Promise<QaSkip[]> => ipcRenderer.invoke('orc:qa-skips', repo),
  /** Checkpointed: sends the coordinator the human's note; it makes the changes and integrates again. */
  requestChanges: (id: string, note: string): Promise<void> => ipcRenderer.invoke('missions:request-changes', id, note),
  /** Sends the Verifier's findings to the mission's coordinator. */
  sendVerifierFindings: (id: string): Promise<void> => ipcRenderer.invoke('missions:send-verifier-findings', id),
  answerQuestion: (id: string, agent: string, answer: string): Promise<void> => ipcRenderer.invoke('missions:answer-question', id, agent, answer),
  runVerifier: (id: string): Promise<void> => ipcRenderer.invoke('missions:run-verifier', id),
  /** Integrates a mission into its repo's ORC branch. */
  integrate: (id: string, override?: VerifierOverride): Promise<{ ok: boolean; message: string; files?: string[]; verifierBlock?: VerifierBlockView }> => ipcRenderer.invoke('missions:integrate', id, override),
  /** What Merge to main would bring: main...ORC branch. */
  orcDiff: (repo: string): Promise<DiffView | null> => ipcRenderer.invoke('orc:diff', repo),
  /** Merges the repo's ORC branch into main and clears out the missions now in main. */
  mergeToMain: (repo: string, override?: VerifierOverride): Promise<{ ok: boolean; message: string; cleared?: number; files?: string[]; verifierBlocks?: VerifierBlockView[] }> => ipcRenderer.invoke('orc:merge-to-main', repo, override),
  /** Merges main into the ORC branch (the way forward when Merge to main is blocked by main moving). */
  updateFromMain: (repo: string): Promise<{ ok: boolean; message: string; files?: string[] }> => ipcRenderer.invoke('orc:update-from-main', repo),
  /** The branch Push to GitHub would push, and its remote (null: none configured). */
  pushTarget: (repo: string): Promise<{ branch: string; remote: string | null; ahead: number | null } | null> => ipcRenderer.invoke('orc:push-target', repo),
  /** `git push -u <remote> <main>`: never forced; the human's click only. */
  pushToRemote: (repo: string): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('orc:push', repo),
  setGateCommand: (root: string, command: string | null): Promise<void> => ipcRenderer.invoke('spaces:set-gate', root, command),
  pickRepo: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-repo'),
  listSpaces: (): Promise<SpaceView[]> => ipcRenderer.invoke('spaces:list'),
  addSpace: (path: string): Promise<string> => ipcRenderer.invoke('spaces:add', path),
  removeSpace: (root: string): Promise<void> => ipcRenderer.invoke('spaces:remove', root),
  scanRepo: (root: string): Promise<EnrollmentScan> => ipcRenderer.invoke('onboarding:scan', root),
  createClaudeMd: (root: string): Promise<boolean> => ipcRenderer.invoke('onboarding:create-claude-md', root),
  enrollSpace: (root: string): Promise<void> => ipcRenderer.invoke('onboarding:enroll', root),
  resetEnrollment: (root: string): Promise<void> => ipcRenderer.invoke('onboarding:reset', root),
  onSpaces: (cb: (s: SpaceView[]) => void) => listen<[SpaceView[]]>('spaces:changed', cb),
  runApp: (missionId: string): Promise<void> => ipcRenderer.invoke('app:run', missionId),
  runOrcApp: (repo: string): Promise<void> => ipcRenderer.invoke('app:run-orc', repo),
  orcBranchExists: (repo: string): Promise<boolean> => ipcRenderer.invoke('app:orc-exists', repo),
  stopApp: (): Promise<void> => ipcRenderer.invoke('app:stop'),
  pendingAppRestore: (): Promise<{ missionId: string; missionName: string } | null> => ipcRenderer.invoke('app:pending-restore'),
  startAppRestore: (): Promise<void> => ipcRenderer.invoke('app:restore-start'),
  dismissAppRestore: (): Promise<void> => ipcRenderer.invoke('app:restore-dismiss'),
  currentApp: (): Promise<AppRunView | null> => ipcRenderer.invoke('app:current'),
  onApp: (cb: (run: AppRunView | null) => void) => listen<[AppRunView | null]>('app:changed', cb),
  onMissions: (cb: (m: MissionView[]) => void) => listen<[MissionView[]]>('missions:changed', cb),
  listQueues: (): Promise<QueueView[]> => ipcRenderer.invoke('queue:list'),
  onQueues: (cb: (q: QueueView[]) => void) => listen<[QueueView[]]>('queue:changed', cb),
  queueAdd: (root: string, title: string, details: string): Promise<void> => ipcRenderer.invoke('queue:add', root, title, details),
  queueUpdate: (root: string, id: string, patch: { title?: string; details?: string }): Promise<void> => ipcRenderer.invoke('queue:update', root, id, patch),
  queueRemove: (root: string, id: string): Promise<void> => ipcRenderer.invoke('queue:remove', root, id),
  /** Every item id of the space, in the new order. */
  queueClear: (root: string, scope: 'done' | 'all'): Promise<void> => ipcRenderer.invoke('queue:clear', root, scope),
  queueReorder: (root: string, ids: string[]): Promise<void> => ipcRenderer.invoke('queue:reorder', root, ids),
  /** Starts or resumes the queue; red flags on the current item are acknowledged. */
  queueStart: (root: string, permissionMode: PermissionMode): Promise<void> => ipcRenderer.invoke('queue:start', root, permissionMode),
  queuePause: (root: string): Promise<void> => ipcRenderer.invoke('queue:pause', root),
  rulesGet: (): Promise<RulesView> => ipcRenderer.invoke('rules:get'),
  onRules: (cb: (r: RulesView) => void) => listen<[RulesView]>('rules:changed', cb),
  rulesAccept: (id: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('rules:accept', id),
  rulesDismiss: (id: string): Promise<void> => ipcRenderer.invoke('rules:dismiss', id),
  rulesEdit: (line: number, text: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('rules:edit', line, text),
  rulesDelete: (line: number): Promise<void> => ipcRenderer.invoke('rules:delete', line),
  rulesRemember: (missionId: string, text: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('rules:remember', missionId, text),
  rulesProposeEdits: (missionId: string, n?: number): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('rules:propose-edits', missionId, n),
  listAutopilot: (): Promise<AutopilotView[]> => ipcRenderer.invoke('autopilot:list'),
  onAutopilot: (cb: (a: AutopilotView[]) => void) => listen<[AutopilotView[]]>('autopilot:changed', cb),
  autopilotSet: (root: string, patch: AutopilotPatch): Promise<void> => ipcRenderer.invoke('autopilot:set', root, patch),
  planUsage: (): Promise<PlanUsageView | null> => ipcRenderer.invoke('usage:get'),
  onPlanUsage: (cb: (u: PlanUsageView | null) => void) => listen<[PlanUsageView | null]>('usage:changed', cb),
  /** History browser: records + docs/history of one repo, one file, and BM25 search over them. */
  historyList: (repo: string): Promise<HistoryList> => ipcRenderer.invoke('history:list', repo),
  historyRead: (repo: string, file: string): Promise<HistoryDetail | null> => ipcRenderer.invoke('history:read', repo, file),
  historySearch: (repo: string, query: string): Promise<HistoryHit[]> => ipcRenderer.invoke('history:search', repo, query),
  /** Overview screen: read-only git log of the repo (paged) and one commit's files and trailers. */
  overviewLog: (repo: string, skip: number, limit: number): Promise<OverviewLog> => ipcRenderer.invoke('overview:log', repo, skip, limit),
  overviewCommit: (repo: string, sha: string): Promise<OverviewCommitDetail> => ipcRenderer.invoke('overview:commit', repo, sha),
  replay: (id: string): Promise<string> => ipcRenderer.invoke('terminal:replay', id),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:open-external', url),
  copyText: (text: string): void => clipboard.writeText(text),
  /** The mission/agent on screen, so notifications skip what the owner is already looking at. */
  setSelection: (missionId: string | null, terminalId: string | null): void => ipcRenderer.send('ui:selection', missionId, terminalId),
  onNotifySelect: (cb: (missionId: string, terminalId: string) => void) => listen<[string, string]>('notify:select', cb),
  setIconAccent: (hex: string): void => ipcRenderer.send('icon:set-accent', hex),
  setNativeTheme: (pref: 'light' | 'dark' | 'system'): void => ipcRenderer.send('theme:set-native', pref),
  pathLink: (id: string, path: string, line: number | null, col: number | null, open: boolean): Promise<boolean> => ipcRenderer.invoke('terminal:path-link', id, path, line, col, open),
  write: (id: string, data: string): void => ipcRenderer.send('terminal:write', id, data),
  resize: (id: string, cols: number, rows: number): void =>
    ipcRenderer.send('terminal:resize', id, cols, rows),
  onData: (cb: (id: string, data: string) => void) => listen<[string, string]>('terminal:data', cb),
  onExit: (cb: (id: string, code: number) => void) => listen<[string, number]>('terminal:exit', cb)
}

export type OrcApi = typeof api
contextBridge.exposeInMainWorld('orc', api)
