// Free: real git on throwaway repos under orc-sandbox/.orc/git-tests (excluded from the sandbox).
// node --no-warnings tests/mission-git.test.ts
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { OrcBranch, combinedDiff, commitAll, cleanupMission, ensureMissionWorktree, ensureOrcBranch, integrateIntoOrc, mergeOrcToMain, missionRef, orcDiff, runGate } from '../src/main/mission-git.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/git-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()

function repo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  g(r, 'init', '-q', '-b', 'main')
  g(r, 'config', 'user.name', 'Test'); g(r, 'config', 'user.email', 't@localhost')
  writeFileSync(join(r, 'shared.txt'), 'one\ntwo\nthree\n')
  g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')
  return r
}

/** A mission's worktree on its own branch, with `file` written and committed there (the coordinator's work). */
async function mission(r: string, name: string, base: string, files: Record<string, string>): Promise<{ ref: ReturnType<typeof missionRef>; sha: string | null }> {
  const ref = missionRef(r, name)
  const path = await ensureMissionWorktree(r, ref, base)
  for (const [f, text] of Object.entries(files)) writeFileSync(join(path, f), text)
  return { ref, sha: await commitAll(r, path, `${name}: work`) }
}

// Happy path: one mission, repeated commit, gate, integrate, merge to main, cleanup ---------
{
  const r = repo('happy')
  const { ref, sha } = await mission(r, 'm', 'main', { 'a.txt': 'hello\n', 'b.txt': 'world\n' })
  ok('the mission commits its worktree', !!sha)
  ok('a repeated commit with nothing new commits nothing', (await commitAll(r, ref.path, 'again')) === null)
  ok('the owner checkout is untouched', !existsSync(join(r, 'a.txt')) && g(r, 'status', '--porcelain') === '')
  ok('ensureMissionWorktree is idempotent', (await ensureMissionWorktree(r, ref, 'main')) === ref.path && g(r, 'branch', '--list', ref.branch) !== '')
  const d = await combinedDiff(r, ref, 'main')
  ok('combined diff lists both files', d.files.map((f) => f.path).sort().join() === 'a.txt,b.txt', d.files.map((f) => f.path).join())
  ok('combined diff has a patch', d.patch.includes('+hello') && d.patch.includes('+world'))
  const gate = await runGate(ref.path, 'test -f a.txt && test -f b.txt')
  ok('gate passes on the mission worktree', gate.ok)
  const bad = await runGate(ref.path, 'echo broken >&2; exit 3')
  ok('a failing gate reports its exit code and output', !bad.ok && bad.exitCode === 3 && bad.output.includes('broken'))

  ok('integrating creates the ORC branch from main', (await integrateIntoOrc(r, ref, 'main')).kind === 'merged' && g(r, 'branch', '--list', OrcBranch) !== '')
  ok('integrating again is up to date', (await integrateIntoOrc(r, ref, 'main')).kind === 'up-to-date')
  ok('the ORC diff lists both files', (await orcDiff(r, 'main')).files.map((f) => f.path).sort().join() === 'a.txt,b.txt')
  writeFileSync(join(r, 'shared.txt'), 'dirty\n')
  const dirty = await mergeOrcToMain(r, 'main')
  ok('merge to main refuses a dirty checkout', !dirty.ok && /uncommitted/.test(dirty.ok ? '' : dirty.reason))
  g(r, 'checkout', '-q', '--', 'shared.txt')
  const done = await mergeOrcToMain(r, 'main')
  ok('merge to main fast-forwards to the ORC branch', done.ok && existsSync(join(r, 'a.txt')) && existsSync(join(r, 'b.txt')))
  const again = await mergeOrcToMain(r, 'main')
  ok('merge to main with nothing new says so', !again.ok && /Nothing on/.test(again.ok ? '' : again.reason))
  await cleanupMission(r, ref)
  ok('cleanup removes the mission worktree and branch', !existsSync(ref.path) && g(r, 'branch', '--list', 'mission/*', 'orc-merge/*') === '')
  ok('the ORC branch stays', g(r, 'branch', '--list', OrcBranch) !== '')
}

// Two missions in parallel, and main moved ---------------------------------------------------
{
  const r = repo('moved')
  await ensureOrcBranch(r, 'main')
  const p1 = await mission(r, 'p1', OrcBranch, { 'p1.txt': 'p1\n' })
  const p2 = await mission(r, 'p2', OrcBranch, { 'p2.txt': 'p2\n' })
  ok('both parallel missions committed', !!p1.sha && !!p2.sha)
  ok('the first parallel mission integrates', (await integrateIntoOrc(r, p1.ref, 'main')).kind === 'merged')
  ok('the second one integrates too, though the ORC branch moved', (await integrateIntoOrc(r, p2.ref, 'main')).kind === 'merged')
  writeFileSync(join(r, 'other.txt'), 'y\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'someone else')
  const res = await mergeOrcToMain(r, 'main')
  ok('merge to main catches up with a moved main, then merges', res.ok && ['p1.txt', 'p2.txt', 'other.txt'].every((f) => existsSync(join(r, f))), res.ok ? '' : res.reason)
  ok('…and leaves the ORC worktree clean', g(join(r, '.orc/worktrees/_orc'), 'status', '--porcelain') === '')
  writeFileSync(join(r, 'later.txt'), 'z\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'later')
  await ensureOrcBranch(r, 'main')
  ok('the ORC branch fast-forwards to main when it has nothing new', g(r, 'rev-parse', OrcBranch) === g(r, 'rev-parse', 'main'))
  g(r, 'checkout', '-q', '-b', 'feature')
  const res2 = await mergeOrcToMain(r, 'main')
  ok('merge to main refuses when the checkout is on another branch', !res2.ok && /not "main"/.test(res2.ok ? '' : res2.reason))
}

// Conflicts between missions, and with main ---------------------------------------------------
{
  const r = repo('orc-conflict')
  await ensureOrcBranch(r, 'main')
  const q1 = await mission(r, 'q1', OrcBranch, { 'shared.txt': 'one\nQ1\nthree\n' })
  const q2 = await mission(r, 'q2', OrcBranch, { 'shared.txt': 'one\nQ2\nthree\n' })
  await integrateIntoOrc(r, q1.ref, 'main')
  const before = g(r, 'rev-parse', OrcBranch)
  const res = await integrateIntoOrc(r, q2.ref, 'main')
  ok('a conflict with the ORC branch is reported with its files', res.kind === 'conflict' && res.files.join() === 'shared.txt', JSON.stringify(res))
  ok('…and leaves the ORC branch and worktree as they were', g(r, 'rev-parse', OrcBranch) === before && g(join(r, '.orc/worktrees/_orc'), 'status', '--porcelain') === '')
  writeFileSync(join(r, 'shared.txt'), 'one\nMAIN\nthree\n'); g(r, 'commit', '-qam', 'owner edit')
  const mainBefore = g(r, 'rev-parse', 'main')
  const res2 = await mergeOrcToMain(r, 'main')
  ok('a main that conflicts with the ORC branch is refused, naming the files', !res2.ok && (res2.ok ? [] : res2.files ?? []).join() === 'shared.txt', res2.ok ? '' : res2.reason)
  ok('…and nothing changed on main or the ORC branch', g(r, 'rev-parse', 'main') === mainBefore && g(r, 'rev-parse', OrcBranch) === before && g(join(r, '.orc/worktrees/_orc'), 'status', '--porcelain') === '')
}

// The integrate screen keeps showing the mission's changes after integration ----------------------
{
  const r = repo('integdiff')
  await ensureOrcBranch(r, 'main')
  const m = await mission(r, 'm', OrcBranch, { 'a.txt': 'hello\n' })
  const pre = await combinedDiff(r, m.ref, OrcBranch)
  ok('before integration the diff shows the file', pre.files.length === 1 && pre.commits > 0)
  const res = await integrateIntoOrc(r, m.ref, 'main')
  const first = res.kind === 'merged' ? res.commit : null
  const empty = await combinedDiff(r, m.ref, OrcBranch)
  ok('against the ORC branch alone it is empty once integrated (the bug)', empty.files.length === 0)
  const post = await combinedDiff(r, m.ref, OrcBranch, first)
  ok('with the first integration it still shows files, patch and commits', post.files.length === 1 && post.files[0].path === 'a.txt' && post.patch.includes('+hello') && post.commits > 0)
  // more work committed after the integration: the diff covers all of it
  await mission(r, 'm', OrcBranch, { 'b.txt': 'world\n' })
  const both = await combinedDiff(r, m.ref, OrcBranch, first)
  ok('later commits are added to it', both.files.length === 2)
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
