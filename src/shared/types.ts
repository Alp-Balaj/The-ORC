/** coordinator: the mission's planner (spawns and messages the workers; never writes code).
 *  worker: a real Claude Code session in its own worktree and branch that does one task; the human
 *  can click into it and type to it. merger: the short-lived merge agent that resolves a conflict
 *  (a worker's merge into the mission branch, or the mission's into the ORC branch). qa: a QA
 *  session testing the mission's current work in the mission worktree (never commits or merges;
 *  ends with report_qa). */
export type AgentRole = 'coordinator' | 'worker' | 'merger' | 'qa'

/** working: mid-turn (or background tasks still running) · idle: turn finished · needs-you:
 *  waiting on a permission prompt or a question · done: reported done (a worker, until it gets new
 *  work) · exited: process ended. Old saved states may hold 'waiting'; it is mapped away on load. */
export type AgentStatus = 'starting' | 'working' | 'idle' | 'needs-you' | 'done' | 'exited'

/** The status a worker settles in when its turn has ended: done (reported, not in conflict) or idle. */
export function settledStatus(a: { doneSummary: string | null; merge: string | null }): 'done' | 'idle' {
  return a.doneSummary && a.merge !== 'conflict' ? 'done' : 'idle'
}

export interface ReportView {
  done: string
  left: string | null
  needsFromHuman: string | null
}

export interface AgentView {
  name: string
  sessionName: string
  role: AgentRole
  parent: string | null
  task: string
  status: AgentStatus
  /** In a turn right now. */
  inTurn: boolean
  activity: string
  /** 'you' for the human, otherwise the sending session's name ('coordinator' in old saved state). */
  lastInstructionBy: string | null
  lastInstructionAt: number | null
  branch: string | null
  cwd: string
  sessionId: string
  terminalId: string
  question: string | null
  /** The question was asked with scope_change: true (work beyond the brief needs the human's sign-off). */
  questionScopeChange?: boolean
  /** Suggested answers the agent offered with ask_human (clickable in the UI). */
  questionOptions?: string[] | null
  doneSummary: string | null
  /** Structured report_done fields (done = what changed; the rest are optional). */
  report?: ReportView | null
  /** Fresh tokens this session has used: input + cache writes + output, summed over its
   *  transcript's assistant messages. Cache reads are left out (they would count the same
   *  context again on every turn). */
  tokens: number
  /** Size of the context on the latest turn (input + cache writes + cache reads). */
  contextTokens: number
  startedAt: number
  /** Set by the stuck detector: a worker idle without reporting, or waiting on you, for too long. */
  stuck?: { since: number; reason: string } | null
  /** Where this worker's work stands in git (null for the coordinator, or before report_done). */
  merge: 'committed' | 'merged' | 'conflict' | 'nothing' | null
  /** Conflicting files when merge is "conflict". */
  conflictFiles: string[]
  /** Shut down on its own (Stop on its card, or stop_agent), not by stopping the mission:
   *  restarting the mission leaves it down. */
  shutDown?: boolean
  /** Removed from the cards and tree with its X. Cleared if the session is brought back. */
  dismissed?: boolean
  /** How its process ended: "crashed" = exited non-zero on its own (not stopped by you or the
   *  app, not after report_done); "clean" = any other exit; null/absent while it runs. */
  exitKind?: 'clean' | 'crashed' | null
  /** Exit code of a crashed process. */
  exitCode?: number | null
}

/** One line of a mission's feed. "message" is a SendMessage as the sender saw it;
 *  "delivered" is the same message reaching the receiver's next turn. */
export interface FeedEntry {
  id: number
  at: number
  kind: 'spawn' | 'message' | 'delivered' | 'done' | 'question' | 'steer' | 'stopped' | 'split' | 'commit' | 'merge' | 'conflict' | 'gate' | 'verifier' | 'main' | 'orc'
  /** Agent names within the mission (or "you"). */
  from: string
  to: string | null
  text: string
  /** For "message": what Claude Code answered the sender. */
  status?: 'sent' | 'failed' | 'ok'
}

/** Checkpointed: the mission's diff waits for your review before integrate_mission merges it into
 *  the ORC branch (workers merge into the mission branch on their own). Plan check: the coordinator
 *  proposes its split (the workers and the files each owns) and you approve it first.
 *  No check: nothing waits. In every mode, Merge to main is your click. */
export type Gating = 'checkpointed' | 'plan' | 'none'

export interface SplitView {
  status: 'pending' | 'approved' | 'rejected'
  summary: string
  /** The coordinator's planned workers, name + task each. */
  workers: { name: string; task: string }[]
  at: number
  note: string | null
}

export interface GateView {
  command: string
  ok: boolean
  exitCode: number | null
  output: string
  at: number
  /** True only for the transient placeholder while the gate command runs. */
  running?: boolean
}

/** A human sign-off for work beyond the brief (ask_human with scope_change: true, once answered). */
export interface ScopeApproval {
  question: string
  answer: string
  at: number
  agent: string
}

/** A human override of a FAIL Verifier verdict (recorded in the mission record). */
export interface VerifierOverrideRecord {
  reason: string
  verdict: string
  problems: string[]
  at: number
  /** Where it happened. */
  via: 'integrate' | 'review' | 'merge_to_main'
}

/** A mission whose latest Verifier verdict blocks merging (FAIL), or that has CONCERNS to show. */
export interface VerifierBlockView {
  mission: string
  missionId: string
  verdict: string
  problems: string[]
  /** True for FAIL: integrate / merge to main refuse without an override (non-empty reason). */
  blocking: boolean
}

export interface VerifierView {
  status: 'running' | 'done' | 'failed'
  report: string
  /** Parsed from the report by the app (read-only missions: FAIL is forced when files outside reportPath changed). */
  verdict?: string | null
  /** Bullets of the report's PROBLEMS: block. */
  problems?: string[]
  /** sha256 of the pinned prompt template, and of the full prompt sent. */
  templateHash: string
  promptHash: string
  at: number
  /** Integration commit the report is about; stale when integration has moved since. */
  integrationCommit: string | null
}

export interface DiffView {
  base: string
  head: string
  files: { path: string; added: number; removed: number }[]
  patch: string
  commits: number
}

export interface MissionView {
  id: string
  name: string
  repoPath: string
  baseBranch: string
  permissionMode: PermissionMode
  /** Resolved model per role for this mission (defaults < space < mission). */
  models: RoleModels
  /** The owner's branch Merge to main brings the ORC branch into (baseBranch is the ORC branch,
   *  or, for missions started before it existed, main or a stacked mission's integration branch). */
  mainBranch: string
  /** Set when this mission was started by a space's backlog queue. */
  queueItemId: string | null
  state: 'running' | 'stopped'
  createdAt: number
  agents: AgentView[]
  feed: FeedEntry[]
  tokens: number
  gating: Gating
  split: SplitView | null
  /** Workers merged into the mission branch, in order. */
  merged: string[]
  /** The mission's own branch and worktree (the coordinator's cwd). Old missions: integration/<name>
   *  and its _integration worktree. */
  branch: string
  worktree: string
  /** Latest app-made commit on the mission branch (null until the first integrate_mission/Integrate). */
  integrationCommit: string | null
  /** Checkpointed: the human's review of the mission diff before it is merged into the ORC branch. */
  review: { status: 'pending' | 'approved'; commit: string | null; at: number } | null
  gate: GateView | null
  verifier: VerifierView | null
  mergedToMain: { commit: string; at: number } | null
  /** Integrated into the repo's ORC branch: at which commit there, from which integration commit
   *  (newer work merged into the mission since is not on the ORC branch yet). */
  /** Coordinator's hold on "ready to integrate" (more requests are coming), or null. */
  readyHold: { reason: string | null; at: number } | null
  integrated: IntegratedView | null
  /** Every integration into the ORC branch this mission made, oldest first (the latest is `integrated`). */
  integrations: IntegrationEntry[]
  /** The last integration into the ORC branch that failed (a conflict), until one succeeds. */
  integrateError: { message: string; files: string[]; at: number } | null
  /** An integration into the ORC branch is running (a merge agent may be resolving a conflict). */
  integrating: boolean
  paused: boolean
  /** Read-only mission: every session denied code writes; only the human can lift it (setMissionReadOnly). */
  readOnly: boolean
  /** Folder (repo-relative, trailing slash) a read-only mission may write its report into. */
  reportPath: string
  /** Scope sign-offs the human gave (answers to ask_human scope_change questions). */
  approvals: ScopeApproval[]
  /** FAIL verdicts the human overrode. */
  verifierOverrides: VerifierOverrideRecord[]
  /** Latest verdict is FAIL and the mission is not in main: integrate / merge to main need an override reason. */
  verifierBlock: VerifierBlockView | null
  /** QA runs, oldest first (the latest is last). */
  qaRuns: QaRunView[]
}

export interface QaFinding {
  severity: 'high' | 'medium' | 'low'
  title: string
  detail: string
}

/** One QA session run on a mission (MissionView.qaRuns). */
export interface QaRunView {
  id: string
  startedAt: number
  endedAt: number | null
  /** running until report_qa (passed/failed); error: ended without a verdict (exited, stopped, restart). */
  state: 'running' | 'passed' | 'failed' | 'error'
  trigger: 'button' | 'coordinator'
  /** Mission branch HEAD when the run started (what it tested, plus any uncommitted work). */
  commit: string
  focus: string | null
  /** "<mission>/qa-N". */
  sessionName: string
  findings: QaFinding[]
  /** report_qa's summary, or why the run ended in error. */
  summary: string | null
}

/** A mission awaiting Merge to main whose latest QA run is missing or did not pass (`qaSkips`). */
export interface QaSkip {
  missionId: string
  name: string
  state: 'none' | 'running' | 'failed' | 'error'
}

export interface IntegratedView {
  commit: string
  at: number
  integrationCommit: string | null
}

/** One integration of a mission into the ORC branch. */
export interface IntegrationEntry {
  /** 1-based, in order. */
  n: number
  commit: string
  at: number
  /** The mission branch's commit that went in. */
  integrationCommit: string | null
  /** Workers merged into the mission at that moment, and their branches. */
  leads: string[]
  branches: string[]
  gate: { ok: boolean; command: string } | null
  verifier: { status: string; verdict: string | null } | null
  /** Short text: what changed since the previous integration. */
  summary: string
  /** Changed files/lines since the previous integration (null until counted, or for migrated entries). */
  stats: { files: number; added: number; removed: number; commits: number } | null
  /** On main already (its sha is an ancestor of main; checked with git after Merge to main). */
  inMain: boolean
  /** Set when the file counts / diff could not be read (git error text). */
  diffError: string | null
}

/** A repository the user has opened. Missions belong to the space of their repo. */
export interface SpaceView {
  root: string
  name: string
  /** Shell command run on the merged result (e.g. "pnpm test"). Null: no gate. */
  gateCommand: string | null
  /** Most live agents across this space's missions. */
  maxLive: number
  /** A folder for mission records chosen in the space settings. Null: the default folder. */
  recordsDir: string | null
  /** Where this space's mission records actually go (recordsDir, or the default under the
   *  app's data folder). */
  recordsPath: string
  /** Shell command that runs the app being built (e.g. "pnpm dev"), from a mission's
   *  integration worktree. Null: no Run app. */
  runCommand: string | null
  /** Per-role model overrides for this space (missing role: DefaultRoleModels). */
  models: Partial<RoleModels>
  /** Plan usage % (5-hour or weekly) at which this space's queue pauses. Default 80. */
  usageThreshold: number
  /** Minutes a finished, merged worker may sit idle before The ORC stops it. 0 = off. Default 15. */
  idleStopMinutes: number
  /** Most backlog-queue items running at once (1-10). 1 = one at a time, stacked. Default 2. */
  maxParallel: number
  /** Desktop notifications and the needs-you badge for this space's missions. Default on. */
  notifications: boolean
  /** Verified queue missions are integrated into the ORC branch automatically. Default on. */
  autoIntegrate: boolean
  /** Free text prepended to the coordinator's prompt and every worker brief in this space. */
  briefPreamble: string
  /** Repo color id the user chose (see shared/repo-identity.ts). Null: derived automatically. */
  colorOverride: string | null
  /** Repo monogram the user chose (1-2 chars). Null: derived from the repo name. */
  initialsOverride: string | null
  /** A gate command guessed from the repo (e.g. "pnpm typecheck"), shown when gateCommand is null. */
  suggestedGate: string | null
  /** Onboarding finished for this repo (epoch ms), or null: The ORC has not enrolled it yet.
   *  Spaces saved before onboarding existed count as enrolled. */
  enrolledAt: number | null
  /** Ctrl+Shift+Up/Down visits this space; inactive ones are dimmed in the sidebar and skipped. Default on. */
  active: boolean
}

/** What onboarding found in a repo (read-only scan, `onboarding:scan`). */
export interface EnrollmentScan {
  root: string
  name: string
  isGitRepo: boolean
  /** Checked-out branch, null when detached or not a repo. */
  branch: string | null
  /** origin's default branch, else main/master if present, else null. */
  defaultBranch: string | null
  /** Changed files from `git status --porcelain` (staged, unstaged and untracked). */
  dirtyFiles: string[]
  hasCommits: boolean
  /** 'pnpm' | 'npm' | 'yarn' | 'bun' | 'cargo' | 'go' | 'pip' | 'uv' ... or null if unknown. */
  packageManager: string | null
  hasClaudeMd: boolean
  hasClaudeDir: boolean
  /** Which of .claude/settings.json and .claude/settings.local.json exist. */
  claudeSettings: string[]
  /** Suggested gate command, if any. */
  suggestedGate: string | null
  /** Git-write rules The ORC puts in permissions.deny of every session (DeniedGitWrites). */
  denyRules: string[]
  /** Permission mode the main session always uses. */
  mainPermissionMode: PermissionMode
  /** Default mode the new-mission form starts with. */
  missionPermissionMode: PermissionMode
}

/** Who a model setting applies to. worker = the worker sessions; subagent = any Agent-tool
 *  subagents (CLAUDE_CODE_SUBAGENT_MODEL); advisor = Claude Code's server-side advisor
 *  (`advisorModel` setting) for every session; verifier = the Verifier's claude -p; qa = QA sessions. */
export type ModelRole = 'coordinator' | 'worker' | 'subagent' | 'advisor' | 'verifier' | 'qa'
/** null: Claude Code's own default (for advisor: no advisor). */
export type RoleModels = Record<ModelRole, string | null>
export const ModelRoles: ModelRole[] = ['coordinator', 'worker', 'subagent', 'advisor', 'verifier', 'qa']
/** Owner's defaults (2026-11-22), chosen to save subscription usage. */
export const DefaultRoleModels: RoleModels = { coordinator: 'sonnet', worker: 'sonnet', subagent: 'haiku', advisor: 'fable', verifier: 'sonnet', qa: 'sonnet' }

/** One backlog task. Each becomes its own mission (stacked on the previous one only when maxParallel is 1). */
export interface QueueItem {
  id: string
  title: string
  details: string
  /** queued: waiting · running: its mission is underway · done: verified, queue moved on ·
   *  paused: a red flag stopped the queue on this item (see reason). */
  status: 'queued' | 'running' | 'done' | 'paused'
  missionId: string | null
  missionName: string | null
  reason: string | null
  createdAt: number
}

/** A space's backlog queue. `running` = the owner started it and it isn't paused. */
export interface QueueView {
  root: string
  running: boolean
  /** Why the queue is paused (null when running, or never started). */
  pausedReason: string | null
  /** Paused by the plan-usage budget: resumes on its own when the 5-hour window resets. */
  pausedByUsage: boolean
  permissionMode: PermissionMode
  items: QueueItem[]
}

/** The owner's plan usage, from Claude Code's status-line input (`rate_limits`). */
export interface PlanUsageWindow {
  usedPercentage: number
  /** Epoch ms. */
  resetsAt: number | null
}
export interface PlanUsageView {
  fiveHour: PlanUsageWindow | null
  sevenDay: PlanUsageWindow | null
  at: number
}

/** The app being built, running from one mission's integration worktree. One at a time. */
export interface AppRunView {
  missionId: string
  missionName: string
  terminalId: string
  command: string
  cwd: string
  status: 'running' | 'exited'
  exitCode: number | null
  startedAt: number
}

export type PermissionMode = 'acceptEdits' | 'auto' | 'bypassPermissions' | 'manual' | 'dontAsk'

export interface StartMissionRequest {
  repoPath: string
  name: string
  permissionMode: PermissionMode
  /** Legacy/tests: this model for every role, and no advisor. Wins over `models`. */
  model?: string
  /** Per-role overrides for this mission, over the space's and the defaults. */
  models?: Partial<RoleModels>
  /** Default: no check. */
  gating?: Gating
  /** Branch to base the mission on. Default: the repo's ORC branch (created from the checkout's branch). */
  baseBranch?: string
  /** Branch Merge to main targets. Default: the checkout's branch. */
  mainBranch?: string
  /** Typed into the coordinator as its first prompt, and kept as the mission's brief. */
  brief?: string
  queueItemId?: string
  /** Read-only mission (analysis/audit): no code writes except under reportPath. Default false. */
  readOnly?: boolean
  /** Where a read-only mission writes its report (repo-relative). Default 'docs/audit/'. */
  reportPath?: string
}

/** The failure to put in the banner under the header, most severe first: a crashed agent, a
 *  merge conflict, then a failed gate. Null when nothing failed. */
export type Failure =
  | { kind: 'crash'; agent: AgentView; text: string }
  | { kind: 'conflict'; agent: AgentView; text: string }
  | { kind: 'gate'; text: string }

export function missionFailure(m: MissionView): Failure | null {
  // A crashed QA session only ends its run (error); it is not a mission failure.
  const crashed = m.agents.filter((a) => a.exitKind === 'crashed' && !a.dismissed && a.role !== 'qa').at(-1)
  if (crashed) return { kind: 'crash', agent: crashed, text: `${crashed.name} crashed${crashed.exitCode != null ? ` (exit ${crashed.exitCode})` : ''}: its session ended unexpectedly` }
  const conflict = m.agents.find((a) => a.merge === 'conflict' && a.status !== 'exited') ?? m.agents.find((a) => a.merge === 'conflict')
  if (conflict) return { kind: 'conflict', agent: conflict, text: `${conflict.name} conflicts with merged work${conflict.conflictFiles.length ? ` in ${conflict.conflictFiles.length} file${conflict.conflictFiles.length === 1 ? '' : 's'}` : ''}` }
  if (m.gate && !m.gate.ok && !m.gate.running && !m.mergedToMain) return { kind: 'gate', text: `The gate failed (exit ${m.gate.exitCode}): ${m.gate.command}` }
  return null
}

/** Sessions shown on the cards and the tree. An exited worker is removed: always once you dismissed
 *  it or it was shut down on its own, and while the mission runs whenever it exited. A stopped
 *  mission keeps the workers Stop ended (Restart brings them back); one left in a conflict stays
 *  until you dismiss it. The coordinator always stays; a merge agent only while it runs (or crashed
 *  and is not dismissed). */
export function shownAgents(m: MissionView): AgentView[] {
  return m.agents.filter((a) => {
    if (a.role === 'coordinator' || a.status !== 'exited') return true
    if (a.role === 'merger') return a.exitKind === 'crashed' && !a.dismissed
    if (a.dismissed) return false
    if (a.exitKind === 'crashed') return true
    if (a.merge === 'conflict') return true
    return !(a.shutDown || m.state === 'running')
  })
}

/** Autopilot for one space: when the queue runs empty, a read-only discovery session adds new tasks. */
export interface AutopilotView {
  root: string
  /** Per-space switch. Default off. */
  enabled: boolean
  /** Most tasks one discovery round may add (1-10). Default 5. */
  maxTasks: number
  /** Stop after this many rounds in a row that found nothing (1-10). Default 2. */
  maxEmptyRounds: number
  /** off · idle (waiting for the queue to run empty) · discovering · waiting (queue busy or paused) ·
   *  usage (paused by the plan-usage budget) · stopped (too many empty rounds, or a failure). */
  state: 'off' | 'idle' | 'discovering' | 'waiting' | 'usage' | 'stopped'
  /** One line for the UI, e.g. "Discovering: round 3" or "Stopped: 2 rounds found nothing". */
  status: string
  round: number
  emptyRounds: number
}
export type AutopilotPatch = { enabled?: boolean; maxTasks?: number; maxEmptyRounds?: number }

/** The connected GitHub account (via the `gh` CLI; no token ever reaches the app). */
export type GithubAccountView = {
  state: 'missing' | 'disconnected' | 'connecting' | 'connected'
  user: string | null
  /** While connecting: the one-time code gh printed (null until it appears) and where to enter it. */
  connecting: { code: string | null; url: string } | null
  error: string | null
}

/** A space's "main session": a Claude Code session above that repo's missions (not a mission itself).
 *  There is one per space. `off` = not started (or stopped by the owner); the others mirror an agent's status. */
export const MainSessionTerminalPrefix = 'orc-main:'
/** Stable short id of a repo, used in the main session's terminal id, session name and state file. */
export function mainSessionKey(repoPath: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < repoPath.length; i++) {
    const c = repoPath.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}
export const mainSessionTerminalId = (repoPath: string): string => MainSessionTerminalPrefix + mainSessionKey(repoPath)
export const isMainSessionTerminal = (id: string): boolean => id.startsWith(MainSessionTerminalPrefix)
export interface MainSessionView {
  /** The space (repo root) this main session oversees. */
  repoPath: string
  /** The space's name. */
  repoName: string
  terminalId: string
  sessionName: string
  status: 'off' | 'starting' | 'idle' | 'working' | 'needs-you' | 'exited'
  /** One line, e.g. "thinking" or "needs your permission". */
  activity: string
}

/** A main-session tool (merge_to_main / push) waiting for the human's one in-app confirmation. */
export interface MainConfirmRequest {
  id: string
  tool: 'merge_to_main' | 'push' | 'stop_mission'
  title: string
  /** What will be merged/pushed, one line each. */
  detail: string[]
  /** merge_to_main: per-mission Verifier verdict + PROBLEMS (FAIL and CONCERNS). When any is `blocking`,
   *  confirming needs a non-empty reason: answerMainConfirm(id, true, { override: true, reason }). */
  verifierBlocks?: VerifierBlockView[]
}

/** Per-tool opt-outs of the confirmation (default off: always confirm). */
export interface MainToolSettings {
  skipMergeConfirm: boolean
  skipPushConfirm: boolean
}

/** Global rules (src/main/rules.ts): one suggestion waiting for the human's decision. */
export type RuleSuggestionView = { id: string; op: 'add' | 'replace' | 'drop'; line?: number; currentText?: string; text?: string; why?: string; mission?: string; createdAt: number }
/** The global rules file as the renderer sees it. */
export type RulesView = { path: string; max: 10; rules: string[]; pending: RuleSuggestionView[]; configLinks: { label: string; configDir: string; importLine: string }[] }
