// Free: a save from before the team-lead layer was removed loads: the lead is dropped, "waiting"
// becomes idle, the coordinator keeps its saved cwd, and the mission falls back to its legacy
// integration/<name> branch and _integration worktree. node --no-warnings tests/compat-load.test.ts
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
ok('the missions come back', views.length === 2 && views.some((x) => x.name === 'old-run'), String(views.length))
const v = views.find((x) => x.name === 'old-run')!
const vs = views.find((x) => x.name === 'old-stopped')!
ok('a stopped old save maps its waiting coordinator to idle', vs.agents[0].status === 'idle' && vs.agents.length === 1, vs.agents[0]?.status)
ok('the lead is dropped: only the coordinator comes back', v.agents.length === 1 && v.agents[0].name === 'coordinator' && v.agents.every((a) => a.role !== 'worker'), v.agents.map((a) => `${a.name}:${a.role}`).join())
const coord = v.agents[0]
ok('the coordinator keeps its saved cwd (the repo root)', coord.cwd === r, coord.cwd)
ok('a relaunched coordinator is not left waiting', coord.status !== 'waiting', coord.status)
ok('the running one is relaunched, the stopped one is not', launches.includes(`${id}:coordinator`) && !launches.includes(`${id2}:coordinator`), launches.join())
ok('the mission falls back to integration/<name> as its branch', v.branch === 'integration/old-run', v.branch)
ok('…and _integration as its worktree, recreated', v.worktree === join(r, '.orc/worktrees/old-run/_integration') && existsSync(v.worktree), v.worktree)
ok('models: the old lead key is gone, the coordinator model kept', v.models.coordinator === 'sonnet' && !('lead' in (v.models as object)), JSON.stringify(v.models))
ok('the feed drops spawn and waiting entries, keeps the rest', v.feed.every((f) => f.kind !== 'spawn' && f.kind !== 'waiting') && v.feed.some((f) => f.text === 'mission started'))
ok('review is null for an old save (no checkpoints)', v.review === null)
ok('mainBranch falls back to the base branch', v.mainBranch === 'main', v.mainBranch)
ok('the restore log names nothing broken', !log.some((l) => /could not/.test(l)), log.join(' | '))

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
