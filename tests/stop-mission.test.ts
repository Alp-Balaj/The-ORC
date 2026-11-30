// Free: stopping a mission stops its coordinator; Restart brings it back with its conversation;
// a stopped mission's record says so. Fake sessions, real git on throwaway repos
// (orc-sandbox/.orc/stop-tests). node --no-warnings tests/stop-mission.test.ts
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'
import { recordOutcome } from '../src/main/records.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/stop-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
function repo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  g(r, 'init', '-q', '-b', 'main'); g(r, 'config', 'user.name', 'T'); g(r, 'config', 'user.email', 't@l')
  writeFileSync(join(r, 'x.txt'), 'x\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')
  return r
}
function world() {
  const launches: string[] = []
  const args: Record<string, string[]> = {}
  const typed: { id: string; data: string }[] = []
  const running = new Set<string>()
  const host = {
    start: (s: { id: string; args: string[] }) => { launches.push(s.id); args[s.id] = s.args; running.add(s.id) },
    kill: (id: string) => { running.delete(id) }, killAll: () => running.clear(), pid: () => null,
    isRunning: (id: string) => running.has(id), write: (id: string, data: string) => typed.push({ id, data })
  } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  m.verify = async () => ({ ok: true, report: 'VERDICT: PASS', promptHash: 'h' }) // never a billed claude -p
  return { m, launches, args, typed }
}
const hook = (m: Missions, t: string, e: Record<string, unknown>) => m.hookEvent(t, e as never)

// Stop, then Restart ----------------------------------------------------------------------
{
  const transcript = fileURLToPath(new URL('fixtures/transcript-worker.jsonl', import.meta.url))
  const r = repo('restart')
  const { m, launches, args, typed } = world()
  const id = await m.startMission({ repoPath: r, name: 'smoke-restart', permissionMode: 'acceptEdits', gating: 'none' })
  const c = `${id}:coordinator`
  const v = () => m.views()[0]
  hook(m, c, { hook_event_name: 'SessionStart', transcript_path: transcript })
  hook(m, c, { hook_event_name: 'UserPromptSubmit', prompt: 'go' })
  m.stopMission(id)
  ok('stop ends the mission and its coordinator', v().state === 'stopped' && v().agents[0].status === 'exited')
  const before = typed.length
  ok('a stopped coordinator is not typed into', m.messageCoordinator(id, 'late') === false && typed.length === before)
  launches.length = 0
  await m.restartMission(id)
  ok('restart puts the mission back to running', v().state === 'running')
  ok('…and relaunches the coordinator', launches.includes(c), launches.join())
  ok('…resuming its conversation', (args[c] ?? []).includes('--resume'))
  ok('…and not in a stopped state', v().agents[0].status !== 'exited', v().agents[0].status)
  ok('the feed says the mission restarted', v().feed.some((f) => /mission restarted/.test(f.text)))
  m.stopMission(id)
  m.liveLimitFor = () => 0
  let threw = ''
  try { await m.restartMission(id) } catch (e) { threw = String(e) }
  ok("restart respects the space's live-agent cap", /live agents/.test(threw) && v().state === 'stopped', threw)
}

// A stopped mission's record says so -------------------------------------------------------
{
  const r = repo('outcome')
  const { m } = world()
  const recordsDir = join(root, 'records')
  m.recordsDirFor = () => recordsDir
  const id = await m.startMission({ repoPath: r, name: 'smoke-outcome', permissionMode: 'acceptEdits', gating: 'none' })
  const res = m.stopMissionRecorded(id)
  const noteFile = res?.record ?? ''
  const note = noteFile ? readFileSync(noteFile, 'utf8') : ''
  ok('stopMissionRecorded writes Outcome "stopped"', /## Outcome[^\n]*\n\nstopped/.test(note), note.slice(-200))
  ok('recordOutcome reads "stopped"', recordOutcome(noteFile) === 'stopped')
  m.stopMissionRecorded(id)
  ok('stopping twice does not add a second Outcome', (readFileSync(noteFile, 'utf8').match(/## Outcome/g) ?? []).length === 1)
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
