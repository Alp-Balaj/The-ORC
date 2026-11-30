// Free: workers merge into the mission branch; two workers editing the same file start a merge agent,
// and a merge agent's resolution lands. Real git on throwaway repos. node --no-warnings tests/worker-merge.test.ts
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'
import { recordOutcome } from '../src/main/records.ts'
import { shownAgents } from '../src/shared/types.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/merge-tests')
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
  const killed: string[] = []
  const typed: { id: string; data: string }[] = []
  const running = new Set<string>()
  const host = {
    start: (s: { id: string; args: string[] }) => { launches.push(s.id); args[s.id] = s.args; running.add(s.id) },
    kill: (id: string) => { killed.push(id); running.delete(id) }, killAll: () => running.clear(), pid: () => null,
    isRunning: (id: string) => running.has(id), write: (id: string, data: string) => typed.push({ id, data })
  } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  m.verify = async () => ({ ok: true, report: 'VERDICT: PASS', promptHash: 'h' }) // never a billed claude -p
  return { m, launches, args, killed, typed }
}
const hook = (m: Missions, t: string, e: Record<string, unknown>) => m.hookEvent(t, e as never)

{
  const r = repo('merge')
  const { m, launches, args } = world()
  const id = await m.startMission({ repoPath: r, name: 'wm', permissionMode: 'acceptEdits', gating: 'none' })
  const c = `${id}:coordinator`
  const agent = (n: string) => m.views()[0].agents.find((x) => x.name === n)!
  await m.spawnAgent(c, 'a', 'edit x'); await m.spawnAgent(c, 'b', 'edit x too')
  const sys = (n: string) => { const a = args[`${id}:${n}`] ?? []; return a[a.indexOf('--append-system-prompt') + 1] ?? '' }
  const sets = (n: string) => { const a = args[`${id}:${n}`] ?? []; return a[a.indexOf('--settings') + 1] ?? '' }
  ok('workers start from the mission branch, in their own worktrees', agent('a').cwd !== m.views()[0].worktree && agent('a').branch !== m.views()[0].branch)
  ok('a worker gets the worker prompt, not the coordinator one', /You are the worker/.test(sys('a')) && /You are the coordinator/.test(sys('coordinator')))
  ok('the coordinator prompt says to spawn workers, never to use subagents', /spawn_agent/.test(sys('coordinator')) && /Never use Claude Code subagents/.test(sys('coordinator')))
  ok('every mission session denies the Agent tool', ['coordinator', 'a'].every((n) => /"Agent"/.test(sets(n)) && /"Task"/.test(sets(n))))
  ok('a worker may not spawn', /Only the coordinator starts workers/.test(await m.spawnAgent(`${id}:a`, 'z', 'x')))
  writeFileSync(join(agent('a').cwd, 'x.txt'), 'from a\n')
  writeFileSync(join(agent('b').cwd, 'x.txt'), 'from b\n')
  m.reportDone(`${id}:a`, 'a'); await m.gitWork
  ok('the first worker merges into the mission branch', agent('a').merge === 'merged' && m.views()[0].merged.join() === 'a' && !!m.views()[0].integrationCommit)
  m.reportDone(`${id}:b`, 'b'); await m.gitWork
  ok('the second conflicts and a merge agent starts', agent('b').merge === 'conflict' && launches.some((l) => /merge-b/.test(l)), launches.join())
  const mg = m.views()[0].agents.find((x) => x.role === 'merger')
  ok('the merge agent is a merger with the merge prompt', !!mg && /merge agent/.test(sys(mg!.name)))
  writeFileSync(join(mg!.cwd, 'x.txt'), 'from a and b\n')
  m.reportDone(`${id}:${mg!.name}`, 'combined'); await m.gitWork
  ok('the resolution lands: b is merged', agent('b').merge === 'merged' && m.views()[0].merged.join() === 'a,b', agent('b').merge ?? '')
  ok('the mission worktree has the resolved file', readFileSync(join(m.views()[0].worktree, 'x.txt'), 'utf8') === 'from a and b\n')
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
