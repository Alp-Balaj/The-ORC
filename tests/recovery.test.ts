// Free: M4 in Missions with fake sessions and real git: save → restore (resume), Pause holds
// deliveries and interrupts a running turn, the live-agent cap. node --no-warnings tests/recovery.test.ts
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/recovery-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
function repo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  g(r, 'init', '-q', '-b', 'main'); g(r, 'config', 'user.name', 'T'); g(r, 'config', 'user.email', 't@l')
  writeFileSync(join(r, 'x.txt'), 'x\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')
  return r
}
const transcript = fileURLToPath(new URL('fixtures/transcript-worker.jsonl', import.meta.url))
function world() {
  const launches: { id: string; args: string[] }[] = []
  const typed: { id: string; data: string }[] = []
  const running = new Set<string>()
  const host = {
    start: (s: { id: string; args: string[] }) => { launches.push({ id: s.id, args: s.args }); running.add(s.id) },
    kill: (id: string) => running.delete(id), killAll: () => running.clear(), pid: () => 4242,
    isRunning: (id: string) => running.has(id), write: (id: string, data: string) => typed.push({ id, data })
  } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  m.verify = async () => ({ ok: true, report: 'VERDICT: PASS', promptHash: 'h' }) // never a billed claude -p
  return { m, launches, typed }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hook = (m: Missions, t: string, e: Record<string, unknown>) => m.hookEvent(t, e as never)

// Save → restore ---------------------------------------------------------------
const r = repo('persist')
const w1 = world()
const id = await w1.m.startMission({ repoPath: r, name: 'smoke-persist', permissionMode: 'acceptEdits', gating: 'none' })
const c = `${id}:coordinator`
hook(w1.m, c, { hook_event_name: 'SessionStart', transcript_path: transcript })
hook(w1.m, c, { hook_event_name: 'UserPromptSubmit', prompt: 'two files please', transcript_path: transcript })
hook(w1.m, c, { hook_event_name: 'PreToolUse', tool_name: 'Write' })
w1.m.askHuman(c, 'Which colour?')
const saved = JSON.parse(JSON.stringify(w1.m.snapshot()))
ok('the snapshot carries no bearer tokens', !JSON.stringify(saved).match(/"token":"[0-9a-f]{48}"/) && !JSON.stringify(saved).includes('"token"'))

const w2 = world()
const killed: number[] = []
const log = await w2.m.restore(saved, { isOrphan: (pid, sid) => pid === 4242 && sid === saved.missions[0].agents[0].sessionId, kill: (pid) => killed.push(pid) })
const v = () => w2.m.views()[0]
ok('the mission comes back with its coordinator', v()?.agents.length === 1, log.join(' | '))
ok('an orphan still carrying the session id is killed (and only that one)', killed.length === 1)
const argsOf = (agent: string) => w2.launches.find((l) => l.id === `${id}:${agent}`)?.args ?? []
const coord = () => v().agents.find((x) => x.role === 'coordinator')!
ok('the coordinator is resumed with --resume <session id>', argsOf('coordinator').join(' ').includes(`--resume ${coord().sessionId}`) && !argsOf('coordinator').includes('--session-id'))
ok('a pending question survives the restart', coord().status === 'needs-you' && !!coord().question)
ok('a turn cut off by the restart is over: working → idle, the question aside', coord().status !== 'working')
ok('the feed says it resumed', v().feed.some((f) => f.kind === 'orc' && /resumed/.test(f.text)))
await w2.m.restore(saved, { isOrphan: () => false, kill: () => {} })
ok('restoring twice is a no-op', w2.m.views().length === 1)

// Pause -------------------------------------------------------------------------
{
  const r2 = repo('pause')
  const { m, typed } = world()
  const pid = await m.startMission({ repoPath: r2, name: 'smoke-pause', permissionMode: 'acceptEdits', gating: 'none' })
  const pc = `${pid}:coordinator`
  hook(m, pc, { hook_event_name: 'SessionStart' })
  hook(m, pc, { hook_event_name: 'UserPromptSubmit', prompt: 'x' })
  m.pauseMission(pid)
  ok('pause sends Esc to a coordinator mid-turn', typed.some((t) => t.id === pc && t.data === '\x1b'))
  const before = typed.length
  ok('a message from The ORC is accepted while paused', m.messageCoordinator(pid, '[The ORC] hello'))
  ok('pause holds the delivery', typed.length === before)
  hook(m, pc, { hook_event_name: 'Stop' })
  ok('still held after the turn ends', typed.length === before)
  m.resumeMission(pid); await sleep(1500)
  ok('resume delivers the held message', typed.some((t) => t.id === pc && t.data.includes('[The ORC] hello')))
  ok('resume leaves the mission running', m.views()[0].paused === false && m.views()[0].state === 'running')

  // A restart while paused keeps it paused
  m.pauseMission(pid)
  const snap = JSON.parse(JSON.stringify(m.snapshot()))
  const w = world()
  await w.m.restore(snap, { isOrphan: () => false, kill: () => {} })
  ok('a restart while paused stays paused', w.m.views()[0].paused === true)
  w.m.resumeMission(pid)
  ok('…and resume after the restart unpauses it', w.m.views()[0].paused === false)
}

// Live-agent cap ------------------------------------------------------------------
{
  const r3 = repo('cap')
  const { m } = world()
  m.liveLimitFor = () => 1
  const cid = await m.startMission({ repoPath: r3, name: 'smoke-cap', permissionMode: 'acceptEdits', gating: 'none' })
  let threw = ''
  try { await m.startMission({ repoPath: r3, name: 'smoke-cap2', permissionMode: 'acceptEdits' }) } catch (e) { threw = String(e) }
  ok('a new mission in a full space is refused, with the numbers', /live agents/.test(threw), threw)
  m.stopMission(cid)
  const again = await m.startMission({ repoPath: r3, name: 'smoke-cap3', permissionMode: 'acceptEdits' })
  ok('a stopped mission frees its slot', !!again)
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
