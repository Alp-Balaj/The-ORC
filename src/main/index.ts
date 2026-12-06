import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification } from 'electron'
import { basename, join } from 'node:path'
import { guardWindow, openExternal } from './open-external.ts'
import { openPathInEditor } from './open-path.ts'
import { applyAccentIcon, currentAccentIcon } from './icon-color.ts'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { HooksLog } from './hooks-log.ts'
import type { AutopilotPatch, MainToolSettings, MissionView, PermissionMode, RulesView, StartMissionRequest } from '../shared/types.ts'
import { isMainSessionTerminal, mainSessionTerminalId } from '../shared/types.ts'
import type { SpacePatch } from '../preload/index.ts'
import { ControlServer } from './control-server.ts'
import { HistoryIndex } from './history-index.ts'
import { registerHistoryBrowserIpc } from './history-browser.ts'
import { registerOverviewIpc } from './git-overview.ts'
import { renameOver } from './rename-over.ts'
import { claudeAccounts } from './claude-accounts.ts'
import { configLinks, cleanText, proposeEditsPrompt, rememberPrompt, RuleStore } from './rules.ts'
import { pastOutcomes, pastRecords } from './records.ts'
import { Missions } from './missions.ts'
import { detectReadOnlyBrief, validOverride, type VerifierOverride } from '../shared/read-only.ts'
import { MainSession } from './main-session.ts'
import { MainConfirms, lifecycleOf, missionsSummary, readMainToolSettings, writeMainToolSettings } from './main-tools.ts'
import * as missionGit from './mission-git.ts'
import { startStatusPoller } from './agent-status.ts'
import { runSmoke } from './smoke.ts'
import { fakeLauncher } from './smoke-replay.ts'
import { Spaces } from './spaces.ts'
import { createStarterClaudeMd, scanRepo } from './onboarding.ts'
import { Notifier } from './notifications.ts'
import { listOrphans, orphansText } from './orphans.ts'
import { TerminalHost } from './terminals.ts'
import { AppRunner } from './app-runner.ts'
import { Queues } from './queue.ts'
import { Autopilots } from './autopilot.ts'
import { PlanUsage } from './plan-usage.ts'
import { registerClaudeAccountsIpc } from './claude-accounts-ipc.ts'
import { registerAppUpdateIpc, setBeforeForcedExit } from './app-update.ts'
import { registerDesktopShortcutIpc } from './desktop-shortcut.ts'
import { githubCancel, githubConnect, githubDisconnect, githubStatus } from './github-account.ts'

let win: BrowserWindow | null = null

/** Sessions keep emitting while the app shuts down; never send to a destroyed window. */
function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
}

/** Pty output reaches the window in batches: one message per terminal every ~16ms instead of one
 *  per chunk. An exit flushes first, so the window always sees a session's output before its exit. */
const pendingData = new Map<string, string>()
let dataTimer: ReturnType<typeof setTimeout> | null = null
function flushData(): void {
  if (dataTimer) clearTimeout(dataTimer)
  dataTimer = null
  for (const [id, data] of pendingData) send('terminal:data', id, data)
  pendingData.clear()
}
function queueData(id: string, data: string): void {
  pendingData.set(id, (pendingData.get(id) ?? '') + data)
  // Leading edge: output after a quiet spell (a typed key's echo) goes out at once; only a burst is batched.
  if (!dataTimer) {
    flushData()
    dataTimer = setTimeout(flushData, 16)
  }
}

const terminals = new TerminalHost(
  (id, data) => queueData(id, data),
  (id, code) => {
    missions.terminalExited(id, code)
    for (const m of mainSessions.values()) m.terminalExited(id, code)
    appRunner.terminalExited(id, code)
    flushData()
    send('terminal:exit', id, code)
  }
)
/** Created after spaces (below); missions can change before that. */
let queues: Queues | null = null
let autopilots: Autopilots | null = null
/** Desktop notifications: no-ops in smoke runs, which must never pop real ones. */
const notifier = new Notifier({
  show: ({ title, body, urgent }, onClick) => {
    if (process.env.ORC_SMOKE_OUT || !Notification.isSupported()) return
    const n = new Notification({ title, body, urgency: urgent ? 'critical' : 'normal' })
    n.on('click', onClick)
    n.show()
  },
  setBadge: (count) => {
    if (!process.env.ORC_SMOKE_OUT) app.setBadgeCount(count)
  },
  flash: (on) => {
    if (!process.env.ORC_SMOKE_OUT && win && !win.isDestroyed()) win.flashFrame(on)
  },
  isFocused: () => !!win && !win.isDestroyed() && win.isFocused(),
  select: (missionId, terminalId) => {
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    send('notify:select', missionId, terminalId)
  },
  enabled: (repo) => spaces.notifications(repo),
  repoTag: (repo) => spaces.identities().get(repo)?.initials ?? null
})
/** Mission state is pushed only while the window is on screen. Pushes made while it is hidden
 *  are skipped and sent once when it is shown again (smoke runs are hidden by design: always send). */
let missionsDirty = false
function sendMissions(views: MissionView[]): void {
  const shown = !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
  if (!shown && !process.env.ORC_SMOKE_OUT) {
    missionsDirty = true
    return
  }
  missionsDirty = false
  send('missions:changed', views)
}
const missions = new Missions(terminals, (views) => {
  sendMissions(views)
  scheduleSave()
  queues?.onMissions(views)
  notifier.onMissions(views)
})
const appRunner = new AppRunner(terminals, (run) => send('app:changed', run))
/** Main-session tools that the human must confirm in the app (merge_to_main, push). */
const mainConfirms = new MainConfirms((r) => send('main-confirm:changed', r))
function mainToolSettingsFile(): string {
  return join(app.getPath('userData'), 'main-tool-settings.json')
}
missions.gateCommandFor = (repo) => spaces.gateCommand(repo)
missions.autoIntegrateFor = (repo) => spaces.autoIntegrate(repo)
missions.briefPreambleFor = (repo) => spaces.briefPreamble(repo)
missions.idleStopMinutesFor = (repo) => spaces.idleStopMinutes(repo)
missions.liveLimitFor = (repo) => spaces.maxLive(repo)
missions.recordsDirFor = (repo) => spaces.recordsPath(repo)
missions.spaceModelsFor = (repo) => spaces.models(repo)
const planUsage = new PlanUsage((u) => {
  send('usage:changed', u)
  queues?.onUsage()
  autopilots?.onUsage()
})
missions.statusLine = (s) => planUsage.update(s)
// Smoke runs that must survive a restart (the crash test) use fake sessions from the start.
if (process.env.ORC_SMOKE_OUT && process.env.ORC_SMOKE_FAKE) {
  missions.launcher = fakeLauncher
  // The Verifier now runs on its own; fake sessions must never start a billed claude -p.
  missions.verify = async () => ({ ok: true, report: 'VERDICT: PASS', promptHash: 'f'.repeat(64) })
}

/** Missions survive restarts (M4). Smoke runs keep their state under ORC_SMOKE_OUT, never in
 *  the owner's userData; ORC_STATE_FILE overrides (the crash test relaunches on one file). */
function stateFile(): string {
  return process.env.ORC_STATE_FILE ?? (smoke ? join(smoke, 'missions.json') : join(app.getPath('userData'), 'missions.json'))
}
let saveTimer: ReturnType<typeof setTimeout> | null = null
/** Set when quitting: killing sessions marks agents exited, and that must not be saved, or
 *  nothing would resume next time. */
let frozen = false
function scheduleSave(): void {
  if (saveTimer || frozen) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    saveNow()
  }, 300)
}
function saveNow(): void {
  if (frozen) return
  try {
    const file = stateFile()
    writeFileSync(`${file}.tmp`, JSON.stringify(missions.snapshot()))
    renameOver(`${file}.tmp`, file)
  } catch (err) {
    console.error('could not save missions', err)
  }
}
function isOrphan(pid: number, sessionId: string): boolean {
  try {
    if (process.platform === 'win32') {
      // No /proc on Windows: ask WMI for the process's command line.
      const cmdline = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Math.trunc(pid)}").CommandLine`],
        { encoding: 'utf8', timeout: 10_000, windowsHide: true }
      )
      return cmdline.includes(sessionId)
    }
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(sessionId)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false // process already exited
    console.error(`[orc] process command-line lookup failed for pid ${pid}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}
let historyIndex: HistoryIndex | null = null
function historyIdx(): HistoryIndex {
  historyIndex ??= new HistoryIndex(join(smoke ?? app.getPath('userData'), 'history-index.sqlite'))
  return historyIndex
}
/** The per-repo main sessions, created on first use (keyed by repo root). */
const mainSessions = new Map<string, MainSession>()
function mainFor(repoPath: string): MainSession {
  let m = mainSessions.get(repoPath)
  if (!m) {
    const space = spaces.list().find((s) => s.root === repoPath)
    m = new MainSession({
      terminals,
      repoPath,
      repoName: space?.name ?? basename(repoPath),
      dataDir: smoke ?? app.getPath('userData'),
      permissionMode: () => 'bypassPermissions',
      changed: (v) => send('main:changed', v)
    })
    m.statusLine = (s) => planUsage.update(s)
    if (process.env.ORC_SMOKE_OUT && process.env.ORC_SMOKE_FAKE) m.launcher = fakeLauncher
    m.setControlPort(controlPort)
    mainSessions.set(repoPath, m)
  }
  return m
}
let controlPort = 0
function mainAgentForToken(t: string): string | null {
  for (const m of mainSessions.values()) {
    const id = m.agentForToken(t)
    if (id) return id
  }
  return null
}
/** The main session behind a terminal id, if it is one. */
function mainByTerminal(c: string): MainSession | null {
  if (!isMainSessionTerminal(c)) return null
  for (const m of mainSessions.values()) if (m.terminalId === c) return m
  return null
}
/** The read-only overview a repo's main session gets from list_missions: only that repo. */
async function orphansNow(): Promise<string> {
  return orphansText(await listOrphans(new Set(Object.values(terminals.pids()))))
}
function missionsText(repoPath: string): string {
  const views = missions.views().filter((m) => m.repoPath === repoPath)
  const out: string[] = []
  if (!views.length) out.push('No missions yet.')
  else {
    // Every coordinator in one place: the SendMessage targets, with each one's live state.
    out.push(`Coordinators you can SendMessage (${views.length}, one per mission):`)
    for (const m of views) {
      const c = m.agents.find((x) => x.role === 'coordinator')
      out.push(c ? `- ${c.sessionName} | mission ${m.name} (${m.state}) | ${c.status}: ${c.activity} | session ${c.sessionId}` : `- ${m.name}/coordinator | mission ${m.name} (${m.state}) | not running`)
    }
    out.push('')
  }
  for (const m of views) {
    out.push(`## ${m.name} [${lifecycleOf(m)}] (${m.state}${m.paused ? ', paused' : ''}${m.integrating ? ', integrating' : ''})`)
    out.push(`space: ${m.repoPath} | base: ${m.baseBranch} | main branch: ${m.mainBranch}`)
    const integration = m.mergedToMain
      ? `merged to main (${m.mergedToMain.commit.slice(0, 8)})`
      : m.integrated
        ? `integrated into the ORC branch (${m.integrated.commit.slice(0, 8)})`
        : 'not integrated into the ORC branch'
    const latest = m.integrations[m.integrations.length - 1]
    const ahead = m.integrations.filter((e) => !e.inMain).length
    out.push(`integrations: ${m.integrations.length}${latest ? ` | latest #${latest.n} ${latest.commit.slice(0, 8)} at ${new Date(latest.at).toISOString()}${latest.inMain ? ', in main' : ahead ? `, ${ahead} not in main yet` : ''}: ${latest.summary}` : ''}`)
    out.push(`integration: ${integration}${m.integrateError ? `; last integration failed: ${m.integrateError.message}` : ''}`)
    out.push(`gate: ${m.gate ? (m.gate.running ? 'running' : m.gate.ok ? 'passed' : `failed (${m.gate.command})`) : 'not run'} | verifier: ${m.verifier?.status ?? 'not run'}`)
    if (m.split?.status === 'pending') out.push('plan: the split waits for the owner to approve it')
    if (m.review?.status === 'pending') out.push('review: the mission diff waits for the owner to approve it')
    for (const a of m.agents.filter((x) => !x.dismissed)) {
      const q = a.question ? ` | question: ${a.question}` : ''
      out.push(`- ${a.sessionName} | ${a.role} | ${a.status}: ${a.activity} | branch ${a.branch ?? '-'} | merge ${a.merge ?? '-'}${q}`)
    }
    out.push('')
  }
  const past = pastOutcomes(spaces.recordsPath(repoPath))
  out.push(past.length ? `Past missions (history records, newest first):\n${past.map((l) => `- ${l}`).join('\n')}` : 'Past missions: none recorded.')
  out.push(`Repo: ${repoPath}`)
  return out.join('\n')
}
let hooksLog: HooksLog | null = null
const control = new ControlServer({
  agentForToken: (t) => missions.agentForToken(t) ?? mainAgentForToken(t),
  roleOf: (c) => (mainByTerminal(c) ? 'main' : (missions.callerInfo(c)?.role ?? null)),
  spawnAgent: (c, n, t, i) => missions.spawnAgent(c, n, t, i),
  reportDone: (c, s, x) => missions.reportDone(c, s, x),
  saveScreenshots: (c, p) => missions.saveScreenshots(c, p),
  askHuman: (c, q, o, scope) => missions.askHuman(c, q, o, scope),
  stopAgent: (c, n, r) => missions.stopAgent(c, n, r),
  proposeSplit: (c, s, w) => missions.proposeSplit(c, s, w),
  integrateMission: (c, corr) => missions.integrateMission(c, corr),
  runQaTool: (c, f) => missions.runQaTool(c, f),
  reportQa: (c, v, s, f) => missions.reportQa(c, v, s, f),
  setReady: (c, r, why) => missions.setReady(c, r, why),
  suggestRule: (c, input) => {
    const info = missions.callerInfo(c)
    if (!info) return 'suggest_rule: unknown caller (no mission found for this session).'
    if (info.role !== 'coordinator') return 'suggest_rule: refused. Only the mission coordinator suggests rules; tell your coordinator instead.'
    const r = rules.suggest({ ...input, mission: info.missionName, missionId: info.missionId })
    return r.ok
      ? 'Pending: the human reviews this rule suggestion in The ORC. You will get a message starting with [The ORC] when they accept or dismiss it. Until then the rule is not saved.'
      : `Not suggested: ${r.error}`
  },
  searchHistory: (c, query, limit) => {
    const main = mainByTerminal(c)
    if (main) return historyIdx().search({ recordsDir: spaces.recordsPath(main.repoPath), repoRoot: main.repoPath, query, limit: limit ?? undefined })
    const m = missions.views().find((v) => v.agents.some((a) => a.terminalId === c))
    if (!m) return 'search_history: unknown caller (no mission found for this session).'
    return historyIdx().search({ recordsDir: spaces.recordsPath(m.repoPath), repoRoot: m.repoPath, query, limit: limit ?? undefined })
  },
  addToQueue: (c, tasks) => {
    const info = missions.callerInfo(c)
    if (!info) return 'add_to_queue: unknown caller (no mission found for this session).'
    if (info.role !== 'coordinator') return 'add_to_queue: refused. Only the mission coordinator can add tasks to the queue; tell your coordinator instead.'
    if (!queues) return 'add_to_queue: the queue is not ready yet; try again in a moment.'
    queues.addMany(info.repoPath, tasks)
    const titles = tasks.map((t) => `"${t.title.trim()}"`).join(', ')
    return `Added ${tasks.length} task${tasks.length === 1 ? '' : 's'} to the queue of ${info.repoPath}: ${titles}. The human starts the queue from the sidebar (or it continues if running).`
  },
  listMissions: async (c) => {
    const main = mainByTerminal(c)
    if (!main) return 'list_missions: refused. Only a repo\'s main session lists missions.'
    return `${missionsText(main.repoPath)}\n\n${missionsSummary(missions.views())}\n\n${await orphansNow()}`
  },
  missionsSummary: async (c) => {
    if (!mainByTerminal(c)) return 'missions_summary: refused. Only a repo\'s main session reads the summary.'
    return `${missionsSummary(missions.views())}\n\n${await orphansNow()}`
  },
  stopMission: async (c, name) => {
    const main = mainByTerminal(c)
    if (!main) return 'stop_mission: refused. Only a repo\'s main session stops missions.'
    const m = missions.views().find((v) => v.name === name && v.repoPath === main.repoPath)
    if (!m) return `stop_mission: no mission "${name}" in ${main.repoPath}. Call list_missions for the names.`
    if (m.state === 'stopped') return `Mission "${name}" is already stopped (${lifecycleOf(m)}).`
    const ok = await mainConfirms.requestConfirm({
      tool: 'stop_mission',
      title: `Stop mission ${name}?`,
      detail: [`Ends the coordinator and ${m.agents.filter((a) => a.role !== 'coordinator' && a.status !== 'exited').length} other session(s) for good; worktrees and branches are kept`, 'Not resumed on next launch; a "stopped" history record is written']
    })
    if (!ok) return 'cancelled by human'
    const r = missions.stopMissionRecorded(m.id)
    if (!r) return `stop_mission: mission "${name}" is gone.`
    return `Stopped mission "${name}". Sessions stopped: ${r.sessions.join(', ') || '(none running)'}. History record (outcome stopped): ${r.record ?? 'records are off for this space'}.`
  },
  mergeToMain: async (c) => {
    const main = mainByTerminal(c)
    if (!main) return 'merge_to_main: refused. Only a repo\'s main session merges to main.'
    const repo = main.repoPath
    // A FAIL verdict always needs the human's confirmation with a written reason, even with the confirm opt-out.
    const blocks = await missions.mergeBlocks(repo)
    const hard = blocks.some((b) => b.blocking)
    // Missions without a passed QA run: the human is always asked (never refused for it).
    const skips = missions.qaSkips(repo)
    let override: VerifierOverride | undefined
    if (hard || skips.length || !readMainToolSettings(mainToolSettingsFile()).skipMergeConfirm) {
      const diff = await missions.orcDiff(repo)
      const res = await mainConfirms.requestOverridable({
        tool: 'merge_to_main',
        title: `Merge to main in ${basename(repo)}?`,
        detail: [
          ...(diff
            ? [`${diff.head} into ${diff.base}`, `${diff.commits} commit${diff.commits === 1 ? '' : 's'}, ${diff.files.length} file${diff.files.length === 1 ? '' : 's'}`]
            : ['The ORC branch into main']),
          ...(skips.length ? [`Are you sure you want to skip QA? No passed QA run: ${skips.map((x) => `${x.name} (${x.state === 'none' ? 'never run' : x.state})`).join(', ')}`] : [])
        ],
        ...(blocks.length ? { verifierBlocks: blocks } : {})
      })
      if (!res.ok) return 'cancelled by human'
      if (hard) {
        if (!validOverride(res.override)) return 'cancelled: the Verifier verdict is FAIL and the human gave no override reason'
        override = res.override
      }
    }
    return (await mergeMainNow(repo, override)).message
  },
  pushBranch: async (c, branch) => {
    const main = mainByTerminal(c)
    if (!main) return 'push: refused. Only a repo\'s main session pushes.'
    const repo = main.repoPath
    const target = await missions.pushTarget(repo)
    if (!target) return 'push: the repo is unavailable.'
    if (!target.remote) return 'push: no remote configured. Add one with `git remote add origin <url>`.'
    const name = branch ?? target.branch
    const isMain = name === target.branch
    if (!readMainToolSettings(mainToolSettingsFile()).skipPushConfirm) {
      const ok = await mainConfirms.requestConfirm({
        tool: 'push',
        title: `Push ${name} to ${target.remote}?`,
        detail: [
          `Branch ${name} to remote ${target.remote}`,
          isMain && target.ahead != null ? `${target.ahead} commit${target.ahead === 1 ? '' : 's'} ahead of the remote` : 'Commits ahead: not counted for this branch'
        ]
      })
      if (!ok) return 'cancelled by human'
    }
    const r = isMain ? await missions.pushMain(repo) : await missionGit.pushBranch(repo, name)
    return r.message
  },
  startMission: async (c, repoPath, name, brief, opts) => {
    const main = mainByTerminal(c)
    if (!main) return 'start_mission: refused. Only a repo\'s main session starts missions.'
    // Kept compatible: the repo path is still accepted, but only this session's own repo.
    if (repoPath && repoPath !== main.repoPath) return `start_mission: refused. This main session only starts missions in its own repo (${main.repoPath}), not ${repoPath}.`
    repoPath = main.repoPath
    // suggestReadOnly: an obviously analysis-only brief with no explicit read_only choice is not started until the human decides.
    const hit = opts?.readOnly === undefined ? detectReadOnlyBrief(brief) : null
    if (hit) return `start_mission: NOT started. suggestReadOnly: the brief says "${hit}", which sounds like a read-only (analysis/audit) mission. Ask the human whether it should be READ-ONLY (The ORC then blocks every code write; only they can lift it). Then call start_mission again with read_only:true (optionally report_path, default docs/audit/), or read_only:false if they say it may change code.`
    try {
      const id = await missions.startMission({ repoPath, name, brief, permissionMode: main.permissionModeInUse(), readOnly: opts?.readOnly === true, reportPath: opts?.reportPath })
      return `Started ${opts?.readOnly ? 'READ-ONLY ' : ''}mission "${name}" (id ${id}) in ${repoPath}. Its coordinator "${name}/coordinator" starts with the brief.`
    } catch (err) {
      return `start_mission: ${err instanceof Error ? err.message : String(err)}`
    }
  },
  hookEvent: (c, e) => {
    // Raw payloads, so status bugs can be diagnosed from a file (rotated past 50 MB).
    hooksLog ??= new HooksLog(join(app.getPath('userData'), 'hooks.jsonl'))
    hooksLog.append({ at: Date.now(), agent: c, ...e })
    return mainByTerminal(c)?.hookEvent(e) ?? (isMainSessionTerminal(c) ? null : missions.hookEvent(c, e))
  }
})

const smoke = process.env.ORC_SMOKE_OUT ?? null
// One instance owns the missions: a second one would treat the first's live sessions as
// orphans, kill them and resume them itself, and both would write the state file.
// Windows groups taskbar buttons and picks their icon by AppUserModelID; without one, dev shows Electron's.
if (process.platform === 'win32') app.setAppUserModelId('com.theorc.app')
if (!smoke && !app.requestSingleInstanceLock()) {
  app.exit(0)
}
app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})

// Test runs never touch the owner's saved spaces.
// Mission records default to <userData>/records (smoke runs: their own out dir).
const spaces = new Spaces(smoke ? null : join(app.getPath('userData'), 'spaces.json'), join(smoke ?? app.getPath('userData'), 'records'))
// The backlog queue (smoke runs: memory only).
queues = new Queues({
  missions,
  usageThreshold: (root) => spaces.usageThreshold(root),
  maxParallel: (root) => spaces.maxParallel(root),
  usage: () => planUsage.view(),
  emit: (q) => {
    send('queue:changed', q)
    autopilots?.onQueues()
  },
  file: smoke ? null : join(app.getPath('userData'), 'queue.json')
})
const queue = queues
// Autopilot: refills an empty queue with discovered tasks (off by default per space).
autopilots = new Autopilots({
  queue,
  usageThreshold: (root) => spaces.usageThreshold(root),
  usage: () => planUsage.view(),
  emit: (a) => send('autopilot:changed', a),
  file: smoke ? null : join(app.getPath('userData'), 'autopilot.json')
})
const autopilot = autopilots
// Global rules file (src/main/rules.ts): smoke runs keep it in their out dir.
let ruleLinks = configLinks(join(smoke ?? app.getPath('userData'), 'rules.md'), [{ name: 'Default', configDir: null }])
const rules = new RuleStore(join(smoke ?? app.getPath('userData'), 'rules.md'))
rules.init()
rules.onChange = () => send('rules:changed', { ...rules.view(), configLinks: ruleLinks })
// A decision goes to the coordinator that made the suggestion; if it is gone, nothing is sent.
rules.onDecided = (outcome, summary, missionId) => {
  if (missionId) missions.messageCoordinator(missionId, `[The ORC] Rule suggestion ${outcome}: ${summary}.`)
}
async function rulesView(): Promise<RulesView> {
  const accounts = await claudeAccounts.list()
  ruleLinks = configLinks(rules.file, accounts.map((a) => ({ name: a.name, configDir: claudeAccounts.configDirOf(a.id) })))
  return { ...rules.view(), configLinks: ruleLinks }
}
function coordinatorNote(missionId: string, text: string): { ok: boolean; error?: string } {
  return missions.messageCoordinator(missionId, text) ? { ok: true } : { ok: false, error: "The mission's coordinator is not running." }
}
if (smoke) {
  // A hidden window stops producing frames after a while; screenshots then never arrive.
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

const windowBackground = (): string => (nativeTheme.shouldUseDarkColors ? '#0b0b0d' : '#f7f7f8')

function createWindow(): void {
  // ORC_SMOKE_SIZE=1280x800 sets a smoke window's size.
  const size = smoke ? /^(\d+)x(\d+)$/.exec(process.env.ORC_SMOKE_SIZE ?? '') : null
  win = new BrowserWindow({
    width: size ? +size[1] : 1500,
    height: size ? +size[2] : 920,
    title: 'The ORC',
    icon: join(import.meta.dirname, process.platform === 'win32' ? '../../build/icon.ico' : '../../build/icon.png'),
    show: !smoke,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      // A hidden smoke window must still paint terminals for screenshots.
      backgroundThrottling: !smoke,
      // Hidden windows on Wayland stop producing frames after the first; offscreen
      // rendering keeps painting, so smoke screenshots stay live.
      offscreen: !!smoke
    }
  })
  guardWindow(win)
  const accentImg = currentAccentIcon()
  if (accentImg) win.setIcon(accentImg)
  win.on('focus', () => notifier.onFocus())
  // Catch the renderer up on mission pushes it missed while hidden or minimized.
  const catchUp = (): void => {
    if (missionsDirty && win && !win.isDestroyed()) sendMissions(missions.views())
  }
  win.on('show', catchUp)
  win.on('restore', catchUp)
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

/** Missions that restore() brought back at launch, for the "Resumed N missions" banner. */
let resumedAtLaunch: { id: string; name: string }[] = []
ipcMain.handle('app:open-external', (_e, url: string) => openExternal(url))
ipcMain.handle('missions:list', () => missions.views())
const knownRepo = (repoPath: string): boolean => spaces.list().some((s) => s.root === repoPath)
ipcMain.handle('main:get', (_e, repoPath: string) => mainFor(repoPath).view())
ipcMain.handle('main:start', (_e, repoPath: string) => {
  if (knownRepo(repoPath)) mainFor(repoPath).start()
})
ipcMain.handle('main:stop', (_e, repoPath: string) => mainSessions.get(repoPath)?.stop())
ipcMain.handle('missions:resumed-at-launch', () => resumedAtLaunch)
ipcMain.handle('missions:stop-resumed', () => {
  for (const m of resumedAtLaunch) missions.stopMission(m.id)
  resumedAtLaunch = []
})
ipcMain.handle('missions:dismiss-resumed', () => {
  resumedAtLaunch = []
})
ipcMain.handle('missions:start', async (_e, req: StartMissionRequest) => {
  await spaces.add(req.repoPath)
  send('spaces:changed', spaces.list())
  return missions.startMission(req)
})
ipcMain.handle('missions:stop', (_e, id: string) => void missions.stopMissionRecorded(id))
ipcMain.handle('missions:restart', (_e, id: string) => missions.restartMission(id))
ipcMain.handle('missions:pause', (_e, id: string) => missions.pauseMission(id))
ipcMain.handle('missions:remove', async (_e, id: string) => {
  await appRunner.stopFor(id)
  return missions.removeMission(id)
})
/** The app saved in app-run.json that passed the checks at launch, waiting for the owner's
 *  Start again (owner, 2026-11-22: a button instead of restarting it on its own). */
let pendingAppRestore: { missionId: string; missionName: string } | null = null
ipcMain.handle('app:pending-restore', () => pendingAppRestore)
ipcMain.handle('app:restore-start', async () => {
  if (!pendingAppRestore) return
  await runApp(pendingAppRestore.missionId)
})
ipcMain.handle('app:restore-dismiss', () => {
  pendingAppRestore = null
  appRunner.clearSaved()
})
ipcMain.handle('app:run', (_e, id: string) => runApp(id))
ipcMain.handle('app:orc-exists', (_e, repo: string) => existsSync(missionGit.orcPath(repo)))
/** Run app for a repo's ORC branch (orc-integration): same runner and data folder rules as a mission's. */
ipcMain.handle('app:run-orc', async (_e, repo: string) => {
  const main = missions.views().find((v) => v.repoPath === repo)?.mainBranch ?? 'main'
  if (!existsSync(missionGit.orcPath(repo))) throw new Error('no ORC branch yet: integrate a mission first')
  const command = spaces.runCommand(repo)
  if (!command) throw new Error(`no run command for ${repo.split(/[\/]/).pop()}: set one in the space settings (the gear next to the space)`)
  const cwd = await missionGit.ensureOrcBranch(repo, main)
  await appRunner.run(`orc:${repo}`, 'orc-integration', cwd, command)
  pendingAppRestore = null
})
async function runApp(id: string): Promise<void> {
  const m = missions.views().find((x) => x.id === id)
  if (!m) throw new Error('no such mission')
  if (m.mergedToMain) throw new Error("this mission was merged to main and its worktree removed. Run the app from your own checkout.")
  const command = spaces.runCommand(m.repoPath)
  if (!command) throw new Error(`no run command for ${m.repoPath.split(/[\/]/).pop()}: set one in the space settings (the gear next to the space)`)
  const cwd = await missions.missionWorktree(id)
  await appRunner.run(m.id, m.name, cwd, command)
  pendingAppRestore = null
}
ipcMain.handle('app:stop', () => appRunner.stop())
ipcMain.handle('app:current', () => appRunner.view())
ipcMain.handle('missions:resume', (_e, id: string) => missions.resumeMission(id))
ipcMain.handle('spaces:update', (_e, root: string, patch: SpacePatch) => {
  spaces.update(root, patch)
  send('spaces:changed', spaces.list())
})
ipcMain.handle('missions:decide-split', (_e, id: string, approve: boolean, note: string | null) => missions.decideSplit(id, approve, note))
ipcMain.handle('missions:approve-review', (_e, id: string, override?: VerifierOverride) => missions.approveReview(id, override))
/** HUMAN ONLY: switch a mission's read-only mode. `confirmation.confirmed` must be true. */
ipcMain.handle('missions:set-read-only', (_e, id: string, readOnly: boolean, confirmation: { confirmed: boolean; reason?: string }) => missions.setReadOnly(id, readOnly, confirmation))
ipcMain.handle('missions:stop-worker', (_e, id: string, agent: string) => missions.stopWorker(id, agent))
ipcMain.handle('missions:worker-diff', (_e, id: string, agent: string) => missions.workerDiff(id, agent))
ipcMain.handle('missions:dismiss-agent', (_e, id: string, agent: string) => missions.dismissAgent(id, agent))
ipcMain.handle('missions:diff', (_e, id: string) => missions.missionDiff(id))
ipcMain.handle('missions:run-qa', (_e, id: string, focus?: string) => missions.runQa(id, focus ?? null, 'button'))
ipcMain.handle('orc:qa-skips', (_e, repo: string) => missions.qaSkips(repo))
ipcMain.handle('missions:run-gate', (_e, id: string) => {
  const m = missions.views().find((x) => x.id === id)
  return m ? missions.runGate(id, spaces.gateCommand(m.repoPath)) : undefined
})
ipcMain.handle('missions:request-changes', (_e, id: string, note: string) => missions.requestChanges(id, note))
ipcMain.handle('missions:send-verifier-findings', (_e, id: string) => missions.sendVerifierFindings(id))
ipcMain.handle('missions:answer-question', (_e, id: string, agent: string, answer: string) => missions.answerQuestion(id, agent, answer))
ipcMain.handle('missions:run-verifier', (_e, id: string) => missions.runVerifier(id))
ipcMain.handle('missions:integrate', (_e, id: string, override?: VerifierOverride) => missions.integrate(id, { override }))
ipcMain.handle('missions:integration-diff', (_e, id: string, n: number) => missions.integrationDiff(id, n))
ipcMain.handle('orc:diff', (_e, repo: string) => missions.orcDiff(repo))
ipcMain.handle('orc:merge-to-main', (_e, repo: string, override?: VerifierOverride) => mergeMainNow(repo, override))
/** Merge to main: the owner's button and the merge_to_main tool both run this. */
async function mergeMainNow(repo: string, override?: VerifierOverride): Promise<{ ok: boolean; message: string; cleared?: number; files?: string[]; verifierBlocks?: import('../shared/types.ts').VerifierBlockView[] }> {
  // A FAIL verdict is refused up front, before anything is stopped.
  if (!validOverride(override) && (await missions.mergeBlocks(repo)).some((b) => b.blocking)) return missions.mergeToMain(repo)
  // Merged missions' worktrees are removed after the merge; on Windows a running app would hold one open.
  for (const m of missions.views()) if (m.repoPath === repo && m.integrated && !m.mergedToMain) await appRunner.stopFor(m.id)
  return missions.mergeToMain(repo, override)
}
ipcMain.handle('main-confirm:answer', (_e, id: string, ok: boolean, override?: VerifierOverride) => mainConfirms.answer(id, ok, override))
ipcMain.handle('main-tool-settings:get', () => readMainToolSettings(mainToolSettingsFile()))
ipcMain.handle('main-tool-settings:set', (_e, s: MainToolSettings) => writeMainToolSettings(mainToolSettingsFile(), s))
ipcMain.handle('orc:update-from-main', (_e, repo: string) => missions.updateFromMain(repo))
ipcMain.handle('github:status', () => githubStatus())
ipcMain.handle('github:connect', () => githubConnect())
ipcMain.handle('github:cancel', () => githubCancel())
ipcMain.handle('github:disconnect', () => githubDisconnect())
registerClaudeAccountsIpc(ipcMain)
registerAppUpdateIpc(ipcMain)
registerDesktopShortcutIpc(ipcMain)
ipcMain.handle('orc:push-target', (_e, repo: string) => missions.pushTarget(repo))
ipcMain.handle('orc:push', (_e, repo: string) => missions.pushMain(repo))
ipcMain.handle('spaces:set-gate', (_e, root: string, command: string | null) => {
  spaces.setGateCommand(root, command)
  send('spaces:changed', spaces.list())
})
ipcMain.handle('spaces:list', () => spaces.list())
registerHistoryBrowserIpc(ipcMain, { index: historyIdx, recordsDir: (repo) => spaces.recordsPath(repo) })
registerOverviewIpc(ipcMain)
ipcMain.handle('queue:list', () => queue.list())
ipcMain.handle('queue:add', async (_e, root: string, title: string, details: string) => {
  const space = await spaces.add(root)
  send('spaces:changed', spaces.list())
  queue.add(space, title, details)
})
ipcMain.handle('queue:update', (_e, root: string, id: string, patch: { title?: string; details?: string }) => queue.update(root, id, patch))
ipcMain.handle('queue:remove', (_e, root: string, id: string) => queue.remove(root, id))
ipcMain.handle('queue:clear', (_e, root: string, scope: 'done' | 'all') => queue.clear(root, scope))
ipcMain.handle('queue:reorder', (_e, root: string, ids: string[]) => queue.reorder(root, ids))
ipcMain.handle('queue:start', (_e, root: string, permissionMode: PermissionMode) => queue.start(root, permissionMode))
ipcMain.handle('queue:pause', (_e, root: string) => queue.pause(root))
ipcMain.handle('rules:get', () => rulesView())
ipcMain.handle('rules:accept', (_e, id: string) => rules.accept(id))
ipcMain.handle('rules:dismiss', (_e, id: string) => rules.dismiss(id))
ipcMain.handle('rules:edit', (_e, line: number, text: string) => rules.editLine(line, text))
ipcMain.handle('rules:delete', (_e, line: number) => rules.deleteLine(line))
ipcMain.handle('rules:remember', (_e, missionId: string, text: string) => {
  const t = cleanText(text)
  return t.ok ? coordinatorNote(missionId, rememberPrompt(t.text, rules.view().rules)) : { ok: false, error: t.error }
})
ipcMain.handle('rules:propose-edits', (_e, missionId: string, n?: number) => {
  const m = missions.views().find((v) => v.id === missionId)
  if (!m) return { ok: false, error: 'Unknown mission.' }
  const count = n && n > 0 ? Math.min(n, 20) : 5
  const records = pastRecords(spaces.recordsPath(m.repoPath), null, count)
  return coordinatorNote(missionId, proposeEditsPrompt(rules.view().rules, records, count))
})
ipcMain.handle('autopilot:list', () => autopilot.list())
ipcMain.handle('autopilot:set', (_e, root: string, patch: AutopilotPatch) => autopilot.set(root, patch))
ipcMain.handle('usage:get', () => planUsage.view())
ipcMain.handle('spaces:add', async (_e, path: string) => {
  const root = await spaces.add(path)
  send('spaces:changed', spaces.list())
  return root
})
/** Disconnects a repo from The ORC: forgets it (and its stopped missions) in The ORC's own state.
 *  Never touches the repo's files, branches or worktrees. Refuses while a mission is running. */
ipcMain.handle('spaces:remove', async (_e, root: string) => {
  knownSpace(root)
  const mine = missions.views().filter((m) => m.repoPath === root)
  const running = mine.filter((m) => m.state === 'running')
  if (running.length > 0) {
    const names = running.map((m) => m.name).join(', ')
    throw new Error(`${running.length === 1 ? 'a mission is' : `${running.length} missions are`} still running in this repo (${names}). Stop ${running.length === 1 ? 'it' : 'them'} first.`)
  }
  queue.pause(root)
  mainSessions.get(root)?.stop()
  mainSessions.delete(root)
  for (const m of mine) {
    await appRunner.stopFor(m.id)
    missions.removeMission(m.id)
  }
  spaces.remove(root)
  send('spaces:changed', spaces.list())
})
// Onboarding: only roots already in the space list are accepted.
const knownSpace = (root: string): void => {
  if (!spaces.list().some((s) => s.root === root)) throw new Error(`${root} is not a space in The ORC`)
}
ipcMain.handle('onboarding:scan', (_e, root: string) => {
  knownSpace(root)
  const s = spaces.list().find((x) => x.root === root)
  return scanRepo(root, s?.suggestedGate ?? s?.gateCommand ?? null)
})
ipcMain.handle('onboarding:create-claude-md', (_e, root: string) => {
  knownSpace(root)
  return createStarterClaudeMd(root)
})
ipcMain.handle('onboarding:enroll', (_e, root: string) => {
  knownSpace(root)
  spaces.enroll(root)
  send('spaces:changed', spaces.list())
})
ipcMain.handle('onboarding:reset', (_e, root: string) => {
  knownSpace(root)
  spaces.unenroll(root)
  send('spaces:changed', spaces.list())
})
ipcMain.handle('dialog:pick-repo', async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
  return r.canceled ? null : r.filePaths[0]
})
ipcMain.handle('terminal:replay', (_e, id: string) => terminals.replay(id))
/** A file path printed in a terminal: true when it exists (relative to the session's cwd); open also launches it. */
ipcMain.handle('terminal:path-link', (_e, id: string, raw: string, line: number | null, col: number | null, open: boolean) => {
  const full = terminals.resolveExisting(id, raw)
  if (full && open) openPathInEditor(full, line ?? undefined, col ?? undefined)
  return full !== null
})
ipcMain.on('terminal:write', (_e, id: string, data: string) => {
  missions.noteHumanInput(id, data)
  terminals.write(id, data)
})
ipcMain.on('ui:selection', (_e, missionId: string | null, terminalId: string | null) => notifier.setSelection(missionId, terminalId))
ipcMain.on('icon:set-accent', (_e, hex: string) => applyAccentIcon(hex))
ipcMain.on('theme:set-native', (_e, pref: 'light' | 'dark' | 'system') => {
  nativeTheme.themeSource = pref
  for (const w of BrowserWindow.getAllWindows()) w.setBackgroundColor(windowBackground())
})
ipcMain.on('terminal:resize', (_e, id: string, cols: number, rows: number) =>
  terminals.resize(id, cols, rows)
)

/** Offers to bring back (Start again) the app the owner ran with Run app before The ORC quit,
 *  if its mission is still there, not merged to main, and the space still has a run command. */
async function restoreAppRun(): Promise<void> {
  appRunner.file = smoke ? join(smoke, 'app-run.json') : join(app.getPath('userData'), 'app-run.json')
  const saved = appRunner.saved()
  if (!saved) return
  try {
    const m = missions.views().find((x) => x.id === saved.missionId)
    const command = m && !m.mergedToMain ? spaces.runCommand(m.repoPath) : null
    if (!m || !command) return await appRunner.stop() // forgets the saved run
    pendingAppRestore = { missionId: m.id, missionName: m.name }
  } catch (err) {
    console.error('could not restore the running app', err)
  }
}

app.whenReady().then(async () => {
  const port = await control.listen()
  missions.setControlPort(port)
  controlPort = port
  for (const m of mainSessions.values()) m.setControlPort(port)
  // Recovery before anything else: reattach the missions that were running.
  if (existsSync(stateFile())) {
    try {
      const done = await missions.restore(JSON.parse(readFileSync(stateFile(), 'utf8')), {
        isOrphan,
        kill: (pid) => {
          try {
            process.kill(pid, 'SIGKILL')
          } catch (err) {
            // ESRCH: already gone, which is the goal. Anything else (EPERM) is worth a line.
            if ((err as NodeJS.ErrnoException).code !== 'ESRCH') console.error('orphan kill: could not kill process', pid, err)
          }
        }
      })
      if (done.length) console.info(`recovered:\n  ${done.join('\n  ')}`)
      // The banner in the window lists the missions that came back (owner, 2026-11-22).
      const back = new Set(done.filter((l) => /: (resumed|restarted)$/.test(l)).map((l) => l.split('/')[0]))
      resumedAtLaunch = missions.views().filter((m) => back.has(m.name)).map((m) => ({ id: m.id, name: m.name }))
    } catch (err) {
      console.error('could not restore missions', err)
    }
  }
  // The main session comes back only if it was running when The ORC last quit.
  for (const sp of spaces.list()) mainFor(sp.root).restore()
  queue.onMissions(missions.views())
  await restoreAppRun()
  startStatusPoller(
    () => [...missions.liveSessionIds(), ...[...mainSessions.values()].flatMap((m) => m.liveSessionIds())],
    (s) => {
      missions.reconcile(s)
      for (const m of mainSessions.values()) m.reconcile(s)
    }
  )
  setInterval(() => void missions.refreshTokens(), 5000).unref()
  createWindow()
  if (smoke) {
    const shutdown = (): void => {
      saveNow()
      frozen = true
      missions.shutdown()
      control.close()
    }
    // Hard watchdog: whatever happens, no session outlives the test.
    const hardMs = (Number(process.env.ORC_SMOKE_TIMEOUT_S ?? 480) + 90) * 1000
    setTimeout(() => {
      console.error('SMOKE watchdog fired: killing every session')
      shutdown()
      app.exit(3)
    }, hardMs).unref()
    void runSmoke(smoke, { win: win!, missions, terminals, userData: app.getPath('userData'), appPath: app.getAppPath(), shutdown, quit: () => app.quit() })
      .then((ok) => {
        shutdown()
        app.exit(ok ? 0 : 1)
      })
      .catch((err) => {
        console.error('SMOKE crashed', err)
        shutdown()
        app.exit(2)
      })
  }
})
// app.quit() and Ctrl+Q skip window-all-closed and go through before-quit: save there too,
// before sessions are killed, then freeze.
// Run-once: window-all-closed, before-quit and the forced exit may all get here.
let stoppedAll = false
const stopAll = (): void => {
  saveNow()
  frozen = true
  if (stoppedAll) return
  stoppedAll = true
  appRunner.shutdown()
  missions.shutdown()
  control.close()
}
setBeforeForcedExit(stopAll)
app.on('before-quit', () => {
  saveNow()
  frozen = true
})
app.on('window-all-closed', () => {
  win = null
  stopAll()
  app.quit()
})
