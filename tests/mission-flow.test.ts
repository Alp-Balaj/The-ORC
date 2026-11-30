// Free: the mission flow through Missions with fake sessions and REAL git on throwaway repos
// (orc-sandbox/.orc/flow-tests). node --no-warnings tests/mission-flow.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/flow-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
function repo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  g(r, 'init', '-q', '-b', 'main'); g(r, 'config', 'user.name', 'Test'); g(r, 'config', 'user.email', 't@localhost')
  writeFileSync(join(r, 'shared.txt'), 'one\ntwo\nthree\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')
  return r
}
const launchedArgs: string[][] = []
function world() {
  const typed: { id: string; data: string }[] = []
  const host = { start: (o: { args: string[] }) => { launchedArgs.push(o.args) }, kill: () => {}, killAll: () => {}, pid: () => null, isRunning: () => true, write: (id: string, data: string) => typed.push({ id, data }) } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  m.verify = async () => ({ ok: true, report: 'VERDICT: PASS\nMATCHES THE BRIEF: yes', promptHash: 'h' })
  return { m, typed }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hook = (m: Missions, t: string, e: Record<string, unknown>) => m.hookEvent(t, e as never)
/** The coordinator's integrate_mission calls: the first starts the Verifier, the second merges. Corrections are given (none) so no curation prompt comes back. */
async function integrateNow(m: Missions, id: string, c: string): Promise<string> {
  let msg = await m.integrateMission(c, [])
  if (/Verifier is checking/.test(msg)) { await m.runVerifier(id); msg = await m.integrateMission(c, []) }
  return msg
}

// Plan check, verify, integrate, merge to main, record --------------------------------
{
  const r = repo('plan')
  const { m, typed } = world()
  m.gateCommandFor = () => 'test -f a.txt'
  const recordsDir = join(root, 'vault', 'Missions')
  m.recordsDirFor = () => recordsDir
  const id = await m.startMission({ repoPath: r, name: 'plan', permissionMode: 'acceptEdits', gating: 'plan' })
  const c = `${id}:coordinator`
  const v = () => m.views()[0]
  ok('the mission branch and worktree are the mission\'s own', v().branch === 'mission/plan' && v().worktree === join(r, '.orc/worktrees/plan/_mission') && g(r, 'branch', '--list', 'mission/plan') !== '')
  ok('the coordinator runs in the mission worktree', v().agents[0].cwd === v().worktree, v().agents[0].cwd)
  hook(m, c, { hook_event_name: 'SessionStart' })
  hook(m, c, { hook_event_name: 'UserPromptSubmit', prompt: 'make a.txt and b.txt' })
  ok('propose_split returns pending at once', /Pending/.test(m.proposeSplit(c, 'two files', [{ name: 'a', task: 'a.txt' }, { name: 'b', task: 'b.txt' }])))
  // Approve while the coordinator is still finishing its turn: the note is queued, then typed once Stop arrives.
  m.decideSplit(id, true, 'keep it tiny')
  ok('approval while busy is queued, not typed', !typed.some((t) => t.id === c))
  hook(m, c, { hook_event_name: 'Stop' })
  await sleep(1500)
  const toCoord = typed.filter((t) => t.id === c).map((t) => t.data).join('')
  ok('approval is typed into the idle coordinator, then Enter', toCoord.includes('[The ORC] The human approved your split') && toCoord.endsWith('\r'), JSON.stringify(toCoord.slice(-60)))
  hook(m, c, { hook_event_name: 'UserPromptSubmit', prompt: '[The ORC] The human approved your split.' })
  ok('an [The ORC] prompt is not steering', !v().feed.some((f) => f.kind === 'steer'))

  writeFileSync(join(v().worktree, 'a.txt'), 'hello\n'); writeFileSync(join(v().worktree, 'b.txt'), 'world\n')
  const first = await m.integrateMission(c)
  ok('the first integrate_mission commits and starts the Verifier', /Verifier is checking/.test(first), first)
  ok('the commit is on the mission branch, not the owner checkout', g(r, 'log', '-1', '--format=%B', 'mission/plan').includes('ORC-Agent: plan/coordinator') && !existsSync(join(r, 'a.txt')))
  await m.runVerifier(id)
  ok('the Verifier ran on the commit', v().verifier?.status === 'done' && v().verifier?.integrationCommit === v().integrationCommit && v().feed.some((f) => f.kind === 'verifier'), JSON.stringify(v().verifier?.status))
  ok('the gate ran on the committed result', (await sleep(300), v().gate?.ok === true), JSON.stringify(v().gate))
  const second = await m.integrateMission(c, [])
  ok('the second call merges into the ORC branch', v().integrated?.integrationCommit === v().integrationCommit && v().state === 'running', second)
  ok('…still not on main', !existsSync(join(r, 'a.txt')))
  const d = await m.missionDiff(id)
  ok('the mission diff still shows its files once integrated', d?.files.map((f) => f.path).sort().join() === 'a.txt,b.txt', d?.files.map((f) => f.path).join())
  writeFileSync(join(r, 'shared.txt'), 'dirty\n')
  const refused = await m.mergeToMain(r)
  ok('merge to main refuses a dirty checkout, says why', !refused.ok && /uncommitted/.test(refused.message))
  g(r, 'checkout', '-q', '--', 'shared.txt')
  const wt = v().worktree
  const merged = await m.mergeToMain(r)
  ok('merge to main fast-forwards and cleans up', merged.ok && existsSync(join(r, 'a.txt')) && existsSync(join(r, 'b.txt')) && !existsSync(wt) && g(r, 'branch', '--list', 'mission/*') === '', merged.message)
  ok('merged mission cleared out after merge', !m.views().some((x) => x.id === id) && /Cleared 1 merged mission/.test(merged.message), merged.message)
  const notes = readdirSync(recordsDir)
  const note = notes.length === 1 ? readFileSync(join(recordsDir, notes[0]), 'utf8') : ''
  ok('one mission record note, dated and named', /^\d{4}-\d{2}-\d{2} - plan\.md$/.test(notes[0] ?? ''), notes.join())
  ok('the record holds brief, split, Verifier and the merge', ['## Brief', 'make a.txt and b.txt', '## Approved split', '## Verifier report', 'Template sha256', '## Merged into main', 'AI-generated'].every((x) => note.includes(x)), note.length + ' chars')
  ok('the merged record ends with Outcome "merged"', /## Outcome[^\n]*\n\nmerged/.test(note))
  // The next mission's coordinator is pointed at this record and may read it without a prompt.
  const next = await m.startMission({ repoPath: r, name: 'plan2', permissionMode: 'acceptEdits' })
  ok('no check is the default', m.views().find((x) => x.id === next)!.gating === 'none')
  const launched = launchedArgs.at(-1) ?? []
  const settingsArg = launched[launched.indexOf('--settings') + 1] ?? ''
  const sys = launched[launched.indexOf('--append-system-prompt') + 1] ?? ''
  ok('a new coordinator is told about earlier mission records', sys.includes(recordsDir) && sys.includes(JSON.stringify(notes[0] ?? '?')))
  ok('…and may read the records folder', settingsArg.includes(`Read(/${recordsDir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_x, d) => '/' + d.toLowerCase())}/**)`), settingsArg.slice(0, 200))
  m.stopMission(next)
}

// Checkpointed: the diff waits for review; request changes; approve ------------------------
{
  const r = repo('check')
  const { m } = world()
  const id = await m.startMission({ repoPath: r, name: 'chk', permissionMode: 'acceptEdits', gating: 'checkpointed' })
  const c = `${id}:coordinator`
  const v = () => m.views()[0]
  writeFileSync(join(v().worktree, 'a.txt'), 'hi\n')
  const waiting = await integrateNow(m, id, c)
  ok('checkpointed: the merge waits for the human\'s review', /review/.test(waiting) && v().review?.status === 'pending' && v().merged?.length === undefined && !existsSync(join(r, 'a.txt')) && v().integrated === null, waiting)
  const diff = await m.missionDiff(id)
  ok('the mission diff is available for review', diff?.files[0]?.path === 'a.txt')
  m.requestChanges(id, 'add a newline at the end')
  ok('requesting changes clears the review', v().review === null)
  writeFileSync(join(v().worktree, 'a.txt'), 'hi\nthere\n')
  await integrateNow(m, id, c)
  ok('after the change the review is pending again', v().review?.status === 'pending')
  await m.approveReview(id)
  ok('approve merges the reviewed commit into the ORC branch', v().integrated?.integrationCommit === v().integrationCommit && g(r, 'ls-tree', '--name-only', 'orc-integration', 'a.txt') === 'a.txt')
  m.stopMission(id)
}

// Mission-level conflict: the second mission cannot integrate, and nothing changes -----------
{
  const r = repo('conflict')
  const { m } = world()
  m.useMergeAgent = false // no merge agent: the coordinator is told the conflicting files
  const a = await m.startMission({ repoPath: r, name: 'conf-a', permissionMode: 'acceptEdits', gating: 'none' })
  const b = await m.startMission({ repoPath: r, name: 'conf-b', permissionMode: 'acceptEdits', gating: 'none' })
  const view = (id: string) => m.views().find((x) => x.id === id)!
  writeFileSync(join(view(a).worktree, 'shared.txt'), 'one\nA\nthree\n')
  ok('the first mission integrates', /Integrated|integrated/.test(await integrateNow(m, a, `${a}:coordinator`)))
  const before = g(r, 'rev-parse', 'orc-integration')
  writeFileSync(join(view(b).worktree, 'shared.txt'), 'one\nB\nthree\n')
  const res = await integrateNow(m, b, `${b}:coordinator`)
  ok('the conflicting mission is refused, naming the file', /shared\.txt/.test(res) && view(b).integrateError?.files.join() === 'shared.txt', res)
  ok('…the ORC branch and the mission worktree are unchanged', g(r, 'rev-parse', 'orc-integration') === before && !/<<<<<<</.test(readFileSync(join(view(b).worktree, 'shared.txt'), 'utf8')))
}

// Parallel missions: queued ones integrate on their own, one Merge to main takes them ---------
{
  const r = repo('parallel')
  const { m } = world()
  const start = async (name: string, queued: boolean): Promise<string> => m.startMission({ repoPath: r, name, permissionMode: 'acceptEdits', ...(queued ? { queueItemId: `q-${name}` } : {}) })
  const a = await start('par-a', true)
  const b = await start('par-b', true)
  const c = await start('par-c', false)
  const view = (id: string) => m.views().find((x) => x.id === id)
  for (const [id, file] of [[a, 'a.txt'], [b, 'b.txt'], [c, 'c.txt']] as const) {
    writeFileSync(join(view(id)!.worktree, file), `${file}\n`)
  }
  for (const id of [a, b]) {
    await m.integrateMission(`${id}:coordinator`)
    await m.runVerifier(id)
  }
  ok('queued missions integrate on their own once the Verifier passes', !!view(a)?.integrated && !!view(b)?.integrated, `${!!view(a)?.integrated} ${!!view(b)?.integrated}`)
  ok('both are on the ORC branch', ['a.txt', 'b.txt'].every((f) => g(r, 'ls-tree', '--name-only', 'orc-integration', f) === f))
  const res = await m.mergeToMain(r)
  ok('one Merge to main brings every integrated mission to main', res.ok && existsSync(join(r, 'a.txt')) && existsSync(join(r, 'b.txt')) && /Cleared 2/.test(res.message), res.message)
  ok('the mission not integrated keeps running and stays out of main', view(c)?.state === 'running' && !existsSync(join(r, 'c.txt')))
  ok('…and can still be integrated afterwards', /integrated|Integrated/.test(await integrateNow(m, c, `${c}:coordinator`)) && g(r, 'ls-tree', '--name-only', 'orc-integration', 'c.txt') === 'c.txt')
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
