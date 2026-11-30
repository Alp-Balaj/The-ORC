// Free: older saves load. A save from before the flatten-hierarchy mission (coordinator + a worker
// session, `lead` model key, integration/<name> and _integration): the worker comes back as a worker,
// "waiting" becomes idle, the `lead` model becomes the worker model, the mission keeps its legacy
// branch and worktree. A save from the flattened build (mission/<name>, _mission, no workers) loads and
// resumes too. node --no-warnings tests/compat-load.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Missions, type SavedState } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/compat-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

const r = join(root, 'repo')
mkdirSync(r, { recursive: true })
g(r, 'init', '-q', '-b', 'main'); g(r, 'config', 'user.name', 'T'); g(r, 'config', 'user.email', 't@l')
writeFileSync(join(r, 'x.txt'), 'x\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')

const id = '6f1c2a3e-1111-4a2b-9c3d-000000000001'
const now = Date.now()
// The shape the app wrote before: a coordinator and a lead (role worker, status waiting), a `lead`
// model key, `merged`/`held` lists, an integration/<name> branch, and no branch/worktree/review.
const saved = {
  version: 1,
  savedAt: now,
  missions: [{
    id, name: 'old-run', repoPath: r, baseBranch: 'main', permissionMode: 'acceptEdits', model: null,
    models: { coordinator: 'sonnet', lead: 'opus', subagent: 'haiku', advisor: null, verifier: 'sonnet' },
    state: 'running', createdAt: now, gating: 'none', split: null, integrationCommit: null, gate: null,
    verifier: null, mergedToMain: null, brief: 'build the thing', paused: false,
    merged: ['lead'], held: [],
    feed: [
      { id: 1, at: now, kind: 'spawn', from: 'coordinator', to: 'lead', text: 'spawned lead' },
      { id: 2, at: now, kind: 'waiting', from: 'lead', to: null, text: 'waiting' },
      { id: 3, at: now, kind: 'orc', from: 'you', to: null, text: 'mission started', status: 'ok' }
    ],
    agents: [
      { name: 'coordinator', sessionName: 'old-run/coordinator', role: 'coordinator', parent: null, task: 'build the thing',
        status: 'waiting', inTurn: false, activity: 'waiting', lastInstructionBy: 'you', lastInstructionAt: now, branch: null,
        cwd: r, sessionId: 'b0000000-0000-4000-8000-000000000001', terminalId: `${id}:coordinator`, question: null,
        doneSummary: null, tokens: 0, contextTokens: 0, startedAt: now, transcriptPath: null, pid: null, notes: [] },
      { name: 'lead', sessionName: 'old-run/lead', role: 'worker', parent: 'coordinator', task: 'the api',
        status: 'waiting', inTurn: false, activity: 'waiting', lastInstructionBy: 'coordinator', lastInstructionAt: now, branch: 'orc/old-run/lead',
        cwd: join(r, '.orc/worktrees/old-run/lead'), sessionId: 'b0000000-0000-4000-8000-000000000002', terminalId: `${id}:lead`, question: null,
        doneSummary: null, tokens: 0, contextTokens: 0, startedAt: now, transcriptPath: null, pid: null, notes: [] }
    ]
  }]
} as unknown as SavedState

// A stopped copy is not relaunched, so its coordinator shows the mapped status itself.
const id2 = '6f1c2a3e-1111-4a2b-9c3d-000000000002'
const stopped = JSON.parse(JSON.stringify(saved.missions[0]))
Object.assign(stopped, { id: id2, name: 'old-stopped', state: 'stopped' })
for (const a of stopped.agents) a.terminalId = a.terminalId.replace(id, id2)
saved.missions.push(stopped)

// A mission saved by the flattened build: its own branch and _mission worktree, no workers.
const id3 = '6f1c2a3e-1111-4a2b-9c3d-000000000003'
const flatWt = join(r, '.orc/worktrees/flat-run/_mission')
g(r, 'worktree', 'add', '-q', '-b', 'mission/flat-run', flatWt, 'main')
saved.missions.push({
  id: id3, name: 'flat-run', repoPath: r, baseBranch: 'main', mainBranch: 'main', permissionMode: 'acceptEdits',
  models: { coordinator: 'sonnet', subagent: 'haiku', advisor: null, verifier: 'sonnet' },
  state: 'running', createdAt: now, gating: 'none', split: null, integrationCommit: null, gate: null, review: null,
  branch: 'mission/flat-run', worktree: flatWt,
  verifier: null, mergedToMain: null, brief: 'flat', paused: false, feed: [],
  agents: [{ name: 'coordinator', sessionName: 'flat-run/coordinator', role: 'coordinator', parent: null, task: '',
    status: 'idle', inTurn: false, activity: 'ready', lastInstructionBy: null, lastInstructionAt: null, branch: 'mission/flat-run',
    cwd: flatWt, sessionId: 'b0000000-0000-4000-8000-000000000003', terminalId: `${id3}:coordinator`, question: null,
    doneSummary: null, tokens: 0, contextTokens: 0, startedAt: now, transcriptPath: null, pid: null, notes: [] }]
} as unknown as SavedState['missions'][number])

const launches: string[] = []
const running = new Set<string>()
const host = {
  start: (s: { id: string }) => { launches.push(s.id); running.add(s.id) },
  kill: (id: string) => running.delete(id), killAll: () => running.clear(), pid: () => null,
  isRunning: (id: string) => running.has(id), write: () => {}
} as unknown as TerminalHost
const m = new Missions(host, () => {})

let log: string[] = []
let threw = ''
try { log = await m.restore(saved, { isOrphan: () => false, kill: () => {} }) } catch (e) { threw = String(e) }
ok('an old save loads without error', threw === '', threw)

const views = m.views()
ok('the missions come back', views.length === 3 && views.some((x) => x.name === 'old-run'), String(views.length))
const v = views.find((x) => x.name === 'old-run')!
const vs = views.find((x) => x.name === 'old-stopped')!
const coord = v.agents.find((a) => a.role === 'coordinator')!
ok('a stopped old save maps its waiting coordinator to idle', vs.agents.find((a) => a.role === 'coordinator')!.status === 'idle', vs.agents[0]?.status)
ok('the old worker comes back as a worker (its worktree is gone here, so it is not resumed)', v.agents.length === 2 && v.agents.some((a) => a.name === 'lead' && a.role === 'worker' && a.status === 'exited'), v.agents.map((a) => `${a.name}:${a.role}:${a.status}`).join())
ok('the old merged list is kept', v.merged.join() === 'lead', v.merged.join())
ok('the coordinator keeps its saved cwd (the repo root)', coord.cwd === r, coord.cwd)
ok('a relaunched coordinator is not left waiting', coord.status !== 'waiting', coord.status)
ok('the running one is relaunched, the stopped one is not', launches.includes(`${id}:coordinator`) && !launches.includes(`${id2}:coordinator`), launches.join())
ok('the mission falls back to integration/<name> as its branch', v.branch === 'integration/old-run', v.branch)
ok('…and _integration as its worktree, recreated', v.worktree === join(r, '.orc/worktrees/old-run/_integration') && existsSync(v.worktree), v.worktree)
ok('models: the old lead key becomes the worker model, the coordinator model kept', v.models.coordinator === 'sonnet' && v.models.worker === 'opus' && !('lead' in (v.models as object)), JSON.stringify(v.models))
ok('the feed keeps spawn entries and drops waiting ones', v.feed.some((f) => f.kind === 'spawn') && v.feed.every((f) => f.kind !== 'waiting') && v.feed.some((f) => f.text === 'mission started'))
ok('review is null for an old save (no checkpoints)', v.review === null)
ok('mainBranch falls back to the base branch', v.mainBranch === 'main', v.mainBranch)
const vf = views.find((x) => x.name === 'flat-run')!
ok('a flattened-build mission loads with its mission branch and worktree', vf.branch === 'mission/flat-run' && vf.worktree === flatWt && vf.merged.length === 0 && vf.agents.length === 1, `${vf.branch} ${vf.agents.length}`)
ok('…and its coordinator is relaunched in the mission worktree, which can host workers', launches.includes(`${id3}:coordinator`) && vf.agents[0].cwd === flatWt)
ok('the restore log names nothing broken', !log.some((l) => /could not/.test(l)), log.join(' | '))

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
