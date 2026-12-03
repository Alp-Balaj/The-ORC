import { withGlobalRules } from './global-rules.ts'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DefaultRoleModels, ModelRoles, settledStatus, type AgentRole, type AgentView, type DiffView, type FeedEntry, type GateView, type Gating, type IntegratedView, type IntegrationEntry, type MissionView, type QaFinding, type QaRunView, type QaSkip, type RoleModels, type ScopeApproval, type SplitView, type StartMissionRequest, type VerifierBlockView, type VerifierOverrideRecord, type VerifierView } from '../shared/types.ts'
import { claudeAccounts } from './claude-accounts.ts'
import { claudeArgs, coordinatorPrompt, ownerStatusLine, mergerPrompt, orcMergerPrompt, qaPrompt, sessionEnv, workerPrompt } from './claude-launch.ts'
import type { ControlHandlers, HookEvent } from './control-server.ts'
import * as gitOps from './git-worktrees.ts'
import type { TerminalHost } from './terminals.ts'
import { TranscriptTally } from './tokens.ts'
import * as missionGit from './mission-git.ts'
import { runVerifier, templateHash } from './verifier.ts'
import { DefaultReportPath, normalizeReportPath, parseProblems, taskImpliesWriting, validOverride, verdictOf, type VerifierOverride } from '../shared/read-only.ts'
import { ReadOnlyDenyRules, checkReadOnlyTool, denyReply } from './read-only.ts'
import { copyMissionImages, imagesNote, listMissionImages, missionImagesDir } from './mission-images.ts'
import { appendRecord, correctionsBody, pastRecords, recordOutcome, recordPath, usageBody } from './records.ts'

/** Silence (no hook at all) after which a background-subagent counter is considered stale and reset. */
const WAITING_STALE_MS = 15 * 60_000

/** Minutes before the stuck detector flags a worker idle without a report / waiting on the human. */
const StuckIdleMin = 10
const StuckWaitingMin = 20

interface Agent extends AgentView {
  token: string
  missionId: string
  /** Why the agent is needs-you: a permission prompt clears when the tool runs or the
   *  session goes idle; a question (ask_human) clears only when a new turn starts. */
  waitingOn: 'permission' | 'question' | null
  /** Consecutive `claude agents` polls that saw this session idle while we thought it busy. */
  idlePolls: number
  tally: TranscriptTally | null
  /** Notes for this agent, delivered as hook additionalContext on its next turn or tool call. */
  notes: string[]
  /** Between UserPromptSubmit and Stop. Status can say "done" while the turn is still running
   *  (report_done is called mid-turn), so delivery checks this, not the status. */
  inTurn: boolean
  /** Background subagents running (SubagentStart minus SubagentStop): the coordinator's own turn can end while they work. */
  subagents: number
  /** The claude process, for orphan checks after a crash. */
  pid: number | null
  turnIdlePolls?: number
  /** Last hook event, prompt, delivered message or human input: for the idle auto-stop. */
  lastActivityAt: number
  /** Last time the human typed to it. */
  lastHumanAt: number | null
  /** An ask_human question waiting for the human's answer (their next prompt to it). */
  pendingQuestion: string | null
  /** Set on a merge agent: the worker whose conflicted merge it resolves, or OrcMergeKey. */
  mergerFor?: string
  /** The pending ask_human question was a scope_change one. */
  pendingScope?: boolean
}

export interface SavedState {
  version: 1
  savedAt: number
  /** Fields missing from older saves: models/mainBranch/queueItemId (before 2026-11-22 `model` held
   *  the one model), branch/worktree (before the mission worktree: integration/<name> and its
   *  _integration worktree), review (before checkpoints), held (before the mission worktree). */
  missions: (Omit<Mission, 'agents' | 'models' | 'mainBranch' | 'queueItemId' | 'integrated' | 'integrations' | 'integrateError' | 'readyHold' | 'branch' | 'worktree' | 'review' | 'held' | 'readOnly' | 'reportPath' | 'approvals' | 'verifierOverrides' | 'qaRuns'> & {
    /** Missing in saves from before QA sessions. */
    qaRuns?: QaRunView[]
    readOnly?: boolean
    reportPath?: string
    approvals?: ScopeApproval[]
    verifierOverrides?: VerifierOverrideRecord[]
    readyHold?: Mission['readyHold']
    integrated?: Mission['integrated']
    integrations?: Mission['integrations']
    integrateError?: Mission['integrateError']
    models?: RoleModels
    mainBranch?: string
    queueItemId?: string | null
    model?: string | null
    branch?: string
    worktree?: string
    review?: Mission['review']
    held?: string[]
    agents: (AgentView & { transcriptPath: string | null; pid: number | null; notes: string[]; pendingQuestion?: string | null; pendingScope?: boolean })[] })[]
}

/** The ORC-branch merge agent in flight for one mission. */
interface MergerState {
  /** The worker whose merge it is (OrcMergeKey for the ORC-branch merge). */
  worker: string
  agent: string
  files: string[]
  attempts: number
  /** Workers whose conflict overlaps `files`: retried once this merge lands or fails. */
  queue: string[]
  /** How many times this merge raced another landing and restarted. */
  tries: number
  /** ORC-branch merges only: resolves the pending integrate() result. */
  onDone?: (r: IntegrateOutcome) => void
  integrationCommit?: string | null
}

export interface IntegrateOutcome { ok: boolean; message: string; files?: string[]; pending?: boolean; /** Refused because the latest Verifier verdict is FAIL: resend with an override reason. */ verifierBlock?: VerifierBlockView }

interface Mission {
  id: string
  name: string
  repoPath: string
  baseBranch: string
  permissionMode: StartMissionRequest['permissionMode']
  models: RoleModels
  /** The owner's branch Merge to main brings the ORC branch into. */
  mainBranch: string
  queueItemId: string | null
  state: 'running' | 'stopped'
  createdAt: number
  agents: Map<string, Agent>
  feed: FeedEntry[]
  gating: Gating
  split: SplitView | null
  /** Workers merged into the mission branch, in order. */
  merged: string[]
  /** The mission's own branch and worktree. Workers merge into it; the coordinator's cwd. */
  branch: string
  worktree: string
  /** Latest app-made commit on the mission branch. */
  integrationCommit: string | null
  /** Checkpointed: the human's review of the mission diff, keyed to the commit it is about. */
  review: MissionView['review']
  gate: GateView | null
  verifier: VerifierView | null
  mergedToMain: { commit: string; at: number } | null
  /** Coordinator's hold on "ready to integrate" (more requests are coming). */
  readyHold: { reason: string | null; at: number } | null
  /** Runtime only: the coordinator was already shown the raw send-backs once (curated Corrections). */
  correctionsAsked?: boolean
  /** Runtime only: the curated Corrections were written to the record. */
  correctionsSaved?: boolean
  integrated: IntegratedView | null
  integrations: IntegrationEntry[]
  integrateError: { message: string; files: string[]; at: number } | null
  /** The human's first prompt to the coordinator: what the Verifier checks against. */
  brief: string | null
  /** Pause mission: no spawns, merges or deliveries; mid-turn agents were sent Esc. */
  paused: boolean
  /** Merges held while paused (agent names). */
  held: string[]
  /** Its record note has been started (brief written). */
  recorded?: boolean
  /** Read-only mission: only the human can lift it. */
  readOnly: boolean
  reportPath: string
  /** Human sign-offs for work beyond the brief. */
  approvals: ScopeApproval[]
  verifierOverrides: VerifierOverrideRecord[]
  /** QA session runs, oldest first. */
  qaRuns: QaRunView[]
}

/** A mission saved before the history existed: its one integration is the only entry. */
function migratedEntry(i: IntegratedView, merged: string[], gate: Mission['gate'], verifier: Mission['verifier'], inMain: boolean): IntegrationEntry {
  const verdict = verifier?.status === 'done' ? /VERDICT:\s*(\w+)/.exec(verifier.report)?.[1]?.toUpperCase() ?? null : null
  return {
    n: 1, commit: i.commit, at: i.at, integrationCommit: i.integrationCommit, leads: [...merged], branches: [],
    gate: gate && !gate.running ? { ok: gate.ok, command: gate.command } : null,
    verifier: verifier && verifier.status !== 'running' ? { status: verifier.status, verdict } : null,
    summary: 'Integration recorded before the history existed.', stats: null, inMain, diffError: null
  }
}

/** Feed entries kept per mission (every change resends the views). */
const MaxFeed = 200

const ReadOnlyMark = "[The ORC read-only check] The Verifier's own report follows.\n---"
const ReadOnlyForced = /\n\[The ORC read-only check\] The Verifier's own report follows\.\n---\n?/

const slug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mission'

const oneLine = (s: string, max = 160): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function describeTool(name: string | undefined, input: Record<string, unknown> | undefined): string {
  if (!name) return ''
  const pick = (k: string): string | undefined =>
    typeof input?.[k] === 'string' ? (input[k] as string) : undefined
  const file = pick('file_path') ?? pick('path') ?? pick('notebook_path')
  if (file) return `${name} ${file.split(/[\\/]/).slice(-2).join('/')}`
  const cmd = pick('command')
  if (cmd) return `${name}: ${cmd.slice(0, 60)}`
  const to = pick('to')
  if (name === 'SendMessage' && to) return `message → ${to.split('/').pop()}`
  if (name.startsWith('mcp__orc__')) return name.replace('mcp__orc__', 'orc: ')
  return name
}

/** `<cross-session-message from="…" from-name="mission/agent" …>body</cross-session-message>` */
function parseCrossSession(prompt: string | undefined): { from: string; body: string } | null {
  const m = /<cross-session-message[^>]*from-name="([^"]+)"[^>]*>([\s\S]*?)(<\/cross-session-message>|$)/.exec(prompt ?? '')
  return m ? { from: m[1], body: m[2] } : null
}

/** Tags Claude Code wraps around prompts it submits itself (not typed by the human). */
const SystemTags = ['task-notification', 'system-reminder', 'cross-session-message', 'local-command-stdout', 'command-message', 'command-name', 'command-args']

/** A prompt Claude Code generated (a subagent's task notification, system reminders, a
 *  cross-session message, slash-command echoes): nothing human-typed is left once those
 *  tag blocks are stripped. */
export function isSystemPrompt(prompt: string | undefined): boolean {
  const p = (prompt ?? '').trim()
  if (!p) return false
  if (p.startsWith('<task-notification')) return true
  let rest = p
  for (const t of SystemTags) rest = rest.replace(new RegExp(`<${t}(\\s[^>]*)?>[\\s\\S]*?(</${t}>|$)`, 'g'), '')
  return rest.trim() === ''
}

export type Launcher = (args: string[]) => { command: string; args: string[] }

/** Owns missions and their sessions: launches them, maps tokens to agents, turns hook events
 *  into status and a feed, and counts tokens. Each mission has one coordinator, which spawns
 *  worker sessions (each in its own worktree and branch, merged into the mission branch); the
 *  short-lived merge agents resolve conflicts. */
export class Missions implements ControlHandlers {
  private readonly missions = new Map<string, Mission>()
  private readonly byToken = new Map<string, Agent>()
  private readonly byTerminal = new Map<string, Agent>()
  private controlPort = 0
  private feedSeq = 0
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  /** The last views sent to the renderer, serialized: an identical update is not sent again. */
  private lastViews = ''
  /** Most agents one mission may have, coordinator included (M4 makes this per space). */
  maxAgentsPerMission = 8
  /** How a session is started. Tests swap in a fake command. */
  launcher: Launcher = (args) => ({ command: 'claude', args })
  /** Git operations. Tests swap in fakes. */
  git: Pick<typeof gitOps, 'addWorktree' | 'branchesUnder' | 'currentBranch' | 'repoRoot'> &
    Pick<typeof missionGit, 'commitAll' | 'ensureMissionWorktree' | 'mergeIntoMission' | 'branchDiff' | 'prepareConflict' | 'startConflictMerge' | 'landMerge' | 'concludeMerge' | 'branchExists' | 'runGate' | 'combinedDiff' | 'ensureOrcBranch' | 'integrateIntoOrc' | 'mergeOrcToMain' | 'orcDiff' | 'diffIntegration' | 'isOnBranch' | 'cleanupMission' | 'startOrcConflictMerge' | 'commitOrcMerge' | 'landOrcMerge' | 'discardMerge'> = { ...gitOps, ...missionGit }

  private readonly terminals: TerminalHost
  private readonly changed: (missions: MissionView[]) => void

  constructor(terminals: TerminalHost, changed: (missions: MissionView[]) => void) {
    this.terminals = terminals
    this.changed = changed
    setInterval(() => { this.checkIdleStops(); this.checkStuck() }, 60_000).unref?.()
  }

  /** Minutes a finished, merged worker may sit idle before The ORC stops it (0 = never).
   *  index.ts wires this to Spaces. */
  idleStopMinutesFor: (repo: string) => number = () => 0

  /** Stops workers whose work is reported and merged and that have sat idle for the space's
   *  idle-stop minutes, the way stop_agent does. Never the coordinator. */
  checkIdleStops(now = Date.now()): void {
    for (const m of this.missions.values()) {
      if (m.state !== 'running' || m.paused) continue
      const minutes = this.idleStopMinutesFor(m.repoPath)
      if (!(minutes > 0)) continue
      const window = minutes * 60_000
      for (const a of m.agents.values()) {
        if (a.role !== 'worker' || a.shutDown || a.status !== 'done' || a.inTurn) continue
        if (a.merge !== 'merged' && a.merge !== 'nothing') continue
        if (now - a.lastActivityAt < window) continue
        if (a.lastHumanAt !== null && now - a.lastHumanAt < window) continue
        this.endAgent(m, a, 'orc', `stopped: idle ${minutes} min after its work was merged`)
      }
    }
  }

  /** Flags workers that sit idle without reporting, or wait on the human, for too long. Clears the
   *  flag as soon as the worker moves. The notifier turns a new flag into a desktop notice. */
  checkStuck(now = Date.now()): void {
    let changed = false
    for (const m of this.missions.values()) {
      for (const a of m.agents.values()) {
        let reason: string | null = null
        const since = a.lastActivityAt
        if (m.state === 'running' && !m.paused && a.role === 'worker' && !a.shutDown && !a.inTurn) {
          const mins = Math.floor((now - a.lastActivityAt) / 60_000)
          if (a.status === 'needs-you' && mins >= StuckWaitingMin) reason = a.question ? `waiting ${mins} min for your answer` : `waiting ${mins} min for your approval`
          else if (a.status === 'idle' && !a.doneSummary && mins >= StuckIdleMin) reason = `idle ${mins} min without reporting`
        }
        if (!reason) {
          if (a.stuck) { a.stuck = null; changed = true }
        } else if (a.stuck?.reason.replace(/\d+ min/, '') !== reason.replace(/\d+ min/, '')) {
          a.stuck = { since, reason }
          changed = true
        }
      }
    }
    if (changed) this.emit()
  }

  /** Who is calling an MCP tool: its role, space and mission. */
  callerInfo(terminalId: string): { role: AgentRole; repoPath: string; missionName: string; missionId: string } | null {
    const a = this.byTerminal.get(terminalId)
    const m = a ? this.missions.get(a.missionId) : undefined
    if (!a || !m) return null
    return { role: a.role, repoPath: m.repoPath, missionName: m.name, missionId: m.id }
  }

  setControlPort(port: number): void {
    this.controlPort = port
  }

  views(): MissionView[] {
    return [...this.missions.values()].map((m) => {
      const agents = [...m.agents.values()].map(agentView)
      return {
        id: m.id,
        name: m.name,
        repoPath: m.repoPath,
        baseBranch: m.baseBranch,
        permissionMode: m.permissionMode,
        models: m.models,
        mainBranch: m.mainBranch,
        queueItemId: m.queueItemId,
        state: m.state,
        createdAt: m.createdAt,
        agents,
        feed: m.feed,
        tokens: agents.reduce((n, a) => n + a.tokens, 0),
        gating: m.gating,
        split: m.split,
        merged: m.merged,
        branch: m.branch,
        worktree: m.worktree,
        integrationCommit: m.integrationCommit,
        review: m.review,
        gate: m.gate,
        verifier: m.verifier ? { ...m.verifier, verdict: verdictOf(m.verifier.report), problems: parseProblems(m.verifier.report) } : null,
        mergedToMain: m.mergedToMain,
        integrated: m.integrated,
        integrations: m.integrations,
        readyHold: m.readyHold,
        integrateError: m.integrateError,
        integrating: this.integrating.has(m.id),
        paused: m.paused,
        readOnly: m.readOnly,
        reportPath: m.reportPath,
        approvals: m.approvals,
        verifierOverrides: m.verifierOverrides,
        verifierBlock: this.verifierBlockOf(m, false),
        qaRuns: m.qaRuns
      }
    })
  }

  async startMission(req: StartMissionRequest): Promise<string> {
    const repo = await this.git.repoRoot(req.repoPath)
    const name = slug(req.name)
    // Session names are "<mission>/<agent>" and SendMessage addresses by name, machine-wide:
    // a mission name must be unique across every space, not just this repo.
    if ([...this.missions.values()].some((m) => m.name === name)) {
      throw new Error(`a mission named "${name}" already exists. Pick another name.`)
    }
    if (this.liveIn(repo) >= this.liveLimitFor(repo)) {
      throw new Error(`this space already has ${this.liveIn(repo)} live agents, the most allowed (${this.liveLimitFor(repo)}). Stop or finish a mission first.`)
    }
    if ((await this.git.branchesUnder(repo, `orc/${name}/`)).length > 0) {
      throw new Error(`a mission named "${name}" ran in this repository before (its orc/${name}/… branches still exist). Pick another name.`)
    }
    if (await this.git.branchExists(repo, missionGit.missionBranch(name))) {
      throw new Error(`a mission named "${name}" ran in this repository before (its ${missionGit.missionBranch(name)} branch still exists). Pick another name.`)
    }
    // Every mission starts from the repo's ORC branch, so it builds on the work integrated so far.
    const mainBranch = req.mainBranch ?? (await this.git.currentBranch(repo))
    const baseBranch = req.baseBranch ?? (await this.git.ensureOrcBranch(repo, mainBranch), missionGit.OrcBranch)
    const ref = missionGit.missionRef(repo, name)
    // The coordinator's cwd: its own worktree on the mission branch, created before it launches.
    await this.git.ensureMissionWorktree(repo, ref, baseBranch)
    // A new mission may reuse an old one's name: its screenshots must not reach this one's workers or Verifier.
    rmSync(missionImagesDir(repo, name), { recursive: true, force: true })
    const mission: Mission = {
      id: randomUUID(),
      name,
      repoPath: repo,
      baseBranch,
      permissionMode: req.permissionMode,
      models: resolveModels(this.spaceModelsFor(repo), req),
      mainBranch,
      queueItemId: req.queueItemId ?? null,
      state: 'running',
      createdAt: Date.now(),
      agents: new Map(),
      feed: [],
      gating: req.gating ?? 'none',
      split: null,
      merged: [],
      branch: ref.branch,
      worktree: ref.path,
      integrationCommit: null,
      review: null,
      gate: null,
      verifier: null,
      mergedToMain: null,
      integrated: null,
      integrations: [],
      readyHold: null,
      integrateError: null,
      brief: req.brief?.trim() || null,
      paused: false,
      held: [],
      readOnly: req.readOnly === true,
      reportPath: normalizeReportPath(req.reportPath ?? DefaultReportPath),
      approvals: [],
      verifierOverrides: [],
      qaRuns: []
    }
    if (mission.readOnly) mission.brief = `${mission.brief ?? ''}${mission.brief ? '\n\n' : ''}[The ORC] READ-ONLY MISSION: no code changes; write only under ${mission.reportPath}.`
    this.missions.set(mission.id, mission)
    const sessionName = `${name}/coordinator`
    try {
      this.launch(mission, {
        name: 'coordinator',
        sessionName,
        role: 'coordinator',
        parent: null,
        task: '',
        cwd: ref.path,
        branch: ref.branch,
        systemPrompt: this.withPreamble(repo, coordinatorPrompt(name, sessionName, repo, mission.gating, this.pastRecordsFor(mission), this.roOf(mission))),
        // Already the brief, so its UserPromptSubmit (counted as the human's) doesn't replace it.
        firstPrompt: mission.brief ?? undefined
      })
    } catch (err) {
      // The coordinator never started: forget the mission and its worktree so the name can be used again.
      for (const a of mission.agents.values()) {
        this.byTerminal.delete(a.terminalId)
        if (a.token) this.byToken.delete(a.token)
      }
      this.missions.delete(mission.id)
      await this.git.cleanupMission(repo, ref).catch(() => {})
      this.emit()
      throw err
    }
    return mission.id
  }

  /** Forgets a stopped mission (its git branch and worktree are left alone). */
  removeMission(id: string): boolean {
    const m = this.missions.get(id)
    if (!m || m.state !== 'stopped') return false
    for (const a of m.agents.values()) {
      this.byTerminal.delete(a.terminalId)
      if (a.token) this.byToken.delete(a.token)
    }
    this.missions.delete(id)
    this.emit()
    return true
  }

  /** Kills every session of the mission. Worktrees and branches stay. */
  stopMission(id: string): void {
    const m = this.missions.get(id)
    if (!m || m.state === 'stopped') return
    m.state = 'stopped'
    for (const a of m.agents.values()) {
      if (a.role === 'qa' && !a.shutDown) this.qaAbort(m, a, 'the mission was stopped')
      this.terminals.kill(a.terminalId)
      if (a.status !== 'done') {
        a.status = 'exited'
        a.activity = 'stopped'
      }
    }
    this.feed(m, { kind: 'stopped', from: 'you', to: null, text: 'Mission stopped. Every session was ended; worktrees are kept.' })
    // A merge agent for the ORC branch died with it: refuse the pending integration.
    const orc = this.mergers.get(id)?.get(missionGit.OrcMergeKey)
    if (orc) {
      const agent = m.agents.get(orc.agent)
      if (agent) this.gitWork = this.gitWork.then(() => this.orcMergerFailed(m, agent, orc, 'was stopped with the mission')).catch(() => {})
    }
  }

  /** Stops a mission for good (sessions ended, state saved as stopped so it is not resumed at launch)
   *  and writes its record with outcome "stopped". A mission already merged keeps its "merged" record.
   *  Returns what happened, or null when the mission is unknown. */
  stopMissionRecorded(id: string): { sessions: string[]; record: string | null; alreadyStopped: boolean } | null {
    const m = this.missions.get(id)
    if (!m) return null
    const sessions = [...m.agents.values()].filter((a) => a.status !== 'exited').map((a) => a.sessionName)
    const alreadyStopped = m.state === 'stopped'
    this.stopMission(id)
    let record: string | null = null
    const dir = this.recordsDirFor(m.repoPath)
    if (dir) record = recordPath(dir, m.name, m.createdAt)
    if (!m.mergedToMain && !(record && recordOutcome(record))) {
      this.record(m, 'Usage', usageBody([...m.agents.values()], m.createdAt))
      this.record(m, 'Outcome', `stopped\n\nStopped before merging to main${m.integrated ? ' (it had been integrated into the ORC branch)' : ''}. Sessions (reopen with \`claude --resume <id>\`):\n${[...m.agents.values()].map((x) => `- ${x.sessionName}: \`${x.sessionId}\``).join('\n')}`)
    }
    return { sessions: alreadyStopped ? [] : sessions, record, alreadyStopped }
  }

  // ControlHandlers ---------------------------------------------------------

  agentForToken(token: string): string | null {
    return this.byToken.get(token)?.terminalId ?? null
  }

  async spawnAgent(callerTerminal: string, rawName: string, task: string, images: string[] = []): Promise<string> {
    const caller = this.byTerminal.get(callerTerminal)
    if (!caller) throw new Error('unknown caller')
    if (caller.role !== 'coordinator') return 'Only the coordinator starts workers.'
    const mission = this.missions.get(caller.missionId)!
    if (mission.state === 'stopped') return 'This mission is stopped. No new workers can start.'
    if (mission.paused) return 'The human paused this mission. Do not start workers; end your turn and wait.'
    const live = this.liveIn(mission.repoPath)
    const limit = this.liveLimitFor(mission.repoPath)
    if (live >= limit) {
      return `This space already has ${live} live agents, the most allowed (${limit}). Wait for a worker to finish, or reuse one by messaging it.`
    }
    // Plan check is enforced here, not only asked for in the prompt.
    if (mission.gating === 'plan' && mission.split?.status !== 'approved') {
      return mission.split?.status === 'pending'
        ? 'Your split is waiting for the human\'s approval in The ORC. Do not spawn yet; end your turn. You will get a message when they decide.'
        : 'This mission uses plan check: call propose_split with your proposed workers first, then end your turn and wait for the human\'s approval.'
    }
    if (mission.readOnly) {
      const w = taskImpliesWriting(task)
      if (w) return `Refused: this mission is READ-ONLY (the human set it), and the task asks to "${w}". Workers may only read, analyse and write the report under ${mission.reportPath}. If implementation is really needed, call ask_human; only the human can switch the mission to implementation.`
    }
    const name = slug(rawName)
    if (mission.agents.has(name)) {
      return `A worker named "${name}" already exists in this mission. Pick another name.`
    }
    // Stopped workers don't count: shutting one down makes room for another.
    const running = [...mission.agents.values()].filter((x) => x.status !== 'exited').length
    if (running >= this.maxAgentsPerMission) {
      return `This mission already has ${running} running agents, the most allowed. Reuse an existing worker by messaging it, or stop a finished one with stop_agent.`
    }
    let wt: { path: string; branch: string }
    try {
      wt = await this.git.addWorktree(mission.repoPath, mission.name, name, mission.branch)
    } catch (err) {
      this.orcNote(mission, `could not create a worktree for ${name}: ${String((err as Error).message ?? err)}`)
      return `The ORC could not create a worktree for "${name}": ${oneLine(String((err as Error).message ?? err), 300)}. Pick another name or tell the human.`
    }
    const sessionName = `${mission.name}/${name}`
    // Screenshots the human attached: copied out of the coordinator's temp folder for the worker.
    const shots = images.length ? await copyMissionImages(missionImagesDir(mission.repoPath, mission.name), images, caller.tally?.path).catch((err) => ({ copied: [] as string[], skipped: [`all (${String((err as Error).message ?? err)})`] })) : { copied: [], skipped: [] }
    const fullTask = task + imagesNote(shots.copied)
    this.launch(mission, {
      name,
      sessionName,
      role: 'worker',
      parent: caller.name,
      task: fullTask,
      cwd: wt.path,
      branch: wt.branch,
      systemPrompt: workerPrompt(mission.name, sessionName, caller.sessionName, this.roOf(mission)),
      firstPrompt: this.withPreamble(mission.repoPath, fullTask)
    })
    this.feed(mission, { kind: 'spawn', from: caller.name, to: name, text: oneLine(task) })
    return (
      `Started worker "${sessionName}" on branch ${wt.branch}. ` +
      (shots.copied.length ? `It got ${shots.copied.length} screenshot(s). ` : '') +
      (shots.skipped.length ? `Screenshots not passed: ${shots.skipped.join('; ')}. ` : '') +
      `It will report to you with SendMessage; message it by that name.`
    )
  }

  /** report_done `screenshots`: a worker's visual check, copied into the mission's after/ folder
   *  for the Verifier. Returns a note appended to report_done's reply (empty when all went in). */
  async saveScreenshots(callerTerminal: string, paths: string[]): Promise<string> {
    const a = this.byTerminal.get(callerTerminal)
    if (!a || a.role !== 'worker') return ''
    const mission = this.missions.get(a.missionId)!
    const r = await copyMissionImages(join(missionImagesDir(mission.repoPath, mission.name), 'after'), paths, a.tally?.path).catch((err) => ({ copied: [] as string[], skipped: [`all (${String((err as Error).message ?? err)})`] }))
    return r.skipped.length ? ` Screenshots not saved: ${r.skipped.join('; ')}.` : ''
  }

  /** Workers and merge agents. The coordinator reports with SendMessage instead. */
  reportDone(callerTerminal: string, summary: string, extra?: { done?: string; left?: string; needsFromHuman?: string }): string {
    const a = this.byTerminal.get(callerTerminal)
    if (!a || a.role === 'coordinator') return 'Coordinators do not call report_done: send your report to the main session with SendMessage.'
    if (a.role === 'qa') return 'QA sessions do not call report_done: end your run with report_qa.'
    const mission = this.missions.get(a.missionId)!
    const clean = (t?: string): string | null => t?.trim() || null
    const report = { done: clean(extra?.done) ?? summary, left: clean(extra?.left), needsFromHuman: clean(extra?.needsFromHuman) }
    this.update(callerTerminal, { status: 'done', activity: 'reported done', doneSummary: summary, report, question: null, questionOptions: null, stuck: null, waitingOn: null })
    this.feed(mission, { kind: 'done', from: a.name, to: a.parent, text: oneLine(summary) })
    if (a.mergerFor) {
      this.gitWork = this.gitWork.then(() => this.finishMerger(mission, a, summary)).catch((err) => this.orcNote(mission, `merge error: ${String(err)}`))
      return 'Reported. The ORC takes it from here.'
    }
    this.record(mission, `Report from ${a.name}`, [summary, report.left ? `Left: ${report.left}` : '', report.needsFromHuman ? `Needs from human: ${report.needsFromHuman}` : ''].filter(Boolean).join('\n\n'))
    // The app commits for the agent (agents never commit). Runs after the tool replies.
    this.gitWork = this.gitWork.then(() => this.afterDone(mission, a, summary)).catch((err) => this.orcNote(mission, `git error after ${a.name}'s report: ${String(err)}`))
    return 'Recorded. The ORC commits and merges your work. Now send the same summary to your coordinator with SendMessage.'
  }

  /** Chain of git work after reports, so tests can await it. */
  gitWork: Promise<void> = Promise.resolve()

  // QA sessions -------------------------------------------------------------

  /** Missions whose QA run is being set up (between the request and the launch): one run at a time. */
  private qaStarting = new Set<string>()

  /** Starts a QA session on the mission's current work (cwd = the mission worktree). Nothing calls this
   *  on its own: the header button (IPC) or the coordinator's run_qa. A second request while one runs
   *  returns that run. */
  async runQa(missionId: string, focus: string | null = null, trigger: QaRunView['trigger'] = 'button'): Promise<{ ok: boolean; message: string; run?: QaRunView }> {
    const mission = this.missions.get(missionId)
    if (!mission) return { ok: false, message: 'no such mission' }
    const running = mission.qaRuns.find((r) => r.state === 'running')
    if (running) return { ok: false, run: running, message: `QA is already running (${running.sessionName}, on ${running.commit.slice(0, 8)}, started ${new Date(running.startedAt).toLocaleTimeString()}). Its verdict arrives as a message starting with [The ORC].` }
    if (this.qaStarting.has(mission.id)) return { ok: false, message: 'QA is already starting for this mission.' }
    if (mission.state !== 'running') return { ok: false, message: 'This mission is stopped.' }
    if (mission.paused) return { ok: false, message: 'The human paused this mission: no new sessions start until it resumes.' }
    if (mission.mergedToMain) return { ok: false, message: 'This mission is already in main.' }
    if (!existsSync(mission.worktree)) return { ok: false, message: 'The mission worktree is missing.' }
    this.qaStarting.add(mission.id)
    let name: string | null = null
    try {
      const head = await missionGit.git(mission.worktree, ['rev-parse', 'HEAD'], { allowFail: true })
      const commit = head.code === 0 ? head.stdout.trim() : ''
      if (!commit) return { ok: false, message: 'could not read the mission branch HEAD.' }
      const diff = await this.git.combinedDiff(mission.repoPath, this.refOf(mission), mission.baseBranch, mission.integrations[0]?.commit).catch(() => null)
      if (mission.state !== 'running') return { ok: false, message: 'This mission is stopped.' }
      let n = 1
      while (mission.agents.has(`qa-${n}`)) n++
      name = `qa-${n}`
      const sessionName = `${mission.name}/${name}`
      const focusText = focus?.trim() || null
      const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
      const reports = [...mission.agents.values()].filter((x) => x.role === 'worker' && x.doneSummary)
      const task = `QA test the mission's current work at ${commit.slice(0, 8)}.${focusText ? ` Focus: ${focusText}` : ''} End with report_qa.`
      this.launch(mission, {
        name,
        sessionName,
        role: 'qa',
        parent: coord?.name ?? null,
        task,
        cwd: mission.worktree,
        branch: null,
        systemPrompt: qaPrompt(mission.name, sessionName, coord?.sessionName ?? `${mission.name}/coordinator`, {
          commit,
          brief: (mission.brief ?? '').slice(0, 4000),
          summary: reports.map((x) => `- ${x.name}: ${x.doneSummary}`).join('\n').slice(0, 4000),
          diffStat: diff ? diff.files.slice(0, 200).map((f) => `${f.path} +${f.added} -${f.removed}`).join('\n') : '',
          base: mission.baseBranch,
          focus: focusText,
          gate: this.gateCommandFor(mission.repoPath)
        }),
        firstPrompt: task
      })
      const run: QaRunView = { id: randomUUID(), startedAt: Date.now(), endedAt: null, state: 'running', trigger, commit, focus: focusText, sessionName, findings: [], summary: null }
      mission.qaRuns.push(run)
      this.feed(mission, { kind: 'orc', from: trigger === 'button' ? 'you' : (coord?.name ?? 'coordinator'), to: name, text: `QA started on ${commit.slice(0, 8)}${focusText ? `: ${oneLine(focusText, 100)}` : ''}` })
      return { ok: true, run, message: `Started QA session "${sessionName}" on ${commit.slice(0, 8)}. Its verdict and findings arrive later as a message starting with [The ORC]; do not wait for it.` }
    } catch (err) {
      const a = name ? mission.agents.get(name) : undefined
      if (a) {
        this.byTerminal.delete(a.terminalId)
        if (a.token) this.byToken.delete(a.token)
        mission.agents.delete(a.name)
        this.emit()
      }
      return { ok: false, message: `could not start QA: ${oneLine(String((err as Error).message ?? err), 300)}` }
    } finally {
      this.qaStarting.delete(mission.id)
    }
  }

  /** orc MCP `run_qa` (coordinator only). */
  async runQaTool(callerTerminal: string, focus: string | null): Promise<string> {
    const a = this.byTerminal.get(callerTerminal)
    if (!a) throw new Error('unknown caller')
    if (a.role !== 'coordinator') return 'Only the coordinator starts QA runs.'
    const r = await this.runQa(a.missionId, focus, 'coordinator')
    return r.ok ? r.message : `Not started: ${r.message}`
  }

  /** orc MCP `report_qa` (QA sessions only): records the verdict, ends the session, tells the coordinator. */
  reportQa(callerTerminal: string, verdict: 'pass' | 'fail', summary: string, findings: QaFinding[]): string {
    const a = this.byTerminal.get(callerTerminal)
    if (!a || a.role !== 'qa') return 'Only a QA session calls report_qa.'
    const mission = this.missions.get(a.missionId)!
    const run = mission.qaRuns.find((r) => r.state === 'running' && r.sessionName === a.sessionName)
    if (!run) return 'This QA run has already ended. Do nothing more.'
    const clean = findings.slice(0, 30).map((f) => ({ severity: f.severity, title: f.title.trim().slice(0, 200), detail: f.detail.trim().slice(0, 2000) }))
    this.qaEnd(mission, a, run, verdict === 'pass' ? 'passed' : 'failed', summary.trim() || null, clean)
    return 'Verdict recorded. Your session ends now; do nothing more.'
  }

  /** Ends a QA session's run without a verdict (exited, stopped, mission stopped). */
  private qaAbort(mission: Mission, a: Agent, why: string): void {
    const run = mission.qaRuns.find((r) => r.state === 'running' && r.sessionName === a.sessionName)
    if (run) this.qaEnd(mission, a, run, 'error', why, [])
    else a.shutDown = true
  }

  /** Records the run's end, ends the session (after the tool reply lands) and messages the coordinator. */
  private qaEnd(mission: Mission, a: Agent, run: QaRunView, state: 'passed' | 'failed' | 'error', summary: string | null, findings: QaFinding[]): void {
    run.state = state
    run.summary = summary
    run.findings = findings
    run.endedAt = Date.now()
    // Shut down now: its exit is expected and nothing brings it back.
    a.shutDown = true
    const label = state === 'passed' ? 'PASSED' : state === 'failed' ? 'FAILED' : 'ENDED WITHOUT A VERDICT'
    this.feed(mission, { kind: 'orc', from: a.name, to: null, text: `QA ${label.toLowerCase()} on ${run.commit.slice(0, 8)}${findings.length ? ` (${findings.length} finding${findings.length === 1 ? '' : 's'})` : ''}`, status: state === 'passed' ? 'ok' : 'failed' })
    const list = findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.title}${f.detail ? `: ${f.detail}` : ''}`).join(' ')
    this.record(mission, `QA ${state} (${run.sessionName})`, `Commit \`${run.commit}\`.${run.focus ? ` Focus: ${run.focus}.` : ''}\n\n${summary ?? ''}${findings.length ? `\n\n${findings.map((f) => `- [${f.severity}] **${f.title}**: ${f.detail}`).join('\n')}` : ''}`)
    setTimeout(() => {
      if (a.status !== 'exited') this.endAgent(mission, a, 'orc', `QA ${label.toLowerCase()}`)
    }, 400)
    if (mission.state === 'running') {
      const by = run.trigger === 'button' ? ' The human started this run.' : ''
      const body = state === 'error' ? ` Reason: ${summary ?? 'unknown'}.` : ` ${summary ?? ''}${findings.length ? ` Findings: ${list}` : ' No findings.'}`
      const next = state === 'failed' ? ' Fix what is real through your workers; you may call run_qa again afterwards.' : ''
      this.deliverToCoordinator(mission, `[The ORC] QA ${label} (${run.sessionName}, commit ${run.commit.slice(0, 8)}${run.focus ? `, focus: ${oneLine(run.focus, 100)}` : ''}).${by}${body}`.slice(0, 3500) + next)
    }
    this.emit()
  }

  /** Missions awaiting Merge to main (integrated, not in main) whose latest QA run is missing or did
   *  not pass. Read-only: Merge to main never refuses for this; the UI and merge_to_main ask the human. */
  qaSkips(repo: string): QaSkip[] {
    const out: QaSkip[] = []
    for (const m of this.missions.values()) {
      if (m.repoPath !== repo || !m.integrated || m.mergedToMain) continue
      const last = m.qaRuns.at(-1)
      if (last?.state === 'passed') continue
      out.push({ missionId: m.id, name: m.name, state: last ? last.state as QaSkip['state'] : 'none' })
    }
    return out
  }

  proposeSplit(callerTerminal: string, summary: string, workers: { name: string; task: string }[]): string {
    const a = this.byTerminal.get(callerTerminal)
    if (!a) throw new Error('unknown caller')
    const mission = this.missions.get(a.missionId)!
    if (a.role !== 'coordinator') return 'Only the coordinator proposes the split.'
    if (mission.gating !== 'plan') return 'This mission does not use plan check. Spawn the workers directly with spawn_agent.'
    if (mission.split?.status === 'approved') return 'A split is already approved. Spawn its workers with spawn_agent.'
    mission.split = { status: 'pending', summary, workers: workers.map((w) => ({ name: slug(w.name), task: w.task })), at: Date.now(), note: null }
    this.feed(mission, { kind: 'split', from: a.name, to: 'you', text: oneLine(`${summary} (${workers.length} workers: ${workers.map((w) => w.name).join(', ')})`) })
    return 'Pending: the human reviews your split in The ORC. End your turn now and do not spawn anything. You will receive a message starting with [The ORC] when they approve or reject it.'
  }

  /** orc MCP `integrate_mission`: commits the mission worktree, runs the Verifier on that commit
   *  (async: its verdict comes back as a message), waits for the human's review when checkpointed,
   *  then merges the mission branch into the ORC branch. Never waits on the Verifier itself. */
  async integrateMission(callerTerminal: string, corrections?: string[]): Promise<string> {
    const a = this.byTerminal.get(callerTerminal)
    if (!a) throw new Error('unknown caller')
    if (a.role !== 'coordinator') return 'Only the coordinator integrates the mission.'
    const mission = this.missions.get(a.missionId)!
    if (mission.mergedToMain) return 'This mission is already in main.'
    const busy = [...mission.agents.values()].filter((x) => x.role === 'worker' && x.merge !== 'merged' && x.merge !== 'nothing' && x.status !== 'exited')
    if (busy.length) return `Not finished: ${busy.map((x) => x.name).join(', ')} not merged yet. Wait for their reports first.`
    if ([...mission.agents.values()].some((x) => x.role === 'merger' && x.status !== 'exited')) return 'A merge agent is still resolving a conflict. Wait for its result, then call this again.'
    try {
      await this.commitMission(mission)
    } catch (err) {
      return `Not integrated: could not commit the mission worktree (${oneLine(String((err as Error).message ?? err), 300)}). Tell the human.`
    }
    const commit = mission.integrationCommit
    if (!commit) return 'Nothing to integrate: the mission has no commits. Spawn workers to make the changes first, then call this again.'
    if (this.verifying.has(mission.id)) return 'The Verifier is still running. Wait for its verdict (a message starting with [The ORC]), then call this again.'
    if (corrections === undefined) {
      // Raw material for the coordinator only; the app never writes these to the record itself.
      const raw = mission.feed.filter((f) => f.from === 'you' && (f.kind === 'steer' || /^(sent back|requested changes):/.test(f.text))).map((f) => `- ${f.to ?? ''}: ${oneLine(f.text)}`)
      if (raw.length && !mission.correctionsAsked) {
        mission.correctionsAsked = true
        return `Before integrating: the human sent these back or steered during the mission:\n${raw.slice(0, 20).join('\n')}\nCall integrate_mission again with \`corrections\`: one line each (what was corrected and the lesson), only what is worth remembering; [] if none.`
      }
    }
    if (corrections !== undefined && !mission.correctionsSaved) {
      mission.correctionsSaved = true
      const corr = correctionsBody(corrections)
      if (corr) this.record(mission, 'Corrections', corr)
    }
    if (!mission.verifier) { // the Verifier runs once per mission, on the first integrate; later commits skip it
      this.startVerifier(mission)
      return `The Verifier is checking commit ${commit.slice(0, 8)} now. End your turn; its verdict arrives as a message starting with [The ORC]. Then call integrate_mission again.`
    }
    // Checkpointed: the human reviews this commit's diff before it can merge.
    if (mission.gating === 'checkpointed' && !(mission.review?.status === 'approved' && mission.review.commit === commit)) {
      if (mission.review?.status !== 'pending' || mission.review.commit !== commit) {
        mission.review = { status: 'pending', commit, at: Date.now() }
        this.feed(mission, { kind: 'gate', from: 'orc', to: 'you', text: `diff of ${commit.slice(0, 8)} waits for your review before it merges` })
        this.emit()
      }
      return "Waiting for the human's review of the mission diff in The ORC. End your turn; you will get a message starting with [The ORC] when they decide."
    }
    const r = await this.mergeMission(mission, { detach: true })
    return r.ok || r.pending ? r.message : `Not integrated: ${r.message}${r.files?.length ? ` Conflicting files: ${r.files.join(', ')}.` : ''} Tell the human.`
  }

  /** orc MCP `set_ready`: the coordinator holds (ready:false) or releases (ready:true) the mission's "Ready to integrate" state. */
  setReady(callerTerminal: string, ready: boolean, reason: string | null): string {
    const a = this.byTerminal.get(callerTerminal)
    if (!a) throw new Error('unknown caller')
    if (a.role !== 'coordinator') return 'Only the coordinator sets readiness.'
    const mission = this.missions.get(a.missionId)!
    mission.readyHold = ready ? null : { reason: reason?.trim() || null, at: Date.now() }
    this.feed(mission, { kind: 'orc', from: 'coordinator', to: 'you', text: ready ? 'released the ready hold' : `holding ready${reason?.trim() ? `: ${oneLine(reason)}` : ''}` })
    return ready ? 'Ready hold cleared.' : 'Mission held: it will not show as ready to integrate until you call set_ready with ready:true (or integrate_mission succeeds).'
  }

  /** The human's answer to a pending split. */
  decideSplit(missionId: string, approve: boolean, note: string | null): void {
    const mission = this.missions.get(missionId)
    if (!mission?.split || mission.split.status !== 'pending') return
    mission.split.status = approve ? 'approved' : 'rejected'
    mission.split.note = note?.trim() || null
    if (approve) this.record(mission, 'Approved split', `${mission.split.summary}\n\n${mission.split.workers.map((w) => `- **${w.name}**: ${w.task}`).join('\n')}${mission.split.note ? `\n\nNote: ${mission.split.note}` : ''}`)
    const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')!
    this.feed(mission, { kind: 'split', from: 'you', to: 'coordinator', text: approve ? `approved${mission.split.note ? `: ${mission.split.note}` : ''}` : `rejected: ${mission.split.note ?? 'no reason given'}`, status: approve ? 'ok' : 'failed' })
    this.deliver(
      coord,
      approve
        ? `[The ORC] The human approved your split.${mission.split.note ? ` Their note: ${mission.split.note}.` : ''} Spawn the workers now with spawn_agent.`
        : `[The ORC] The human rejected your split. Their note: ${mission.split.note ?? '(none)'}. Revise it and call propose_split again.`
    )
  }

  /** Checkpointed mode: the human approves the mission diff. Merges the reviewed commit into the ORC branch. */
  async approveReview(missionId: string, override?: VerifierOverride): Promise<IntegrateOutcome> {
    const mission = this.missions.get(missionId)
    if (!mission?.review || mission.review.status !== 'pending') return { ok: false, message: 'No review is pending.' }
    // A FAIL verdict needs the human's written override before the reviewed commit can merge.
    const blocked = await this.mergeGuard(mission, override, 'review')
    if (blocked) return blocked
    mission.review = { status: 'approved', commit: mission.review.commit, at: Date.now() }
    this.feed(mission, { kind: 'gate', from: 'you', to: 'coordinator', text: 'approved the mission diff', status: 'ok' })
    const r = await this.mergeMission(mission, { detach: true, guarded: true })
    if (!r.pending) this.deliverToCoordinator(mission, `[The ORC] The human approved the mission diff. Integration into ${missionGit.OrcBranch} ${r.ok ? 'finished' : 'failed'}: ${r.message}`)
    return r
  }

  /** Checkpointed mode: the human asks for changes instead. The review is cleared; the coordinator makes the changes and integrates again. */
  requestChanges(missionId: string, note: string): void {
    const mission = this.missions.get(missionId)
    const text = note.trim()
    if (!mission || !text) return
    mission.review = null
    this.feed(mission, { kind: 'orc', from: 'you', to: 'coordinator', text: `requested changes: ${oneLine(text)}` })
    this.deliverToCoordinator(mission, `[The ORC] The human reviewed the mission diff and requests changes: ${text}. Make the changes, then call integrate_mission again.`)
  }

  /** Sends the Verifier's report to the coordinator. A button, never automatic. */
  sendVerifierFindings(missionId: string): void {
    const mission = this.missions.get(missionId)
    const v = mission?.verifier
    if (!mission || !v || v.status === 'running' || !v.report.trim()) return
    this.feed(mission, { kind: 'orc', from: 'you', to: 'coordinator', text: 'sent the Verifier findings' })
    this.deliverToCoordinator(mission, `[The ORC] The human sent you the Verifier's findings. Fix what is real, tell the human what you decided on the rest, then call integrate_mission again:\n${v.report.slice(0, 3000)}`)
  }

  /** An answer button on an ask_human question: typed into the agent's session as the human. */
  answerQuestion(missionId: string, agentName: string, answer: string): void {
    const a = this.missions.get(missionId)?.agents.get(agentName)
    if (!a || a.status === 'exited' || !answer.trim()) return
    const line = answer.replace(/\s+/g, ' ').trim()
    this.terminals.write(a.terminalId, line)
    setTimeout(() => this.terminals.write(a.terminalId, '\r'), 300)
  }

  async workerDiff(missionId: string, agentName: string): Promise<DiffView | null> {
    const mission = this.missions.get(missionId)
    const a = mission?.agents.get(agentName)
    if (!mission || !a?.branch || a.role !== 'worker') return null
    // Merge to main deleted the merged workers' branches (unmerged ones are kept).
    if (mission.mergedToMain && a.merge === 'merged' && mission.merged.includes(a.name)) return null
    return this.git.branchDiff(mission.repoPath, mission.baseBranch, a.branch)
  }

  /** The mission's diff: base...mission branch, once it has a commit. */
  async missionDiff(missionId: string): Promise<DiffView | null> {
    const mission = this.missions.get(missionId)
    if (!mission || !mission.integrationCommit || mission.mergedToMain) return null
    return this.git.combinedDiff(mission.repoPath, this.refOf(mission), mission.baseBranch, mission.integrations[0]?.commit)
  }

  /** The mission's worktree (the coordinator's cwd; Run app runs from here). Recreated from the
   *  mission branch when it has gone missing. */
  async missionWorktree(missionId: string): Promise<string> {
    const mission = this.missions.get(missionId)
    if (!mission) throw new Error('no such mission')
    if (!existsSync(mission.worktree)) await this.git.ensureMissionWorktree(mission.repoPath, this.refOf(mission), mission.baseBranch)
    return mission.worktree
  }

  /** Runs the space's gate command on the mission's committed result. */
  async runGate(missionId: string, command: string | null): Promise<void> {
    const mission = this.missions.get(missionId)
    if (!mission || !mission.integrationCommit || !command) return
    mission.gate = { command, ok: false, exitCode: null, output: 'running…', at: Date.now(), running: true }
    this.emit()
    mission.gate = await this.git.runGate(mission.worktree, command)
    this.feed(mission, { kind: 'gate', from: 'orc', to: null, text: `${command}: ${mission.gate.ok ? 'passed' : `failed (exit ${mission.gate.exitCode})`}`, status: mission.gate.ok ? 'ok' : 'failed' })
  }

  /** Verifier runs in progress, by mission: a second request waits for the running one. */
  private verifying = new Map<string, Promise<void>>()

  runVerifier(missionId: string): Promise<void> {
    const running = this.verifying.get(missionId)
    if (running) return running
    const p = this.verifyNow(missionId).finally(() => this.verifying.delete(missionId))
    this.verifying.set(missionId, p)
    return p
  }

  /** Starts the Verifier on the mission's current commit, without waiting for it. */
  private startVerifier(mission: Mission): void {
    void this.runVerifier(mission.id).catch((err) => this.orcNote(mission, `Verifier error: ${String(err)}`))
  }

  private async verifyNow(missionId: string): Promise<void> {
    const mission = this.missions.get(missionId)
    const commit = mission?.integrationCommit
    if (!mission || !commit) return
    mission.verifier = { status: 'running', report: '', templateHash, promptHash: '', at: Date.now(), integrationCommit: commit }
    this.emit()
    let r: { ok: boolean; report: string; promptHash: string }
    try {
      const diff = await this.git.combinedDiff(mission.repoPath, this.refOf(mission), mission.baseBranch, mission.integrations[0]?.commit)
      r = await this.verify({
        cwd: mission.worktree,
        model: mission.models.verifier,
        brief: mission.brief,
        split: mission.split?.status === 'approved' ? mission.split : null,
        reports: [...mission.agents.values()].filter((x) => x.role === 'worker' && x.doneSummary).map((x) => ({ worker: x.name, summary: x.doneSummary! })),
        steering: mission.feed.filter((f) => f.kind === 'steer').map((f) => ({ worker: f.to ?? '?', text: f.text })),
        approvals: mission.approvals.map((x) => ({ agent: x.agent, question: x.question, answer: x.answer, at: new Date(x.at).toISOString() })),
        readOnly: mission.readOnly ? { reportPath: mission.reportPath } : null,
        diffStat: diff.files.map((f) => `${f.path} +${f.added} -${f.removed}`).join('\n'),
        patch: diff.patch,
        images: listMissionImages(missionImagesDir(mission.repoPath, mission.name)),
        afterImages: listMissionImages(join(missionImagesDir(mission.repoPath, mission.name), 'after')),
        imageDir: missionImagesDir(mission.repoPath, mission.name)
      })
    } catch (err) {
      // A Verifier that cannot run never blocks the coordinator: the failure is recorded for this commit.
      r = { ok: false, report: `Verifier error: ${oneLine(String((err as Error)?.message ?? err), 300)}`, promptHash: '' }
    }
    mission.verifier = { status: r.ok ? 'done' : 'failed', report: r.report, templateHash, promptHash: r.promptHash, at: Date.now(), integrationCommit: commit }
    // Read-only missions: a changed file outside the report folder is FAIL whatever the model said.
    await this.applyReadOnlyCheck(mission).catch((err) => this.orcNote(mission, `read-only check error: ${String(err)}`))
    const finalReport = mission.verifier?.report ?? r.report
    const verdict = verdictOf(finalReport) ?? (r.ok ? 'DONE' : 'FAILED')
    this.record(mission, 'Verifier report', `${finalReport}\n\nTemplate sha256 \`${templateHash}\`, prompt sha256 \`${r.promptHash}\`.`)
    this.feed(mission, { kind: 'verifier', from: 'verifier', to: null, text: `verdict: ${verdict}`, status: verdict === 'PASS' ? 'ok' : 'failed' })
    this.emit()
    await this.afterVerdict(mission, commit, verdict, finalReport)
  }

  /** The Verifier finished on `commit`. A queued mission that passed integrates by itself (unless
   *  checkpointed); anything else tells the coordinator to call integrate_mission again. */
  private async afterVerdict(mission: Mission, commit: string, verdict: string, report: string): Promise<void> {
    // Only a clean PASS integrates by itself: CONCERNS used to, and shipped work the Verifier had
    // flagged (unverified UI, unseen screenshots) that then needed a follow-up mission.
    if (mission.queueItemId && this.autoIntegrateFor(mission.repoPath) && mission.gating !== 'checkpointed' && verdict === 'PASS' && mission.integrationCommit === commit) {
      const r = await this.mergeMission(mission, { detach: true })
      if (!r.pending) this.deliverToCoordinator(mission, `[The ORC] The Verifier's verdict on ${commit.slice(0, 8)} is ${verdict}, so the mission was integrated automatically: ${r.message}`)
      return
    }
    const next =
      verdict === 'PASS'
        ? 'Call integrate_mission again.'
        : verdict === 'CONCERNS'
          ? 'Not integrated yet. Fix what is real through your workers (the Verifier does not run again), tell the human in one line which concerns you dismissed and why, then call integrate_mission again.'
          : 'Fix the real problems first (the Verifier does not run again), then call integrate_mission again.'
    this.deliverToCoordinator(mission, `[The ORC] The Verifier finished on ${commit.slice(0, 8)} with verdict ${verdict}:\n${report.slice(0, 2000)}\n${next}`)
  }

  /** The mission's verdict as a block: FAIL is `blocking`; CONCERNS (only when !onlyBlocking) is shown with its PROBLEMS. */
  private verifierBlockOf(m: Mission, onlyBlocking: boolean): VerifierBlockView | null {
    if (m.mergedToMain || m.verifier?.status !== 'done') return null
    const verdict = verdictOf(m.verifier.report)
    if (verdict !== 'FAIL' && !(verdict === 'CONCERNS' && !onlyBlocking)) return null
    return { mission: m.name, missionId: m.id, verdict, problems: parseProblems(m.verifier.report), blocking: verdict === 'FAIL' }
  }

  /** Read-only missions: files in the mission's diff outside the report folder force the verdict to FAIL
   *  (independent of the model's); once they are gone the model's own report is restored. */
  private async applyReadOnlyCheck(m: Mission): Promise<void> {
    const v = m.verifier
    if (v?.status === 'running') return
    const own = v ? ReadOnlyForced.exec(v.report) : null
    const orig = own ? v!.report.slice(own.index + own[0].length) : v?.report ?? ''
    let outside: string[] = []
    if (m.readOnly && m.integrationCommit && existsSync(m.worktree)) {
      const d = await this.git.combinedDiff(m.repoPath, this.refOf(m), m.baseBranch, m.integrations[0]?.commit)
      outside = d.files.map((f) => f.path.replace(/\\/g, '/')).filter((f) => !f.startsWith(m.reportPath))
    }
    if (outside.length) {
      const report = `VERDICT: FAIL\nMATCHES THE BRIEF: no\nPROBLEMS:\n${outside.slice(0, 40).map((f) => `- read-only mission changed a file outside ${m.reportPath}: ${f}`).join('\n')}\nOUTSIDE THE BRIEF: ${outside.length} file${outside.length === 1 ? '' : 's'} changed in a read-only mission\n${ReadOnlyMark}\n${orig}`
      m.verifier = { status: 'done', report, templateHash: v?.templateHash ?? '', promptHash: v?.promptHash ?? '', at: v?.at ?? Date.now(), integrationCommit: m.integrationCommit }
      if (!own) this.feed(m, { kind: 'verifier', from: 'orc', to: null, text: `verdict: FAIL (read-only mission changed ${outside.length} file${outside.length === 1 ? '' : 's'} outside ${m.reportPath})`, status: 'failed' })
    } else if (own && v) {
      m.verifier = orig.trim() ? { ...v, report: orig } : null
    }
    this.emit()
  }

  private recordOverride(m: Mission, b: VerifierBlockView, reason: string, via: VerifierOverrideRecord['via']): void {
    const o: VerifierOverrideRecord = { reason: reason.trim(), verdict: b.verdict, problems: b.problems, at: Date.now(), via }
    m.verifierOverrides.push(o)
    this.record(m, 'Verifier override', `The human merged despite a ${b.verdict} verdict (via ${via}) at ${new Date(o.at).toISOString()}.\n\nReason: ${o.reason}\n\nProblems the Verifier listed:\n${b.problems.length ? b.problems.map((p) => `- ${p}`).join('\n') : '- (none parsed)'}`)
    this.feed(m, { kind: 'main', from: 'you', to: null, text: `overrode the Verifier's ${b.verdict}: ${oneLine(o.reason)}`, status: 'failed' })
  }

  /** Refuses (a result with `verifierBlock`) while the latest verdict is FAIL, unless the human's override has a reason. */
  private async mergeGuard(m: Mission, override: VerifierOverride | undefined, via: VerifierOverrideRecord['via']): Promise<IntegrateOutcome | null> {
    await this.applyReadOnlyCheck(m).catch((err) => this.orcNote(m, `read-only check error: ${String(err)}`))
    const b = this.verifierBlockOf(m, true)
    if (!b) return null
    if (!validOverride(override)) {
      this.feed(m, { kind: 'main', from: 'you', to: null, text: `integration refused: the Verifier's verdict is FAIL (override with a reason in The ORC)`, status: 'failed' })
      return { ok: false, verifierBlock: b, message: `Refused: the Verifier's verdict on this mission is FAIL${b.problems.length ? ` (${b.problems.slice(0, 5).join('; ')})` : ''}. Only the human can override it in The ORC, with a written reason. Fix the problems (the Verifier does not run again) and call integrate_mission again, or tell the human.` }
    }
    this.recordOverride(m, b, override.reason, via)
    return null
  }

  /** Missions on the ORC branch with a FAIL (blocking) or CONCERNS verdict: what Merge to main must show the human. */
  async mergeBlocks(repo: string): Promise<VerifierBlockView[]> {
    const out: VerifierBlockView[] = []
    for (const m of this.integratedIn(repo)) {
      await this.applyReadOnlyCheck(m).catch(() => {})
      const b = this.verifierBlockOf(m, false)
      if (b) out.push(b)
    }
    return out
  }

  /** How the Verifier runs. Tests swap in a fake. */
  verify = runVerifier

  /** A space's per-role models (index.ts wires this to Spaces). */
  spaceModelsFor: (repo: string) => Partial<RoleModels> = () => ({})

  /** A session's status-line input (Claude Code's JSON) → the line it shows. index.ts wires
   *  this to the plan-usage tracker. */
  statusLine: (status: unknown) => string | null = () => null

  /** The human pressed Integrate: commits the mission worktree, then merges the mission into the
   *  ORC branch (no review). The mission keeps running; Merge to main later brings it to main. */
  async integrate(missionId: string, opts: { detach?: boolean; override?: VerifierOverride } = {}): Promise<IntegrateOutcome> {
    const mission = this.missions.get(missionId)
    if (!mission) return { ok: false, message: 'no such mission' }
    if (mission.mergedToMain) return { ok: false, message: 'This mission is already in main.' }
    try {
      await this.commitMission(mission)
    } catch (err) {
      return this.integrateFailed(mission, `could not commit the mission worktree: ${String((err as Error).message ?? err)}`, [])
    }
    return this.mergeMission(mission, opts)
  }

  /** The app commits the mission worktree (agents never commit). Sets `integrationCommit` when
   *  something new was committed; returns that commit, or null. */
  private async commitMission(mission: Mission): Promise<string | null> {
    if (!existsSync(mission.worktree)) await this.git.ensureMissionWorktree(mission.repoPath, this.refOf(mission), mission.baseBranch)
    const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
    const sha = await this.git.commitAll(mission.repoPath, mission.worktree, `Mission ${mission.name}: integration commit\n\nMission: ${mission.name}\nORC-Agent: ${coord?.sessionName ?? `${mission.name}/coordinator`}`)
    if (!sha) return null
    mission.integrationCommit = sha
    // A review of an older commit no longer applies.
    if (mission.review && mission.review.commit !== sha) mission.review = null
    this.feed(mission, { kind: 'commit', from: 'orc', to: coord?.name ?? null, text: `committed ${sha.slice(0, 8)} on ${mission.branch}` })
    const gate = this.gateCommandFor(mission.repoPath)
    if (gate) void this.runGate(mission.id, gate).catch((err) => this.orcNote(mission, `gate error: ${String(err)}`))
    this.emit()
    return sha
  }

  /** Merges the mission's committed branch into the ORC branch. The mission keeps running. */
  private async mergeMission(mission: Mission, opts: { detach?: boolean; override?: VerifierOverride; via?: VerifierOverrideRecord['via']; guarded?: boolean }): Promise<IntegrateOutcome> {
    if (mission.mergedToMain) return { ok: false, message: 'This mission is already in main.' }
    if (!mission.integrationCommit) return { ok: false, message: 'Nothing to integrate: the mission has no commits.' }
    if (!opts.guarded) {
      const blocked = await this.mergeGuard(mission, opts.override, opts.via ?? 'integrate')
      if (blocked) return blocked
    }
    if (this.integrating.has(mission.id)) return { ok: false, message: 'This mission is already being integrated (a merge agent may be resolving a conflict).' }
    this.integrating.add(mission.id)
    this.emit()
    const settle = (r: IntegrateOutcome): IntegrateOutcome => {
      this.integrating.delete(mission.id)
      this.emit()
      return r
    }
    let out: IntegrateOutcome | { wait: Promise<IntegrateOutcome> }
    try {
      out = await this.integrateStep(mission, 0)
    } catch (err) {
      return settle(this.integrateFailed(mission, String((err as Error).message ?? err), []))
    }
    if (!('wait' in out)) return settle(out)
    const pending = out.wait.then(settle)
    if (!opts.detach) return pending
    // The coordinator's call returns at once; the result arrives as a [The ORC] message.
    void pending.then((r) => this.deliverToCoordinator(mission, `[The ORC] Integration into ${missionGit.OrcBranch} ${r.ok ? 'finished' : 'failed'}: ${r.message}`))
    return { ok: false, pending: true, message: `Conflicts with work already on ${missionGit.OrcBranch}; a merge agent is resolving them in a throwaway worktree. You will get a message starting with [The ORC] with the result. End your turn; do not call integrate_mission again meanwhile.` }
  }

  /** Mission ids being integrated right now (including while a merge agent resolves). */
  private integrating = new Set<string>()

  private integrateFailed(mission: Mission, message: string, files: string[], feedText?: string): IntegrateOutcome {
    mission.integrateError = { message, files, at: Date.now() }
    this.feed(mission, { kind: 'main', from: 'you', to: null, text: feedText ?? `integrating into ${missionGit.OrcBranch} failed: ${oneLine(message)}`, status: 'failed' })
    return files.length ? { ok: false, message, files } : { ok: false, message }
  }

  /** One attempt to merge into the ORC branch. A conflict starts a merge agent and returns its
   *  pending result; after `tries` races with other integrations it is refused as before. */
  private async integrateStep(mission: Mission, tries: number): Promise<IntegrateOutcome | { wait: Promise<IntegrateOutcome> }> {
    const integrationCommit = mission.integrationCommit
    const r = await this.git.integrateIntoOrc(mission.repoPath, this.refOf(mission), mission.mainBranch)
    if (r.kind === 'conflict') {
      const refusal = (files: string[]): IntegrateOutcome =>
        this.integrateFailed(mission, `Conflicts with work already on ${missionGit.OrcBranch} in ${files.join(', ')}. Nothing was integrated.`, files, `integrating into ${missionGit.OrcBranch} refused: conflict in ${files.join(', ')}`)
      if (this.useMergeAgent && mission.state === 'running' && tries < 3) {
        const started = await this.startOrcMerger(mission, r.files, tries)
        if (started) return started
      }
      return refusal(r.files)
    }
    return this.integratedOk(mission, r.kind === 'merged' ? r.commit : null, integrationCommit)
  }

  private integratedOk(mission: Mission, newCommit: string | null, integrationCommit: string | null): IntegrateOutcome {
    const at = Date.now()
    const commit = newCommit ?? (mission.integrated?.commit ?? integrationCommit ?? '')
    // A mission stacked on another one (before the ORC branch existed) brings that one in too.
    for (const m of [mission, ...this.stackChain(mission)]) {
      m.integrated = { commit, at, integrationCommit: m.integrationCommit }
      this.addIntegration(m, commit, at)
      m.integrateError = null
      m.readyHold = null
      if (m !== mission) this.feed(m, { kind: 'main', from: 'you', to: null, text: `integrated into ${missionGit.OrcBranch} with ${mission.name}`, status: 'ok' })
    }
    this.record(mission, `Integrated into ${missionGit.OrcBranch}`, `Commit \`${commit}\`.`)
    this.feed(mission, { kind: 'main', from: 'you', to: null, text: newCommit ? `integrated into ${missionGit.OrcBranch} at ${commit.slice(0, 8)}` : `already on ${missionGit.OrcBranch}`, status: 'ok' })
    return { ok: true, message: newCommit ? `Integrated into ${missionGit.OrcBranch} at ${commit.slice(0, 8)}.` : `Already on ${missionGit.OrcBranch}.` }
  }

  /** Records one integration as its own entry. The same commit again (already on the ORC branch)
   *  only refreshes the latest entry. The file counts arrive a moment later (git diff). */
  private addIntegration(m: Mission, commit: string, at: number): void {
    const last = m.integrations[m.integrations.length - 1]
    if (last && last.commit === commit) { last.at = at; last.integrationCommit = m.integrationCommit; return }
    const verdict = m.verifier?.status === 'done' ? /VERDICT:\s*(\w+)/.exec(m.verifier.report)?.[1]?.toUpperCase() ?? null : null
    const branches = m.merged.map((w) => m.agents.get(w)?.branch).filter((b): b is string => !!b)
    const entry: IntegrationEntry = {
      n: m.integrations.length + 1, commit, at, integrationCommit: m.integrationCommit,
      leads: [...m.merged], branches,
      gate: m.gate && !m.gate.running ? { ok: m.gate.ok, command: m.gate.command } : null,
      verifier: m.verifier && m.verifier.status !== 'running' ? { status: m.verifier.status, verdict } : null,
      summary: last ? `Merged ${m.merged.length} worker${m.merged.length === 1 ? '' : 's'} since integration ${last.n}.` : `First integration: ${m.merged.length} worker${m.merged.length === 1 ? '' : 's'} merged.`,
      stats: null, inMain: false, diffError: null
    }
    m.integrations.push(entry)
    void this.git.diffIntegration(m.repoPath, last ? last.commit : null, commit).then((d) => {
      entry.stats = { files: d.files.length, added: d.files.reduce((a, f) => a + f.added, 0), removed: d.files.reduce((a, f) => a + f.removed, 0), commits: d.commits }
      entry.summary = `${last ? `Since integration ${last.n}: ` : ''}${d.files.length} file${d.files.length === 1 ? '' : 's'} changed, +${entry.stats.added} −${entry.stats.removed}, ${d.commits} commit${d.commits === 1 ? '' : 's'}.`
      this.emit()
    }).catch((err: unknown) => {
      entry.diffError = String((err as Error)?.message ?? err)
      entry.summary = `Diff unavailable: ${oneLine(entry.diffError, 120)}`
      console.error(`integration ${entry.n} of ${m.name}: diff unavailable: ${entry.diffError}`)
      this.emit()
    })
  }

  /** Diff of one integration against the mission's previous one (or what it added to the ORC branch). */
  async integrationDiff(missionId: string, n: number): Promise<DiffView | null> {
    const m = this.missions.get(missionId)
    const e = m?.integrations.find((x) => x.n === n)
    if (!m || !e) return null
    const prev = m.integrations.find((x) => x.n === n - 1)
    return this.git.diffIntegration(m.repoPath, prev ? prev.commit : null, e.commit)
  }

  /** Starts the ORC-branch merge agent for a conflict, in a throwaway merge worktree.
   *  Returns the promise of the final result, or null when it could not start (refuse as before). */
  private async startOrcMerger(mission: Mission, files: string[], tries: number): Promise<{ wait: Promise<IntegrateOutcome> } | null> {
    const key = missionGit.OrcMergeKey
    const orcBranch = missionGit.OrcBranch
    let name = slug('merge-orc')
    for (let i = 2; mission.agents.has(name); i++) name = slug(`merge-orc-${i}`)
    const integrationCommit = mission.integrationCommit
    let onDone!: (r: IntegrateOutcome) => void
    const promise = new Promise<IntegrateOutcome>((res) => (onDone = res))
    const st: MergerState = { worker: key, agent: name, files, attempts: 0, queue: [], tries, onDone, integrationCommit }
    if (!this.mergers.has(mission.id)) this.mergers.set(mission.id, new Map())
    this.mergers.get(mission.id)!.set(key, st)
    try {
      const cm = await this.git.startOrcConflictMerge(mission.repoPath, this.refOf(mission), mission.mainBranch)
      if (cm.kind !== 'conflict') {
        // Raced: it merged cleanly (or is already there) after all.
        this.dropMerger(mission.id, missionGit.OrcMergeKey)
        if (cm.kind === 'up-to-date') return { wait: Promise.resolve(this.integratedOk(mission, null, integrationCommit)) }
        const done = await this.git.landOrcMerge(mission.repoPath, mission.name, mission.mainBranch, `Integrate ${mission.name} into the ORC branch`)
        if (done.kind === 'merged') return { wait: Promise.resolve(this.integratedOk(mission, done.commit, integrationCommit)) }
        await this.git.discardMerge(mission.repoPath, mission.name, key)
        return null
      }
      st.files = cm.files
      const sessionName = `${mission.name}/${name}`
      const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
      const task = `Resolve the merge conflict from integrating ${mission.branch} into ${orcBranch}: ${cm.files.join(', ')}`
      this.launch(mission, {
        name,
        sessionName,
        role: 'merger',
        parent: coord?.name ?? null,
        task,
        cwd: cm.path,
        branch: null,
        systemPrompt: orcMergerPrompt(mission.name, sessionName, coord?.sessionName ?? `${mission.name}/coordinator`, mission.branch, orcBranch, cm.files, this.roOf(mission)),
        firstPrompt: task
      })
      mission.agents.get(name)!.mergerFor = key
      this.feed(mission, { kind: 'conflict', from: 'orc', to: name, text: `resolving conflict in ${cm.files.join(', ')} (${mission.branch} into ${orcBranch})` })
      this.emit()
      return { wait: promise }
    } catch (err) {
      this.dropMerger(mission.id, missionGit.OrcMergeKey)
      await this.git.discardMerge(mission.repoPath, mission.name, key).catch((e) => this.orcNote(mission, `could not discard the merge worktree for ${key} (mission ${mission.name}): ${String((e as Error).message ?? e)}`))
      this.orcNote(mission, `could not start a merge agent for ${orcBranch}: ${String((err as Error).message ?? err)}`)
      return null
    }
  }

  /** The ORC-branch merge agent reported done: verify (markers, gate) and land it, or give it
   *  another go, or refuse as before. */
  private async finishOrcMerger(mission: Mission, m: Agent, st: MergerState, summary: string): Promise<void> {
    const key = missionGit.OrcMergeKey
    const orcBranch = missionGit.OrcBranch
    if (/^\s*cannot resolve/i.test(summary)) return this.orcMergerFailed(mission, m, st, `reported it cannot resolve: ${oneLine(summary, 160)}`)
    const retry = (text: string, why: string): boolean => {
      if (++st.attempts < 3) {
        this.deliver(m, text)
        m.status = 'working'
        this.emit()
        return true
      }
      void this.orcMergerFailed(mission, m, st, why)
      return false
    }
    const msg = `Integrate ${mission.name} into the ORC branch\n\nConflict resolved by ${m.name}: ${oneLine(summary, 200)}`
    const c = await this.git.commitOrcMerge(mission.repoPath, mission.name, st.files, msg)
    if (c.kind === 'markers') {
      retry(`[The ORC] Conflict markers are still in ${c.files.join(', ')}. Resolve them, then call report_done again.`, `left conflict markers in ${c.files.join(', ')}`)
      return
    }
    const gate = this.gateCommandFor(mission.repoPath)
    if (gate) {
      this.feed(mission, { kind: 'gate', from: 'orc', to: m.name, text: `${gate} on the merge into ${orcBranch}…` })
      const g = await this.git.runGate(missionGit.mergePath(mission.repoPath, mission.name, key), gate)
      this.feed(mission, { kind: 'gate', from: 'orc', to: null, text: `${gate} (merge into ${orcBranch}): ${g.ok ? 'passed' : `failed (exit ${g.exitCode})`}`, status: g.ok ? 'ok' : 'failed' })
      if (!g.ok) {
        retry(`[The ORC] Your resolution fails the gate \`${gate}\` (exit ${g.exitCode}). Fix it (edit files only, no git), then call report_done again. Output tail:\n${g.output.slice(-1500)}`, `resolution fails the gate: ${oneLine(g.output.slice(-160))}`)
        return
      }
    }
    const done = await this.git.landOrcMerge(mission.repoPath, mission.name, mission.mainBranch, msg)
    if (done.kind === 'moved') {
      // Another integration landed on the same code meanwhile: start over against the new tip.
      this.dropMerger(mission.id, missionGit.OrcMergeKey)
      this.endAgent(mission, m, 'orc', `${orcBranch} moved; redoing the merge`)
      await this.git.discardMerge(mission.repoPath, mission.name, key)
      try {
        const out = await this.integrateStep(mission, st.tries + 1)
        if ('wait' in out) void out.wait.then(st.onDone)
        else st.onDone?.(out)
      } catch (err) {
        st.onDone?.(this.integrateFailed(mission, String((err as Error).message ?? err), []))
      }
      return
    }
    this.dropMerger(mission.id, missionGit.OrcMergeKey)
    this.endAgent(mission, m, 'orc', 'conflict resolved')
    this.feed(mission, { kind: 'conflict', from: m.name, to: null, text: `conflict resolved in ${st.files.join(', ')}`, status: 'ok' })
    st.onDone?.(this.integratedOk(mission, done.commit, st.integrationCommit ?? null))
  }

  /** The ORC-branch merge agent failed: throw its worktree away and refuse, naming the files. */
  private async orcMergerFailed(mission: Mission, m: Agent, st: MergerState, why: string): Promise<void> {
    this.dropMerger(mission.id, missionGit.OrcMergeKey)
    await this.git.discardMerge(mission.repoPath, mission.name, missionGit.OrcMergeKey).catch((e) => this.orcNote(mission, `could not discard the merge worktree for ${m.name} (mission ${mission.name}): ${String((e as Error).message ?? e)}`))
    if (!m.shutDown) this.endAgent(mission, m, 'orc', `merge agent failed: ${oneLine(why, 120)}`)
    const files = st.files
    st.onDone?.(this.integrateFailed(mission, `Conflicts with work already on ${missionGit.OrcBranch} in ${files.join(', ')}; the merge agent ${why}. Nothing was integrated.`, files, `integrating into ${missionGit.OrcBranch} refused: merge agent ${oneLine(why, 120)} (conflict in ${files.join(', ')})`))
  }

  /** Legacy stacked missions this one was based on (their work is in their branch). */
  private stackChain(mission: Mission): Mission[] {
    const chain: Mission[] = []
    for (let base = mission.baseBranch; ;) {
      const p = [...this.missions.values()].find((x) => x.repoPath === mission.repoPath && !x.mergedToMain && !chain.includes(x) && x !== mission && x.branch === base)
      if (!p) break
      chain.push(p)
      base = p.baseBranch
    }
    return chain
  }

  /** Missions whose latest work is on the repo's ORC branch and not yet in main. */
  private integratedIn(repo: string): Mission[] {
    return [...this.missions.values()].filter((m) => m.repoPath === repo && !m.mergedToMain && !!m.integrated && m.integrated.integrationCommit === m.integrationCommit)
  }

  /** What Merge to main would bring: main...ORC branch. */
  async orcDiff(repo: string): Promise<DiffView | null> {
    const main = this.integratedIn(repo)[0]?.mainBranch ?? (await this.git.currentBranch(repo))
    return this.git.orcDiff(repo, main)
  }

  /** The branch the human merges to, and the remote it would be pushed to (null: no remote). */
  async pushTarget(repo: string): Promise<{ branch: string; remote: string | null; ahead: number | null } | null> {
    // A deleted repo/worktree makes spawn report ENOENT: answer "unavailable" instead of throwing.
    if (!existsSync(repo)) return null
    try {
      return await this.pushTargetUnchecked(repo)
    } catch {
      return null
    }
  }

  private async pushTargetUnchecked(repo: string): Promise<{ branch: string; remote: string | null; ahead: number | null }> {
    const branch = this.integratedIn(repo)[0]?.mainBranch ?? (await this.git.currentBranch(repo))
    const remote = await missionGit.pushRemote(repo)
    return { branch, remote, ahead: remote ? await missionGit.aheadOfRemote(repo, branch, remote) : null }
  }

  /** The human pressed Push to GitHub: pushes the main branch (never forced). */
  async pushMain(repo: string): Promise<missionGit.PushResult> {
    const branch = (await this.pushTarget(repo))?.branch ?? (await this.git.currentBranch(repo))
    return missionGit.pushBranch(repo, branch)
  }

  /** The human pressed "Update from main": merges main into the ORC branch so Merge to main can go ahead. */
  async updateFromMain(repo: string): Promise<{ ok: boolean; message: string; files?: string[] }> {
    const done = this.integratedIn(repo)
    const main = done[0]?.mainBranch ?? (await this.git.currentBranch(repo))
    const orc = missionGit.OrcBranch
    const r = await missionGit.updateOrcFromMain(repo, main)
    const note = (text: string, status: 'ok' | 'failed'): void => { for (const m of done) this.feed(m, { kind: 'main', from: 'you', to: null, text, status }) }
    if (r.kind === 'up-to-date') return { ok: true, message: `${orc} already includes ${main}.` }
    if (r.kind === 'merged') {
      note(`updated ${orc} from ${main} at ${r.commit.slice(0, 8)}`, 'ok')
      return { ok: true, message: `Merged ${main} into ${orc} at ${r.commit.slice(0, 8)}. Merge to ${main} is available again.` }
    }
    if (r.kind === 'conflict') {
      note(`updating ${orc} from ${main} refused: conflict in ${r.files.join(', ')}`, 'failed')
      return { ok: false, files: r.files, message: `${main} conflicts with ${orc} in ${r.files.join(', ')}. Nothing was changed (the merge was aborted, no conflict markers left). Resolve it by hand in your checkout, or re-integrate after changing ${main}.` }
    }
    return { ok: false, message: `git refused to merge ${main} into ${orc}: ${r.reason}` }
  }

  /** The human pressed Merge to main: everything on the repo's ORC branch goes into main. Missions
   *  fully on the ORC branch are then ended and cleared out; the rest keep running. */
  async mergeToMain(repo: string, override?: VerifierOverride): Promise<{ ok: boolean; message: string; cleared?: number; files?: string[]; verifierBlocks?: VerifierBlockView[] }> {
    const done = this.integratedIn(repo)
    // A mission whose latest Verifier verdict is FAIL stays out of main unless the human overrides with a reason.
    const blocks = (await this.mergeBlocks(repo)).filter((b) => b.blocking)
    if (blocks.length && !validOverride(override)) {
      return { ok: false, verifierBlocks: blocks, message: `Refused: the Verifier's verdict is FAIL for ${blocks.map((b) => b.mission).join(', ')}. Only the human can override it in The ORC, with a written reason.` }
    }
    for (const b of blocks) { const m = this.missions.get(b.missionId); if (m && validOverride(override)) this.recordOverride(m, b, override.reason, 'merge_to_main') }
    const main = done[0]?.mainBranch ?? (await this.git.currentBranch(repo))
    const r = await this.git.mergeOrcToMain(repo, main)
    if (!r.ok) {
      for (const m of done) this.feed(m, { kind: 'main', from: 'you', to: null, text: `merge to ${main} refused: ${oneLine(r.reason)}`, status: 'failed' })
      return { ok: false, message: r.reason, files: r.files }
    }
    const at = Date.now()
    for (const m of done) {
      m.mergedToMain = { commit: r.commit, at }
      this.record(m, `Merged into ${main}`, `With the ORC branch, commit \`${r.commit}\`.\n\nSessions (reopen with \`claude --resume <id>\`):\n${[...m.agents.values()].map((x) => `- ${x.sessionName}: \`${x.sessionId}\``).join('\n')}`)
      this.record(m, 'Usage', usageBody([...m.agents.values()], m.createdAt))
      this.record(m, 'Outcome', `merged\n\nMerged into ${main} at \`${r.commit}\`. Sessions closed.`)
      this.feed(m, { kind: 'main', from: 'you', to: null, text: `merged into ${main} at ${r.commit.slice(0, 8)}`, status: 'ok' })
    }
    // Which integrations are in main is read from git (a partial merge can leave later ones out).
    for (const x of this.missions.values()) {
      if (x.repoPath !== repo) continue
      for (const e of x.integrations) e.inMain = await this.git.isOnBranch(repo, e.commit, main).catch(() => false)
    }
    // Missions stacked on a branch that is about to be deleted: its content is in main now.
    const gone = new Set(done.map((x) => x.branch))
    for (const x of this.missions.values()) if (gone.has(x.baseBranch) && !x.mergedToMain) x.baseBranch = missionGit.OrcBranch
    const kept: string[] = []
    for (const m of done) {
      const k = await this.endMerged(m)
      kept.push(...k.map((x) => `${m.name}/${x.name} on ${x.branch}`))
    }
    // Clear out every mission in this repo whose work is now in main (the record notes were written above).
    let cleared = 0
    for (const x of [...this.missions.values()]) {
      if (x.repoPath === repo && x.mergedToMain && x.state === 'stopped' && this.removeMission(x.id)) cleared++
    }
    const keptNote = kept.length ? ` Kept (not merged): ${kept.join(', ')}.` : ''
    const clearedNote = cleared ? ` Cleared ${cleared} merged mission${cleared === 1 ? '' : 's'}.` : ''
    return { ok: true, cleared, message: `Merged ${missionGit.OrcBranch} into ${main} at ${r.commit.slice(0, 8)}.${keptNote}${clearedNote}` }
  }

  /** The work is in main: end the sessions, then remove merged workers' worktrees and branches and
   *  the mission's own. Returns the workers kept (not merged). */
  private async endMerged(mission: Mission): Promise<Agent[]> {
    this.stopMission(mission.id)
    const workers = [...mission.agents.values()].filter((x) => x.role === 'worker' && x.branch)
    const merged = workers.filter((x) => x.merge === 'merged' && mission.merged.includes(x.name))
    const kept = workers.filter((x) => !merged.includes(x))
    await this.git.cleanupMission(mission.repoPath, this.refOf(mission), merged.map((x) => ({ path: x.cwd, branch: x.branch! })))
    if (kept.length) this.orcNote(mission, `not merged, worktrees kept: ${kept.map((x) => x.name).join(', ')}`)
    return kept
  }

  /** The coordinator shuts down a worker whose job is finished. Only
   *  once its work is merged or there was nothing to merge: before that, The ORC may still need
   *  to reach it (a conflict to resolve, a diff sent back). The agent becomes "exited", so a
   *  restart doesn't resume it and nothing is typed into its dead terminal. Worktree and branch
   *  stay (Merge to main cleans them up). */
  stopAgent(callerTerminal: string, rawName: string, reason: string | null): string {
    const caller = this.byTerminal.get(callerTerminal)
    if (!caller) throw new Error('unknown caller')
    const mission = this.missions.get(caller.missionId)!
    const given = rawName.trim()
    const name = given.startsWith(`${mission.name}/`) ? given.slice(mission.name.length + 1) : given
    const a = mission.agents.get(name)
    if (!a || a.role !== 'worker') return `There is no worker named "${name}" in this mission.`
    if (a === caller) return 'You cannot stop yourself. Call report_done when your task is finished.'
    if (caller.role !== 'coordinator') return 'Only the coordinator stops workers.'
    if (a.status === 'exited') return `"${name}" is already stopped.`
    if (!a.doneSummary) return `"${name}" has not reported done yet. Wait for its report, or message it; only finished workers can be stopped.`
    if (a.merge !== 'merged' && a.merge !== 'nothing') {
      const why =
        a.merge === 'conflict' ? 'its work conflicts with merged work and it is resolving that'
          : 'The ORC is still committing and merging its work'
      return `Not stopped: ${why}. Try again once its work is merged.`
    }
    this.endAgent(mission, a, caller.name, reason?.trim() ? `shut down: ${oneLine(reason)}` : 'shut down: job finished')
    return `Stopped "${a.sessionName}". Its worktree and branch are kept; it can no longer be messaged.`
  }

  /** The human pressed Stop on a worker's card. Unlike stop_agent this works at any point (the
   *  human decides); unfinished changes stay uncommitted in its worktree. Its parent is told so
   *  it stops messaging it. Throws with the reason when refused (the UI shows it). */
  stopWorker(missionId: string, name: string): void {
    const mission = this.missions.get(missionId)
    const a = mission?.agents.get(name)
    if (mission && a?.role === 'qa') {
      // A QA session: its run ends without a verdict.
      if (!a.shutDown && a.status !== 'exited') this.qaAbort(mission, a, 'stopped by you')
      return
    }
    if (!mission || !a || a.role !== 'worker') throw new Error(`no worker named "${name}"`)
    if (mission.state !== 'running') throw new Error('this mission is stopped')
    if (a.status === 'exited') return
    const finished = !!a.doneSummary && (a.merge === 'merged' || a.merge === 'nothing')
    this.endAgent(mission, a, 'you', finished ? 'shut down: job finished' : 'shut down before its work was merged')
    const parent = a.parent ? mission.agents.get(a.parent) : null
    if (parent && parent.status !== 'exited') {
      // Queued, not typed: it reaches the parent on its next turn or tool call without starting one.
      parent.notes.push(`[The ORC] The human stopped your worker "${a.sessionName}". Its session has ended; do not message it.${finished ? '' : ' Its unfinished work was not merged.'}`)
    }
  }

  /** Ends an agent's session for good. Exited before the kill: terminalExited and SessionEnd
   *  leave it alone, restore() doesn't resume it and deliver() types nothing into it. */
  private endAgent(mission: Mission, a: Agent, by: string, text: string): void {
    a.status = 'exited'
    a.shutDown = true
    a.activity = `shut down by ${by}`
    a.inTurn = false
    a.waitingOn = null
    a.question = null
    a.notes = []
    // Its token stops working: no late hook or MCP call (report_done) acts as it.
    if (a.token) this.byToken.delete(a.token)
    this.terminals.kill(a.terminalId)
    this.feed(mission, { kind: 'stopped', from: by, to: a.name, text })
  }

  /** The X on an exited worker's or merge agent's card: removes it from the cards and tree. Its
   *  report, merge state, worktree and branch are kept. Throws with the reason when refused. */
  dismissAgent(missionId: string, name: string): void {
    const mission = this.missions.get(missionId)
    const a = mission?.agents.get(name)
    if (!mission || !a || a.role === 'coordinator') throw new Error(`no worker or merge agent named "${name}"`)
    if (a.status !== 'exited') throw new Error(`${name} is still running. Stop it first.`)
    if (a.dismissed) return
    a.dismissed = true
    this.emit()
  }

  askHuman(callerTerminal: string, question: string, options?: string[], scopeChange?: boolean): void {
    const a = this.byTerminal.get(callerTerminal)
    this.update(callerTerminal, { status: 'needs-you', activity: scopeChange ? 'asked you to approve a scope change' : 'asked you a question', question, questionOptions: options?.length ? options : null, waitingOn: 'question', pendingQuestion: question, pendingScope: scopeChange === true })
    if (a) this.feed(this.missions.get(a.missionId)!, { kind: 'question', from: a.name, to: 'you', text: oneLine(`${scopeChange ? '[scope change] ' : ''}${question}`) })
  }

  /** Applies one hook event. Returns the hook's stdout: JSON carrying queued notes as
   *  additionalContext (PreToolUse and UserPromptSubmit accept it), or null for nothing. */
  hookEvent(callerTerminal: string, e: HookEvent): string | null {
    const agent = this.byTerminal.get(callerTerminal)
    // A hook already in flight when the agent was shut down must not bring its status back.
    if (!agent || agent.shutDown) return null
    // The session's status line (plan usage): returns the text it shows, nothing else changes.
    if (e.hook_event_name === 'OrcStatusLine') return this.statusLine((e as unknown as { status?: unknown }).status)
    const mission = this.missions.get(agent.missionId)!
    // Read-only missions: Edit/Write/NotebookEdit and shell writes are allowed only inside the report folder.
    if (e.hook_event_name === 'PreToolUse' && mission.readOnly) {
      const why = checkReadOnlyTool(e.tool_name, e.tool_input, agent.cwd, mission.reportPath)
      if (why) {
        this.feed(mission, { kind: 'orc', from: 'orc', to: agent.name, text: `blocked (read-only mission): ${describeTool(e.tool_name, e.tool_input)}`, status: 'failed' })
        return denyReply(why)
      }
    }
    agent.lastActivityAt = Date.now()
    if (!agent.tally && typeof e.transcript_path === 'string') agent.tally = new TranscriptTally(e.transcript_path)
    const done = agent.status === 'done'
    const asking = agent.waitingOn === 'question'
    // A coordinator's subagents fire its hooks too (agent_id set). After the coordinator's own turn
    // ended they are not a turn of it: they must neither flip it back to working nor mark it in a turn.
    const fromSubagent = typeof e.agent_id === 'string' && e.agent_id !== ''
    const subOnly = fromSubagent && !agent.inTurn && (e.hook_event_name === 'PreToolUse' || e.hook_event_name === 'PostToolUse')
    if (subOnly) return null
    if (e.hook_event_name === 'UserPromptSubmit' || e.hook_event_name === 'PreToolUse') agent.inTurn = true
    if (e.hook_event_name === 'Stop' || e.hook_event_name === 'SessionEnd') agent.inTurn = false
    if (e.hook_event_name === 'SessionEnd') agent.subagents = 0
    switch (e.hook_event_name) {
      case 'SessionStart':
        if (agent.status === 'starting') this.update(callerTerminal, { status: 'idle', activity: 'ready' })
        break
      case 'UserPromptSubmit': {
        // A new turn: a cross-session message from another agent, the worker's or merge agent's launch task,
        // or the human typing.
        const cross = parseCrossSession(e.prompt)
        const fromName = cross ? this.agentNameFor(mission, cross.from) : null
        const isLaunch = agent.role !== 'coordinator' && (e.prompt ?? '').trim() === agent.task.trim()
        const fromOrc = (e.prompt ?? '').startsWith('[The ORC]')
        const system = isSystemPrompt(e.prompt)
        const human = !cross && !isLaunch && !fromOrc && !system
        if (human && agent.role === 'coordinator' && !mission.brief) mission.brief = e.prompt ?? null
        if (human) agent.lastHumanAt = Date.now()
        if (human && agent.pendingQuestion) {
          this.record(mission, `Question from ${agent.name}`, `Q: ${agent.pendingQuestion}\n\nA: ${(e.prompt ?? '').trim()}`)
          if (agent.pendingScope) {
            const ap: ScopeApproval = { question: agent.pendingQuestion, answer: (e.prompt ?? '').trim(), at: Date.now(), agent: agent.name }
            mission.approvals.push(ap)
            this.record(mission, 'Approvals / scope sign-offs', `Asked by ${agent.name}: ${ap.question}\n\nHuman's answer (${new Date(ap.at).toISOString()}): ${ap.answer}`)
            agent.pendingScope = false
          }
          agent.pendingQuestion = null
        }
        const taskDone = (e.prompt ?? '').trim().startsWith('<task-notification')
        // A reported worker given new work (the coordinator's message or the human) is reopened:
        // not done, not merged, and it must call report_done again.
        const reopen = agent.role === 'worker' && !!agent.doneSummary && !agent.mergerFor && agent.merge !== 'conflict' && (!!cross || human) && !taskDone
        if (reopen) {
          agent.doneSummary = null
          agent.merge = null
        }
        this.update(callerTerminal, {
          status: 'working',
          activity: cross ? `message from ${fromName}` : taskDone ? 'subagent finished' : 'thinking',
          question: null,
          waitingOn: null,
          ...(cross ? { lastInstructionBy: fromName ?? 'coordinator', lastInstructionAt: Date.now() } : {}),
          ...(human ? { lastInstructionBy: 'you' as const, lastInstructionAt: Date.now() } : {})
        })
        if (cross) this.feed(mission, { kind: 'delivered', from: fromName!, to: agent.name, text: oneLine(cross.body) })
        // Paused: a turn the human didn't start (an agent's message) is interrupted at once.
        if (mission.paused && (cross || fromOrc)) this.terminals.write(callerTerminal, '\x1b')
        if (human && agent.role === 'worker') this.humanSteered(mission, agent, e.prompt ?? '')
        break
      }
      case 'SubagentStart':
        agent.subagents++
        // Background subagents keep the coordinator working, even after its own turn has ended.
        if (!done && !asking && agent.status !== 'exited' && agent.status !== 'needs-you') {
          this.update(callerTerminal, { status: 'working', waitingOn: null, ...(agent.inTurn ? {} : { activity: this.backgroundActivity(agent) }) })
        } else this.emit()
        break
      case 'SubagentStop':
        agent.subagents = Math.max(0, agent.subagents - 1)
        if (agent.subagents === 0 && !agent.inTurn && agent.status === 'working') {
          // Last background task finished after the turn had ended: the session is idle again.
          this.update(callerTerminal, { status: 'idle', activity: 'turn finished' })
          if (agent.notes.length) setTimeout(() => this.flushNotes(agent), 800)
        } else if (agent.status === 'working' && !agent.inTurn) this.update(callerTerminal, { activity: this.backgroundActivity(agent) })
        else this.emit()
        break
      case 'PreToolUse':
      case 'PostToolUse':
        // A tool running means any permission prompt was answered yes.
        this.update(callerTerminal, {
          ...(done || asking ? {} : { status: 'working' as const, waitingOn: null }),
          activity: describeTool(e.tool_name, e.tool_input)
        })
        if (e.hook_event_name === 'PostToolUse' && e.tool_name === 'SendMessage') this.messageSent(mission, agent, e)
        break
      case 'Notification':
        // Claude Code also notifies when a session has merely sat idle waiting for input
        // (notification_type "idle_prompt"); that is not "needs you". Permission prompts are
        // notification_type "permission_prompt", sent ~6 s after the prompt appears.
        if (e.notification_type === 'idle_prompt' || /waiting for your input/i.test(e.message ?? '')) break
        // Even a "done" agent can be at a permission prompt (it kept working after reporting).
        if (!asking && (!done || e.notification_type === 'permission_prompt')) {
          this.update(callerTerminal, { status: 'needs-you', activity: e.message ?? 'needs you', waitingOn: 'permission' })
        }
        break
      case 'Stop':
        if (agent.subagents > 0) {
          // Its turn ended while background subagents keep working: still working, not idle.
          if (!asking) this.update(callerTerminal, { status: 'working', activity: this.backgroundActivity(agent), waitingOn: null })
        } else if (!done && !asking) {
          // A worker that has reported (and isn't in conflict) goes back to done, not idle.
          const back = settledStatus(agent)
          this.update(callerTerminal, { status: back, activity: back === 'done' ? 'reported done' : 'turn finished', waitingOn: null })
        }
        // A worker that kept working after report_done: commit and merge what it did since.
        if (agent.subagents === 0 && agent.role === 'worker' && agent.doneSummary && (agent.merge === 'merged' || agent.merge === 'nothing') && !agent.mergerFor) {
          const summary = agent.doneSummary
          this.gitWork = this.gitWork.then(() => this.afterDone(mission, agent, summary)).catch((err) => this.orcNote(mission, `git error after ${agent.name}'s follow-up work: ${String(err)}`))
        }
        // Notes queued while it was busy would otherwise wait for a hook that never comes.
        if (agent.notes.length) setTimeout(() => this.flushNotes(agent), 800)
        break
      case 'SessionEnd':
        if (!done) this.update(callerTerminal, { status: 'exited', waitingOn: null })
        break
    }
    // A coordinator's subagents fire its hooks too (with agent_id set). Notes are for the coordinator
    // itself, so they wait for one of its own tool calls rather than landing in a subagent's context.
    if ((e.hook_event_name === 'PreToolUse' || e.hook_event_name === 'UserPromptSubmit') && agent.notes.length && !fromSubagent) {
      const additionalContext = agent.notes.splice(0).join('\n')
      return JSON.stringify({ hookSpecificOutput: { hookEventName: e.hook_event_name, additionalContext } })
    }
    return null
  }

  /** The activity line while background subagents run after the turn ended. */
  private backgroundActivity(a: Agent): string {
    return `waiting on ${a.subagents} background task${a.subagents > 1 ? 's' : ''}`
  }

  /** Backup status from `claude agents --json` (interactive sessions: busy | idle | waiting).
   *  Hooks miss some transitions: pressing Esc on a permission prompt interrupts the turn and
   *  fires no hook at all. A session reported idle on two polls in a row while we think it is
   *  working or at a permission prompt is idle, unless background subagents still run. */
  reconcile(states: Map<string, string>): void {
    for (const agent of this.byTerminal.values()) {
      // Stale-counter recovery: a missed SubagentStop leaves `subagents` > 0 forever. Running
      // subagents fire hooks constantly (each bumps lastActivityAt), so a long silence means they are gone.
      if (agent.status === 'working' && agent.subagents > 0 && !agent.inTurn && Date.now() - agent.lastActivityAt > WAITING_STALE_MS) {
        agent.subagents = 0
        this.update(agent.terminalId, { status: 'idle', activity: 'turn finished' })
        if (agent.notes.length) setTimeout(() => this.flushNotes(agent), 800)
        continue
      }
      // An interrupted turn fires no Stop: whatever the status, idle twice means the turn is over.
      if (agent.inTurn && states.get(agent.sessionId) === 'idle') {
        agent.turnIdlePolls = (agent.turnIdlePolls ?? 0) + 1
        if (agent.turnIdlePolls >= 2) {
          agent.inTurn = false
          agent.turnIdlePolls = 0
          if (agent.notes.length) setTimeout(() => this.flushNotes(agent), 800)
        }
      } else agent.turnIdlePolls = 0
      // "waiting" = at a permission prompt; it shows up here before the Notification hook does.
      if (states.get(agent.sessionId) === 'waiting' && (agent.status === 'working' || agent.status === 'done')) {
        this.update(agent.terminalId, { status: 'needs-you', activity: 'needs your permission', waitingOn: 'permission' })
        continue
      }
      const live = agent.status === 'working' || agent.waitingOn === 'permission'
      if (!live || agent.subagents > 0 || states.get(agent.sessionId) !== 'idle') {
        agent.idlePolls = 0
        continue
      }
      if (++agent.idlePolls >= 2) {
        agent.idlePolls = 0
        // Esc fires no Stop: the turn is over, so queued notes can go now.
        agent.inTurn = false
        if (agent.notes.length) setTimeout(() => this.flushNotes(agent), 800)
        this.update(agent.terminalId, {
          status: 'idle',
          activity: agent.waitingOn === 'permission' ? 'permission prompt dismissed' : 'interrupted',
          waitingOn: null
        })
      }
    }
  }

  /** Session ids worth polling for (live and not finished). */
  liveSessionIds(): string[] {
    return [...this.byTerminal.values()]
      .filter((a) => a.status === 'working' || a.status === 'needs-you')
      .map((a) => a.sessionId)
  }

  /** Re-reads every live session's transcript and updates token counts. */
  async refreshTokens(): Promise<void> {
    let changed = false
    for (const a of this.byTerminal.values()) {
      if (!a.tally || a.status === 'exited') continue
      const c = await a.tally.update()
      if (c.tokens !== a.tokens || c.contextTokens !== a.contextTokens) {
        a.tokens = c.tokens
        a.contextTokens = c.contextTokens
        changed = true
      }
    }
    if (changed) this.emit()
  }

  // Terminal side -----------------------------------------------------------

  /** Enter typed in a terminal: the human gave an instruction. */
  noteHumanInput(terminalId: string, data: string): void {
    if (data.includes('\r')) {
      const a = this.byTerminal.get(terminalId)
      if (a) a.lastActivityAt = a.lastHumanAt = Date.now()
      this.update(terminalId, { lastInstructionBy: 'you', lastInstructionAt: Date.now() })
    }
  }

  terminalExited(terminalId: string, exitCode = 0): void {
    const a = this.byTerminal.get(terminalId)
    if (!a || a.status === 'done') return
    // Exiting before Claude Code ever said hello: it failed to start (not on PATH, bad flag,
    // untrusted folder, …). Its terminal shows why; say so on the card.
    const failedToStart = a.status === 'starting'
    const mission0 = this.missions.get(a.missionId)
    // A crash = a non-zero exit nobody asked for: not already ended (Stop, mission stop)
    // and not after report_done (returned above).
    const crashed = exitCode !== 0 && a.status !== 'exited' && !a.shutDown && mission0?.state === 'running'
    this.update(terminalId, {
      exitKind: crashed ? 'crashed' : 'clean',
      exitCode: crashed ? exitCode : null,
      status: 'exited',
      activity: failedToStart ? `claude exited before starting (code ${exitCode}): see its terminal` : a.activity,
      inTurn: false
    })
    if (a.role === 'qa' && !a.shutDown) this.qaAbort(this.missions.get(a.missionId)!, a, 'the QA session exited without a verdict')
    if (a.mergerFor && !a.shutDown) {
      const mission = this.missions.get(a.missionId)!
      this.gitWork = this.gitWork.then(() => this.mergerFailed(mission, a, 'exited before finishing')).catch((err) => this.orcNote(mission, `merge error: ${String(err)}`))
    }
    if (failedToStart) this.orcNote(this.missions.get(a.missionId)!, `${a.name}: claude exited before starting (code ${exitCode}). Its terminal shows the reason.`)
  }

  shutdown(): void {
    this.terminals.killAll()
  }

  // Internals ---------------------------------------------------------------

  /** The mission's git handles, as the git layer takes them. */
  private refOf(m: Mission): missionGit.MissionRef {
    return { name: m.name, branch: m.branch, path: m.worktree }
  }

  private async afterDone(mission: Mission, a: Agent, summary: string): Promise<void> {
    if (!a.branch || mission.mergedToMain) return
    // A conflict hand-back is only finished when the markers are gone.
    if (a.merge === 'conflict') {
      const left = missionGit.markersLeft(a.cwd, a.conflictFiles)
      if (left.length) {
        this.deliver(a, `[The ORC] Conflict markers are still in ${left.join(', ')}. Resolve them, then call report_done again.`)
        return
      }
    }
    const title = oneLine(summary.split('\n')[0], 72)
    const sha = await this.git.commitAll(mission.repoPath, a.cwd, `${a.name}: ${title}\n\n${summary}\n\nMission: ${mission.name}\nORC-Agent: ${a.sessionName}`)
    if (sha) this.feed(mission, { kind: 'commit', from: 'orc', to: a.name, text: `committed ${sha.slice(0, 8)} on ${a.branch}` })
    if (!sha && a.merge !== 'conflict' && !(await this.hasUnmergedCommits(mission, a))) {
      a.merge = mission.merged.includes(a.name) ? 'merged' : 'nothing'
      this.emit()
        return
    }
    a.merge = 'committed'
    await this.routeCommitted(mission, a)
  }

  /** What happens to committed work: held while paused, else merged into the mission branch. */
  private async routeCommitted(mission: Mission, a: Agent): Promise<void> {
    if (mission.paused) {
      if (!mission.held.includes(a.name)) mission.held.push(a.name)
      this.feed(mission, { kind: 'orc', from: 'orc', to: a.name, text: 'merge held: mission paused' })
      return
    }
    await this.mergeWorker(mission, a)
  }

  private async hasUnmergedCommits(mission: Mission, a: Agent): Promise<boolean> {
    const r = await missionGit.git(mission.repoPath, ['rev-list', '--count', `${mission.branch}..${a.branch}`], { allowFail: true })
    if (r.code !== 0) return (await missionGit.git(mission.repoPath, ['rev-list', '--count', `${mission.baseBranch}..${a.branch}`], { allowFail: true })).stdout !== '0'
    return r.stdout !== '0'
  }

  /** Conflicted merges per mission (by worker) that a merge agent is resolving, each in its own
   *  merge worktree, so several run in parallel and none holds the integration worktree. A merge
   *  whose conflicting files overlap an active one waits in that one's `queue` and is retried
   *  once it lands. Not persisted: a restart leaves stale merge worktrees, replaced the next
   *  time that worker conflicts. */
  private mergers = new Map<string, Map<string, MergerState>>()
  /** Off: a conflict goes straight back to the worker (unit tests of that path). */
  useMergeAgent = true

  private mergerFor(missionId: string, agentName: string): MergerState | undefined {
    for (const st of this.mergers.get(missionId)?.values() ?? []) if (st.agent === agentName) return st
    return undefined
  }

  private dropMerger(missionId: string, worker: string): void {
    const m = this.mergers.get(missionId)
    m?.delete(worker)
    if (m?.size === 0) this.mergers.delete(missionId)
  }

  private async mergeWorker(mission: Mission, a: Agent, tries = 0): Promise<void> {
    const active = this.mergers.get(mission.id)
    if (active?.has(a.name)) return
    for (const st of active?.values() ?? []) if (st.queue.includes(a.name)) return
    await this.git.ensureMissionWorktree(mission.repoPath, this.refOf(mission), mission.baseBranch)
    const integration = mission.branch
    // After repeated races with other landing merges, stop retrying and hand it back.
    const keep = this.useMergeAgent && !a.shutDown && mission.state === 'running' && tries < 3
    const r = await this.git.mergeIntoMission(mission.repoPath, this.refOf(mission), a.branch!, `Merge ${a.name} into ${integration}`)
    if (r.kind === 'conflict') {
      if (keep) {
        const blocker = [...(this.mergers.get(mission.id)?.values() ?? [])].find((st) => st.files.some((f) => r.files.includes(f)))
        if (blocker) {
          blocker.queue.push(a.name)
          this.feed(mission, { kind: 'orc', from: 'orc', to: a.name, text: `merge waits: a conflict in ${blocker.files.join(', ')} is being resolved first` })
          return
        }
        if (await this.startMerger(mission, a, r.files, tries)) return
      }
      await this.conflictFallback(mission, a, r.files)
      return
    }
    await this.mergedInto(mission, a, r.kind === 'merged' ? r.commit : null)
  }

  /** The old behavior: the worker resolves it in its own worktree, or the human is told. */
  private async conflictFallback(mission: Mission, a: Agent, files: string[]): Promise<void> {
    const integration = mission.branch
    const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
    a.merge = 'conflict'
    a.conflictFiles = files
    if (a.shutDown) {
      // Its session is gone, so nobody can resolve it in its worktree: leave the worktree alone
      // (the merge was aborted) and hand the conflict to the coordinator and the human.
      this.feed(mission, { kind: 'conflict', from: a.name, to: 'you', text: `conflicts with ${integration} in ${files.join(', ')}; ${a.name} is stopped, so it was not merged`, status: 'failed' })
      if (coord) this.deliver(coord, `[The ORC] ${a.name}'s work conflicts with already-merged work in ${files.join(', ')}, and ${a.name} was stopped, so it was not merged. Tell the human; a new worker can redo that part.`)
      this.emit()
      return
    }
    this.feed(mission, { kind: 'conflict', from: a.name, to: 'coordinator', text: `conflicts with ${integration} in ${files.join(', ')}`, status: 'failed' })
    // Leave the conflict in the worker's own worktree for it to resolve; its next
    // report_done commits the resolution and the merge is retried.
    await this.git.prepareConflict(mission.repoPath, a.cwd, integration)
    this.deliver(a, `[The ORC] Your branch conflicts with work already merged (${files.join(', ')}). The conflict markers are now in your worktree. Edit the files to resolve them so both changes survive. Run no git commands (The ORC stages and commits), then call report_done again.`)
    if (coord) this.deliver(coord, `[The ORC] ${a.name}'s work conflicts with already-merged work in ${files.join(', ')}. ${a.name} has been asked to resolve it; step in if it needs direction.`)
    // Its work is not done any more: it has a conflict to resolve. Without this, "done" is
    // sticky and a permission prompt during the resolution never shows as needs-you.
    a.status = 'working'
    a.activity = 'resolving a conflict'
    this.emit()
  }

  /** Starts a merge agent in the worker's own merge worktree, which holds the conflicted merge.
   *  Returns true when the merge is handled (agent started, or it merged cleanly after all);
   *  false when it could not start (the caller falls back). */
  private async startMerger(mission: Mission, a: Agent, files: string[], tries: number): Promise<boolean> {
    let name = slug(`merge-${a.name}`)
    for (let i = 2; mission.agents.has(name); i++) name = slug(`merge-${a.name}-${i}`)
    const st: MergerState = { worker: a.name, agent: name, files, attempts: 0, queue: [], tries }
    if (!this.mergers.has(mission.id)) this.mergers.set(mission.id, new Map())
    this.mergers.get(mission.id)!.set(a.name, st)
    const integration = mission.branch
    try {
      const cm = await this.git.startConflictMerge(mission.repoPath, this.refOf(mission), a.name, a.branch!, `Merge ${a.name} into ${integration}`)
      if (cm.kind === 'clean') {
        // Another merge landed in between and the conflict is gone: just land it.
        this.dropMerger(mission.id, a.name)
        const done = await this.git.landMerge(mission.repoPath, this.refOf(mission), a.name, `Merge ${a.name} into ${integration}`)
        if (done.kind === 'merged') await this.mergedInto(mission, a, done.commit)
        else {
          await this.git.discardMerge(mission.repoPath, mission.name, a.name)
          await this.mergeWorker(mission, a, tries + 1)
        }
        await this.drainMerges(mission, st.queue)
        return true
      }
      st.files = cm.files
      const sessionName = `${mission.name}/${name}`
      const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
      const task = `Resolve the merge conflict from merging ${a.name} into ${integration}: ${cm.files.join(', ')}`
      this.launch(mission, {
        name,
        sessionName,
        role: 'merger',
        parent: coord?.name ?? null,
        task,
        cwd: cm.path,
        branch: null,
        systemPrompt: mergerPrompt(mission.name, sessionName, coord?.sessionName ?? `${mission.name}/coordinator`, a.name, cm.files, this.roOf(mission)),
        firstPrompt: task
      })
      mission.agents.get(name)!.mergerFor = a.name
      a.merge = 'conflict'
      a.conflictFiles = cm.files
      this.feed(mission, { kind: 'conflict', from: 'orc', to: name, text: `resolving conflict in ${cm.files.join(', ')} (${a.name} into ${integration})` })
      this.emit()
      return true
    } catch (err) {
      this.dropMerger(mission.id, a.name)
      await this.git.discardMerge(mission.repoPath, mission.name, a.name).catch((e) => this.orcNote(mission, `could not discard the merge worktree for ${a.name} (mission ${mission.name}): ${String((e as Error).message ?? e)}`))
      this.orcNote(mission, `could not start a merge agent:${String((err as Error).message ?? err)}`)
      return false
    }
  }

  /** A merge agent reported done (or `cannot resolve`): conclude the merge or fall back. */
  private async finishMerger(mission: Mission, m: Agent, summary: string): Promise<void> {
    const st = this.mergerFor(mission.id, m.name)
    if (!st) return
    if (st.worker === missionGit.OrcMergeKey) return this.finishOrcMerger(mission, m, st, summary)
    const w = mission.agents.get(st.worker)!
    if (/^\s*cannot resolve/i.test(summary)) return this.mergerFailed(mission, m, `reported it cannot resolve: ${oneLine(summary, 160)}`)
    const integration = mission.branch
    const r = await this.git.concludeMerge(mission.repoPath, this.refOf(mission), w.name, st.files, `Merge ${w.name} into ${integration}\n\nConflict resolved by ${m.name}: ${oneLine(summary, 200)}`)
    if (r.kind === 'markers') {
      if (++st.attempts < 3) {
        this.deliver(m, `[The ORC] Conflict markers are still in ${r.files.join(', ')}. Resolve them, then call report_done again.`)
        m.status = 'working'
        this.emit()
        return
      }
      return this.mergerFailed(mission, m, `left conflict markers in ${r.files.join(', ')}`)
    }
    this.dropMerger(mission.id, st.worker)
    this.endAgent(mission, m, 'orc', r.kind === 'moved' ? 'integration moved; redoing the merge' : 'conflict resolved')
    if (r.kind === 'moved') {
      // Another merge landed on the same code meanwhile: start over against the new tip.
      await this.git.discardMerge(mission.repoPath, mission.name, w.name)
      await this.mergeWorker(mission, w, st.tries + 1)
    } else {
      this.feed(mission, { kind: 'conflict', from: m.name, to: w.name, text: `conflict resolved in ${st.files.join(', ')}`, status: 'ok' })
      await this.mergedInto(mission, w, r.commit)
    }
    await this.drainMerges(mission, st.queue)
  }

  /** The merge agent failed: drop its merge worktree and use the old hand-back. */
  private async mergerFailed(mission: Mission, m: Agent, why: string): Promise<void> {
    const st = this.mergerFor(mission.id, m.name)
    if (!st) return
    if (st.worker === missionGit.OrcMergeKey) return this.orcMergerFailed(mission, m, st, why)
    this.dropMerger(mission.id, st.worker)
    await this.git.discardMerge(mission.repoPath, mission.name, st.worker)
    if (mission.state === 'stopped') return
    if (!m.shutDown) this.endAgent(mission, m, 'orc', `merge agent failed: ${oneLine(why, 120)}`)
    this.feed(mission, { kind: 'conflict', from: m.name, to: 'you', text: `merge agent ${why}; falling back to ${st.worker}`, status: 'failed' })
    await this.conflictFallback(mission, mission.agents.get(st.worker)!, st.files)
    await this.drainMerges(mission, st.queue)
  }

  private async drainMerges(mission: Mission, queue: string[]): Promise<void> {
    for (const n of queue) {
      const w = mission.agents.get(n)
      if (w?.branch && w.merge !== 'merged') await this.mergeWorker(mission, w)
    }
  }

  private async mergedInto(mission: Mission, a: Agent, commit: string | null): Promise<void> {
    a.merge = 'merged'
    a.conflictFiles = []
    if (!mission.merged.includes(a.name)) mission.merged.push(a.name)
    if (commit) {
      mission.integrationCommit = commit
      this.feed(mission, { kind: 'merge', from: a.name, to: null, text: `merged into ${mission.branch}`, status: 'ok' })
      const gate = this.gateCommandFor(mission.repoPath)
      if (gate) await this.runGate(mission.id, gate)
    }
    this.emit()
  }

  /** A space's mission-records folder, or null (off: unit tests). index.ts wires this to Spaces. */
  recordsDirFor: (repo: string) => string | null = () => null

  /** Earlier missions' record notes in this space, for the coordinator to read. */
  private pastRecordsFor(m: Mission): string[] {
    const dir = this.recordsDirFor(m.repoPath)
    return dir ? pastRecords(dir, recordPath(dir, m.name, m.createdAt)) : []
  }

  /** Appends to the mission's record note when the space has a records folder. Never throws. */
  private record(m: Mission, heading: string, body: string): void {
    const dir = this.recordsDirFor(m.repoPath)
    if (!dir) return
    try {
      if (!m.recorded) {
        m.recorded = true
        appendRecord(dir, m, 'Brief', m.brief ?? '(not recorded)')
      }
      appendRecord(dir, m, heading, body)
    } catch (err) {
      this.orcNote(m, `could not write the mission record: ${String(err)}`)
    }
  }

  /** Most live agents per space. index.ts wires this to Spaces. */
  liveLimitFor: (repo: string) => number = () => 6

  /** Live = its process is running and it isn't done or exited. */
  liveIn(repo: string): number {
    let n = 0
    for (const m of this.missions.values()) {
      if (m.repoPath !== repo || m.state !== 'running') continue
      for (const a of m.agents.values()) if (a.status !== 'done' && a.status !== 'exited' && this.terminals.isRunning(a.terminalId)) n++
    }
    return n
  }

  /** HUMAN ONLY (IPC, never an MCP tool): switch a mission between read-only and implementation. Needs an
   *  explicit `confirmation.confirmed === true`. The hook layer (Edit/Write/NotebookEdit, shell redirects) follows
   *  at once; the static deny rules (rm, mv, cp, sed -i, dotnet ef...) are fixed per session at launch, so they stay
   *  on sessions already running until those are restarted (Stop + Restart, or an app restart). New workers and
   *  every relaunch use the new settings. */
  setReadOnly(missionId: string, readOnly: boolean, confirmation: { confirmed: boolean; reason?: string }): { ok: boolean; message: string } {
    const m = this.missions.get(missionId)
    if (!m) return { ok: false, message: 'no such mission' }
    if (confirmation?.confirmed !== true) return { ok: false, message: 'Refused: switching a mission\'s read-only mode needs the human\'s explicit confirmation.' }
    if (m.readOnly === readOnly) return { ok: true, message: `Already ${readOnly ? 'read-only' : 'in implementation mode'}.` }
    m.readOnly = readOnly
    const why = confirmation.reason?.trim()
    this.record(m, readOnly ? 'Switched to read-only' : 'Switched to implementation (read-only lifted)', `By the human at ${new Date().toISOString()}.${why ? `\n\nReason: ${why}` : ''}`)
    this.feed(m, { kind: 'orc', from: 'you', to: 'coordinator', text: readOnly ? 'switched the mission to READ-ONLY' : `lifted read-only: the mission may now change code${why ? ` (${oneLine(why)})` : ''}`, status: readOnly ? 'ok' : 'failed' })
    void this.applyReadOnlyCheck(m).catch((err) => this.orcNote(m, `read-only check error: ${String(err)}`))
    this.deliverToCoordinator(m, readOnly
      ? `[The ORC] The human switched this mission to READ-ONLY: no code changes; write only under ${m.reportPath}.`
      : `[The ORC] The human lifted READ-ONLY: the mission may now implement changes. ${why ? `Their note: ${why}. ` : ''}New workers start with normal permissions; sessions already running may still have rm/mv/cp/sed -i/dotnet ef denied until restarted.`)
    this.emit()
    return { ok: true, message: readOnly ? 'Mission is now read-only.' : 'Read-only lifted. Running sessions keep the shell deny rules until restarted; new workers are unrestricted.' }
  }

  /** Pause: every agent mid-turn gets Esc; spawns, merges and deliveries are held. The human can still
   *  type to any agent. */
  pauseMission(id: string): void {
    const m = this.missions.get(id)
    if (!m || m.paused || m.state !== 'running') return
    m.paused = true
    for (const a of m.agents.values()) if (a.inTurn) this.terminals.write(a.terminalId, '\x1b')
    this.feed(m, { kind: 'orc', from: 'you', to: null, text: 'mission paused: agents interrupted; spawns, merges and messages from The ORC are held' })
  }

  resumeMission(id: string): void {
    const m = this.missions.get(id)
    if (!m || !m.paused) return
    m.paused = false
    this.feed(m, { kind: 'orc', from: 'you', to: null, text: `mission resumed${m.held.length ? `; merging held work: ${m.held.join(', ')}` : ''}`, status: 'ok' })
    for (const name of m.held.splice(0)) {
      const a = m.agents.get(name)
      if (a) this.gitWork = this.gitWork.then(() => this.routeCommitted(m, a)).catch((err) => this.orcNote(m, `merge error: ${String(err)}`))
    }
    for (const a of m.agents.values()) this.flushNotes(a)
  }

  /** The read-only settings a session of this mission is launched with, or null. */
  private roOf(m: Mission): { reportPath: string } | null {
    return m.readOnly ? { reportPath: m.reportPath } : null
  }

  /** Where a space's gate command comes from. index.ts wires this to Spaces. */
  gateCommandFor: (repo: string) => string | null = () => null
  /** Whether verified queue missions in this repo integrate on their own. Wired to the space setting. */
  autoIntegrateFor: (repo: string) => boolean = () => true
  briefPreambleFor: (repo: string) => string = () => ''

  /** Prepends the space's preamble (if any) under a short heading; empty preamble leaves text unchanged. */
  private withPreamble(repo: string, text: string): string {
    const p = this.briefPreambleFor(repo).trim()
    return p ? `Space notes:\n${p}\n\n${text}` : text
  }

  /** Sends a note to a mission's running coordinator (global rules decisions). False when there is none. */
  messageCoordinator(missionId: string, text: string): boolean {
    const mission = this.missions.get(missionId)
    const coord = mission && [...mission.agents.values()].find((x) => x.role === 'coordinator' && x.status !== 'exited')
    if (!coord) return false
    this.deliver(coord, text)
    return true
  }

  private deliverToCoordinator(mission: Mission, text: string): void {
    const coord = [...mission.agents.values()].find((x) => x.role === 'coordinator')
    if (coord) this.deliver(coord, text)
  }

  /** Whether text can be typed into a session now: it is idle, done, or its own turn ended while
   *  background subagents still run (Claude Code takes the input between them). */
  private canType(a: Agent): boolean {
    return a.status === 'idle' || a.status === 'done' || (a.status === 'working' && a.subagents > 0)
  }

  /** Gets text to an agent: typed into its terminal when it is idle (Claude Code has no way to
   *  message a session from outside), otherwise attached to its next hook. */
  deliver(a: Agent, text: string): void {
    const line = text.replace(/\s+/g, ' ')
    if (a.status === 'exited') return
    a.lastActivityAt = Date.now()
    if (!a.inTurn && !this.missions.get(a.missionId)?.paused && this.canType(a)) {
      this.terminals.write(a.terminalId, line)
      setTimeout(() => this.terminals.write(a.terminalId, '\r'), 500)
    } else {
      a.notes.push(line)
    }
  }

  /** Types queued notes into an agent that has gone idle. */
  private flushNotes(a: Agent): void {
    if (!a.notes.length || a.inTurn || this.missions.get(a.missionId)?.paused || !this.canType(a)) return
    const text = a.notes.splice(0).join(' ')
    this.terminals.write(a.terminalId, text)
    setTimeout(() => this.terminals.write(a.terminalId, '\r'), 500)
  }

  private orcNote(mission: Mission, text: string, status: 'ok' | 'failed' = 'failed'): void {
    this.feed(mission, { kind: 'orc', from: 'orc', to: null, text: oneLine(text), status })
  }

  private humanSteered(mission: Mission, worker: Agent, prompt: string): void {
    this.feed(mission, { kind: 'steer', from: 'you', to: worker.name, text: oneLine(prompt) })
    const coord = worker.parent ? mission.agents.get(worker.parent) : null
    if (coord && coord.status !== 'exited') {
      coord.notes.push(
        `[The ORC] The human typed directly to your worker "${worker.sessionName}": "${oneLine(prompt, 400)}". ` +
          'They are steering that worker themselves. Do not override or repeat their instructions to it.'
      )
    }
  }

  private messageSent(mission: Mission, sender: Agent, e: HookEvent): void {
    const input = e.tool_input ?? {}
    const res = (e.tool_response ?? {}) as { success?: boolean; message?: string; display?: string }
    const to = typeof input.to === 'string' ? this.agentNameFor(mission, input.to) : null
    const failed = res.success === false || /^not sent/i.test(res.message ?? '') || /^not sent/i.test(res.display ?? '')
    const text = typeof input.summary === 'string' ? input.summary : typeof input.message === 'string' ? input.message : ''
    this.feed(mission, {
      kind: 'message',
      from: sender.name,
      to,
      text: oneLine(failed ? `${text} — ${res.message ?? res.display ?? 'not sent'}` : text),
      status: failed ? 'failed' : 'sent'
    })
  }

  /** "mission/agent" → "agent" when it belongs to this mission; otherwise the name as given. */
  private agentNameFor(mission: Mission, sessionName: string): string {
    for (const a of mission.agents.values()) if (a.sessionName === sessionName) return a.name
    // Claude Code shows "@mission-agent" style handles too.
    for (const a of mission.agents.values()) if (sessionName === a.sessionName.replace('/', '-')) return a.name
    return sessionName
  }

  private feed(mission: Mission, entry: Omit<FeedEntry, 'id' | 'at'>): void {
    mission.feed.push({ id: ++this.feedSeq, at: Date.now(), ...entry })
    if (mission.feed.length > MaxFeed) mission.feed.splice(0, mission.feed.length - MaxFeed)
    this.emit()
  }

  private launch(
    mission: Mission,
    a: Pick<AgentView, 'name' | 'sessionName' | 'role' | 'parent' | 'task' | 'cwd' | 'branch'> & {
      systemPrompt: string
      firstPrompt?: string
    }
  ): void {
    const token = randomBytes(24).toString('hex')
    const terminalId = `${mission.id}:${a.name}`
    const agent: Agent = {
      ...a,
      status: 'starting',
      activity: 'starting',
      lastInstructionBy: a.role !== 'coordinator' ? (a.parent ?? 'coordinator') : null,
      lastInstructionAt: a.role !== 'coordinator' ? Date.now() : null,
      sessionId: randomUUID(),
      terminalId,
      question: null,
      doneSummary: null,
      tokens: 0,
      contextTokens: 0,
      startedAt: Date.now(),
      merge: null,
      conflictFiles: [],
      waitingOn: null,
      idlePolls: 0,
      tally: null,
      notes: [],
      inTurn: false,
      subagents: 0,
      pid: null,
      token,
      missionId: mission.id,
      lastActivityAt: Date.now(),
      lastHumanAt: null,
      pendingQuestion: null
    }
    delete (agent as Partial<typeof a>).systemPrompt
    delete (agent as Partial<typeof a>).firstPrompt
    mission.agents.set(a.name, agent)
    this.byTerminal.set(terminalId, agent)
    this.startSession(mission, agent, { systemPrompt: a.systemPrompt, firstPrompt: a.firstPrompt })
  }

  /** Starts (or, with `resume`, reattaches) an agent's claude in a terminal, with a fresh
   *  bearer token. Tokens are never saved: every launch gets new ones. */
  private startSession(mission: Mission, agent: Agent, o: { systemPrompt: string; firstPrompt?: string; resume?: boolean }): void {
    if (agent.token) this.byToken.delete(agent.token)
    agent.token = randomBytes(24).toString('hex')
    this.byToken.set(agent.token, agent)
    const { command, args } = this.launcher(
      claudeArgs({
        sessionName: agent.sessionName,
        sessionId: agent.sessionId,
        resume: o.resume,
        token: agent.token,
        controlPort: this.controlPort,
        permissionMode: mission.permissionMode,
        model: agent.role === 'coordinator' ? mission.models.coordinator : agent.role === 'qa' ? mission.models.qa : mission.models.worker,
        agentRole: agent.role,
        subagentModel: mission.models.subagent,
        advisorModel: mission.models.advisor,
        denyTools: mission.readOnly ? ReadOnlyDenyRules : undefined,
        ownStatusLine: ownerStatusLine(agent.cwd),
        systemPrompt: withGlobalRules(o.systemPrompt, claudeAccounts.configDirForMission(mission.id)),
        firstPrompt: o.firstPrompt,
        // The coordinator reads earlier missions' records, which live outside the repo.
        // Every session may Read the mission's screenshots (outside its worktree).
        readDirs: [
          ...(agent.role === 'coordinator' ? [this.recordsDirFor(mission.repoPath)].filter((d): d is string => !!d) : []),
          missionImagesDir(mission.repoPath, mission.name)
        ]
      })
    )
    this.terminals.start({ id: agent.terminalId, command, args, cwd: agent.cwd, env: sessionEnv(process.env, claudeAccounts.configDirForMission(mission.id)) })
    agent.pid = this.terminals.pid(agent.terminalId)
    this.emit()
  }

  private systemPromptFor(mission: Mission, a: Agent): string {
    if (a.role === 'coordinator') return this.withPreamble(mission.repoPath, coordinatorPrompt(mission.name, a.sessionName, mission.repoPath, mission.gating, this.pastRecordsFor(mission), this.roOf(mission)))
    const parent = a.parent ? mission.agents.get(a.parent) : null
    return workerPrompt(mission.name, a.sessionName, parent?.sessionName ?? `${mission.name}/coordinator`, this.roOf(mission))
  }

  // Persistence and recovery --------------------------------------------------

  /** Everything needed to bring missions back after a restart. No tokens, no live state. */
  snapshot(): SavedState {
    return {
      version: 1,
      savedAt: Date.now(),
      missions: [...this.missions.values()].map((m) => ({
        id: m.id, name: m.name, repoPath: m.repoPath, baseBranch: m.baseBranch, permissionMode: m.permissionMode,
        models: m.models, mainBranch: m.mainBranch, queueItemId: m.queueItemId, state: m.state, createdAt: m.createdAt, feed: m.feed.slice(-MaxFeed), gating: m.gating,
        split: m.split, merged: m.merged, branch: m.branch, worktree: m.worktree, integrationCommit: m.integrationCommit, review: m.review, gate: m.gate,
        verifier: m.verifier?.status === 'running' ? null : m.verifier, mergedToMain: m.mergedToMain, integrated: m.integrated, integrations: m.integrations, readyHold: m.readyHold, integrateError: m.integrateError, brief: m.brief, paused: m.paused, recorded: m.recorded, readOnly: m.readOnly, reportPath: m.reportPath, approvals: m.approvals, verifierOverrides: m.verifierOverrides, qaRuns: m.qaRuns,
        agents: [...m.agents.values()].map((a) => ({
          ...agentView(a),
          transcriptPath: a.tally?.path ?? null,
          pid: a.pid ?? null,
          notes: a.notes,
          ...(a.pendingQuestion ? { pendingQuestion: a.pendingQuestion } : {}),
          ...(a.pendingScope ? { pendingScope: true } : {})
        }))
      }))
    }
  }

  /** Brings saved missions back. The coordinator is reattached with `claude --resume` (or started
   *  fresh if it never had a turn). Older saves: workers and leads are dropped, and a mission
   *  without a worktree field keeps its integration/<name> branch. Returns what it did. */
  async restore(saved: SavedState, opts: { isOrphan: (pid: number, sessionId: string) => boolean; kill: (pid: number) => void }): Promise<string[]> {
    const log: string[] = []
    if (saved?.version !== 1) return log
    // A repo folder moved or renamed while the app was closed leaves every worktree's git links stale.
    for (const repo of new Set(saved.missions.map((m) => m.repoPath))) {
      await missionGit.repairWorktreesSerialized(repo).catch((err) => {
        log.push(`could not repair worktree links for ${repo}: ${String((err as Error).message ?? err)}`)
      })
    }
    for (const sm of saved.missions) {
      if (this.missions.has(sm.id)) continue
      const { agents: savedAgents, model: legacyModel, models, mainBranch, queueItemId, integrated, integrations, integrateError, readyHold, branch, worktree, review, merged, held: _held, readOnly, reportPath, approvals, verifierOverrides, qaRuns, ...rest } = sm
      // Saved before per-role models: keep what it ran with (one model, or Claude Code's defaults).
      const legacy = legacyModel?.trim() || null
      const roleModels = models
        ? (Object.fromEntries(ModelRoles.map((r) => [r, models[r] ?? (r === 'worker' ? (models as Record<string, string | null>).lead ?? null : r === 'qa' && !('qa' in models) ? DefaultRoleModels.qa : null)])) as RoleModels)
        : ({ ...Object.fromEntries(ModelRoles.map((r) => [r, legacy])), advisor: null } as RoleModels)
      const mission: Mission = {
        ...rest,
        models: roleModels,
        mainBranch: mainBranch ?? rest.baseBranch,
        queueItemId: queueItemId ?? null,
        branch: branch ?? missionGit.legacyIntegrationBranch(rest.name),
        worktree: worktree ?? missionGit.legacyIntegrationPath(rest.repoPath, rest.name),
        merged: merged ?? [],
        held: [],
        readOnly: readOnly === true,
        reportPath: normalizeReportPath(reportPath ?? DefaultReportPath),
        approvals: approvals ?? [],
        verifierOverrides: verifierOverrides ?? [],
        // A QA session is not resumed: a run cut off by the restart has no verdict.
        qaRuns: (qaRuns ?? []).map((r) => (r.state === 'running' ? { ...r, state: 'error' as const, summary: 'interrupted by restart', endedAt: Date.now() } : r)),
        review: review ?? null,
        integrated: integrated ?? null,
        // Saved with one integration only: it becomes the single entry.
        integrations: integrations ?? (integrated ? [migratedEntry(integrated, merged ?? [], rest.gate, rest.verifier, !!rest.mergedToMain)] : []),
        readyHold: readyHold ?? null,
        integrateError: integrateError ?? null,
        // 'waiting' entries belong to the old lead-with-subagents status, which no longer exists.
        feed: (rest.feed ?? []).filter((f) => (f.kind as string) !== 'waiting'),
        agents: new Map()
      }
      this.missions.set(mission.id, mission)
      this.feedSeq = Math.max(this.feedSeq, ...mission.feed.map((f) => f.id))
      for (const sa of savedAgents) {
        const { transcriptPath, pid, notes, pendingQuestion, pendingScope, ...view } = sa
        // A process that outlived the app and is still this agent's session: end it first.
        if (pid && opts.isOrphan(pid, sa.sessionId)) {
          opts.kill(pid)
          log.push(`${mission.name}/${sa.name}: ended orphaned process ${pid}`)
        }
        // Merge agents do not come back: their merge state was not saved (a worker's conflict is retried below).
        // Merge agents saved before the merger role had role 'worker' and no branch.
        // QA sessions do not come back either (their runs ended above).
        if (view.role === 'merger' || view.role === 'qa' || (view.role === 'worker' && !view.branch)) continue
        const merge = ((view.merge as string) === 'review' ? 'committed' : view.merge) ?? null
        const agent: Agent = {
          ...view,
          merge: merge === 'conflict' && view.role === 'worker' && !view.shutDown ? 'committed' : merge,
          conflictFiles: view.conflictFiles ?? [],
          // 'waiting' (the old lead-with-subagents status) settles as idle or done.
          status: (view.status as string) === 'waiting' ? settledStatus({ doneSummary: view.doneSummary, merge }) : view.status,
          waitingOn: view.question ? 'question' : null,
          idlePolls: 0,
          tally: transcriptPath ? new TranscriptTally(transcriptPath) : null,
          notes: notes ?? [],
          inTurn: false,
          subagents: 0,
          token: '',
          missionId: mission.id,
          pid: null,
          lastActivityAt: Date.now(),
          lastHumanAt: null,
          pendingQuestion: pendingQuestion ?? null,
          ...(pendingScope ? { pendingScope: true } : {})
        }
        mission.agents.set(agent.name, agent)
        this.byTerminal.set(agent.terminalId, agent)
      }
      if (mission.state !== 'running' || mission.mergedToMain) continue
      // The mission's worktree is where workers merge: bring it back if it went missing.
      if (!existsSync(mission.worktree)) {
        await this.git.ensureMissionWorktree(mission.repoPath, this.refOf(mission), mission.baseBranch).catch((err) => {
          log.push(`${mission.name}: could not recreate its worktree (${String((err as Error).message ?? err)})`)
        })
      }
      // A merge cut off by the crash: abort it in the mission worktree only.
      if (existsSync(mission.worktree) && (await missionGit.git(mission.worktree, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0) {
        await missionGit.git(mission.worktree, ['merge', '--abort'], { allowFail: true })
        log.push(`${mission.name}: aborted a merge left half-done in the mission worktree`)
      }
      for (const agent of mission.agents.values()) {
        if (agent.status === 'exited' || agent.shutDown) continue
        await this.relaunch(mission, agent, log)
      }
      // Work committed but not yet merged (held by a pause, or cut off by the crash).
      for (const agent of mission.agents.values()) {
        if (agent.role === 'worker' && agent.merge === 'committed') {
          this.gitWork = this.gitWork.then(() => this.routeCommitted(mission, agent)).catch((err) => this.orcNote(mission, `merge error: ${String(err)}`))
        }
      }
      for (const line of log.filter((l) => l.startsWith(`${mission.name}`))) this.orcNote(mission, line, 'ok')
    }
    this.emit()
    return log
  }

  /** Brings one agent's session back: `claude --resume` when it had a turn, else a fresh start.
   *  Appends what it did to `log`. */
  private async relaunch(mission: Mission, agent: Agent, log: string[]): Promise<void> {
    if (!existsSync(agent.cwd)) {
      agent.status = 'exited'
      agent.activity = 'worktree missing after restart'
      log.push(`${mission.name}/${agent.name}: worktree is gone, not resumed`)
      return
    }
    const hadTurn = !!agent.tally && existsSync(agent.tally.path)
    agent.dismissed = false
    agent.exitKind = null
    agent.exitCode = null
    // A turn cut off by the restart is over; questions and done stay as they were.
    // A session started fresh is "starting" until its new SessionStart, whatever it was.
    if (!hadTurn && !agent.question && agent.status !== 'done') {
      agent.status = 'starting'
      agent.activity = 'restarted'
    } else if (agent.status === 'working' || agent.status === 'starting' || (agent.status === 'needs-you' && !agent.question)) {
      agent.status = hadTurn ? 'idle' : 'starting'
      agent.activity = hadTurn ? 'resumed after restart' : 'restarted'
    }
    try {
      this.startSession(mission, agent, {
        systemPrompt: this.systemPromptFor(mission, agent),
        resume: hadTurn,
        firstPrompt: hadTurn || agent.role !== 'worker' ? undefined : agent.task
      })
    } catch (err) {
      // One agent that can't start must not stop the rest from coming back.
      agent.status = 'exited'
      agent.activity = `could not restart: ${String((err as Error).message ?? err)}`
      log.push(`${mission.name}/${agent.name}: could not restart (${String((err as Error).message ?? err)})`)
      return
    }
    if (agent.role === 'worker' && agent.branch) {
      const dirty = (await missionGit.git(agent.cwd, ['status', '--porcelain'], { allowFail: true })).stdout
      if (dirty) log.push(`${mission.name}/${agent.name}: worktree has uncommitted changes (kept)`)
    }
    log.push(`${mission.name}/${agent.name}: ${hadTurn ? 'resumed' : 'restarted'}`)
  }

  /** Brings a stopped mission back (Stop pressed by mistake): every session the Stop ended is
   *  resumed with its conversation. Workers shut down on their own stay down. Throws with the
   *  reason when it can't (the UI shows it). */
  async restartMission(id: string): Promise<void> {
    const m = this.missions.get(id)
    if (!m || m.state !== 'stopped') return
    if (m.mergedToMain) throw new Error('this mission was merged to main and its worktrees removed; start a new mission instead')
    const back = [...m.agents.values()].filter((a) => !a.shutDown && a.role !== 'merger' && a.role !== 'qa')
    const live = this.liveIn(m.repoPath)
    const limit = this.liveLimitFor(m.repoPath)
    const wanted = back.filter((a) => a.status !== 'done').length
    if (live + wanted > limit) throw new Error(`restarting needs ${wanted} live agents and this space has ${live} of ${limit}. Stop or finish another mission first.`)
    // Stop only signals the processes: a terminal is running until its exit arrives. Wait for
    // them, or Restart right after Stop would skip them and their late exits undo the restart.
    for (const end = Date.now() + 8000; back.some((a) => this.terminals.isRunning(a.terminalId)); await new Promise((r) => setTimeout(r, 100))) {
      if (Date.now() > end) throw new Error('the stopped sessions have not exited yet. Try Restart again in a few seconds.')
    }
    if (m.state !== 'stopped') return
    m.state = 'running'
    const log: string[] = []
    for (const a of back) {
      // Stop marked the coordinator exited; what it was doing is gone, so it comes back idle (or
      // still asking) the way a crash restart does.
      if (a.status === 'exited') a.status = a.doneSummary && a.merge !== 'conflict' ? 'done' : a.question ? 'needs-you' : 'working'
      a.waitingOn = a.question ? 'question' : null
      a.inTurn = false
      a.subagents = 0
      await this.relaunch(m, a, log)
    }
    this.feed(m, { kind: 'orc', from: 'you', to: null, text: `mission restarted: ${log.length ? log.map((l) => l.replace(`${m.name}/`, '')).join('; ') : 'no sessions to bring back'}`, status: 'ok' })
  }

  private update(terminalId: string, patch: Partial<Agent>): void {
    const agent = this.byTerminal.get(terminalId)
    if (!agent) return
    Object.assign(agent, patch)
    this.emit()
  }

  /** Coalesces bursts of hook events into one renderer update, and skips the update when the
   *  views are the same as the last one sent. */
  private emit(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      const views = this.views()
      const json = JSON.stringify(views)
      if (json === this.lastViews) return
      this.lastViews = json
      this.changed(views)
    }, 30)
  }
}

function agentView(a: Agent): AgentView {
  return {
    name: a.name,
    sessionName: a.sessionName,
    role: a.role,
    parent: a.parent,
    task: a.task,
    status: a.status,
    inTurn: a.inTurn || a.subagents > 0,
    activity: a.activity,
    lastInstructionBy: a.lastInstructionBy,
    lastInstructionAt: a.lastInstructionAt,
    branch: a.branch,
    cwd: a.cwd,
    sessionId: a.sessionId,
    terminalId: a.terminalId,
    question: a.question,
    ...(a.pendingScope && a.question ? { questionScopeChange: true } : {}),
    ...(a.questionOptions ? { questionOptions: a.questionOptions } : {}),
    doneSummary: a.doneSummary,
    ...(a.report ? { report: a.report } : {}),
    ...(a.stuck ? { stuck: a.stuck } : {}),
    tokens: a.tokens,
    contextTokens: a.contextTokens,
    startedAt: a.startedAt,
    merge: a.merge,
    conflictFiles: a.conflictFiles,
    ...(a.shutDown ? { shutDown: true } : {}),
    ...(a.dismissed ? { dismissed: true } : {}),
    ...(a.exitKind ? { exitKind: a.exitKind, exitCode: a.exitCode ?? null } : {})
  }
}

/** Defaults < space < mission. Legacy `model` (tests) is every role, with no advisor. */
function resolveModels(space: Partial<RoleModels>, req: StartMissionRequest): RoleModels {
  const legacy = req.model?.trim()
  if (legacy) return { ...(Object.fromEntries(ModelRoles.map((r) => [r, legacy])) as RoleModels), advisor: null }
  const merged: RoleModels = { ...DefaultRoleModels, ...space, ...req.models }
  for (const r of ModelRoles) merged[r] = merged[r]?.trim() || null
  return merged
}
