import { githubGitArgs } from './github-account.ts'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { shareCodegraph } from './codegraph.ts'
import { ensureOrcExcluded } from './git-worktrees.ts'

/** Git for missions. The app owns git: agents never commit. Every call in one repository is
 *  serialized (two workers finishing at once would otherwise race on index locks), times
 *  out, and never prompts. */

export class GitError extends Error {
  readonly stderr: string
  readonly code: number | null
  constructor(message: string, stderr: string, code: number | null) {
    super(message)
    this.stderr = stderr
    this.code = code
  }
}

const queues = new Map<string, Promise<unknown>>()

/** Runs `fn` after every earlier call for the same repo has finished. */
export function serialized<T>(repo: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(repo) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  queues.set(repo, next.catch(() => {}))
  return next
}

export function git(cwd: string, args: string[], opts: { timeoutMs?: number; allowFail?: boolean } = {}): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: opts.timeoutMs ?? 60_000,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' }
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
        if (err && !opts.allowFail) reject(new GitError(`git ${args.join(' ')}: ${stderr.trim() || err.message}`, stderr, code))
        else resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code })
      }
    )
  })
}

/** Commits use the repo's own identity; if it has none, The ORC's. */
async function identityArgs(cwd: string): Promise<string[]> {
  const name = await git(cwd, ['config', 'user.name'], { allowFail: true })
  const email = await git(cwd, ['config', 'user.email'], { allowFail: true })
  return [
    ...(name.stdout ? [] : ['-c', 'user.name=The ORC']),
    ...(email.stdout ? [] : ['-c', 'user.email=orc@localhost'])
  ]
}

/** Commits everything in a worktree. Returns the new commit, or null when there was nothing
 *  to commit (a repeated or empty report_done is not an error). */
export async function commitAll(repo: string, worktree: string, message: string): Promise<string | null> {
  return serialized(repo, async () => {
    await git(worktree, ['add', '-A'])
    const staged = await git(worktree, ['diff', '--cached', '--quiet'], { allowFail: true })
    // A conflict resolved in favour of the worker's own version stages nothing, but the merge
    // still has to be concluded, or the retry loops forever.
    const merging = (await git(worktree, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0
    if (staged.code === 0 && !merging) return null
    await git(worktree, [...(await identityArgs(worktree)), 'commit', '-q', '--no-verify', '-m', message])
    return (await git(worktree, ['rev-parse', 'HEAD'])).stdout
  })
}

const normPath = (p: string): string => {
  const n = resolve(p).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? n.toLowerCase() : n
}

/** Worktree dirs under <repo>/.orc/worktrees: `_orc`, `<mission>/_integration`, `<mission>/<worker>`,
 *  `<mission>/_merge-*`. Only dirs holding a `.git` file count. */
function orcWorktreeDirs(repo: string): string[] {
  const root = join(repo, '.orc', 'worktrees')
  const out: string[] = []
  const warnUnlessMissing = (what: string, p: string, err: unknown): void => {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') console.warn(`${what} ${p} failed (${code ?? 'unknown'}); skipping`, err)
  }
  const subdirs = (d: string): string[] => {
    try { return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(d, e.name)) } catch (err) { warnUnlessMissing('listing worktree dir', d, err); return [] }
  }
  const isWt = (d: string): boolean => { try { return statSync(join(d, '.git')).isFile() } catch (err) { warnUnlessMissing('checking worktree .git in', d, err); return false } }
  for (const d of subdirs(root)) {
    if (isWt(d)) out.push(d)
    else for (const s of subdirs(d)) if (isWt(s)) out.push(s)
  }
  return out
}

/** True when a worktree's `.git` file or its `.git/worktrees/<name>/gitdir` link no longer
 *  matches where the worktree and repo really are (the repo folder was moved or renamed). Pure
 *  file reads, no git. */
function worktreeStale(repo: string, dir: string): boolean {
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))
    if (!m) return true
    const adminDir = resolve(dir, m[1])
    if (!normPath(adminDir).startsWith(`${normPath(join(repo, '.git', 'worktrees'))}/`)) return true
    const link = readFileSync(join(adminDir, 'gitdir'), 'utf8').trim()
    return normPath(link) !== normPath(join(dir, '.git'))
  } catch (err) {
    // A missing .git file is the normal stale case; anything else is worth a trace.
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error(`mission-git: worktreeStale could not check ${dir} (repo ${repo}); treating it as stale:`, err)
    }
    return true
  }
}

/** Repairs worktrees whose recorded paths went stale after the repo folder moved or was renamed.
 *  Cheap when nothing is stale (no git spawned). Call inside serialized() or while nothing else
 *  runs git in the repo; it never nests serialized() itself. */
export async function repairWorktrees(repo: string): Promise<void> {
  const stale = orcWorktreeDirs(repo).filter((d) => worktreeStale(repo, d))
  if (stale.length === 0) return
  await git(repo, ['worktree', 'repair', ...stale], { allowFail: true })
  await git(repo, ['worktree', 'prune'], { allowFail: true })
}

/** Startup entry point: same as repairWorktrees, under the repo's lock. */
export function repairWorktreesSerialized(repo: string): Promise<void> {
  return serialized(repo, () => repairWorktrees(repo))
}

/** Call inside serialized(). Makes sure `path` is a working worktree of `branch`: repairs stale
 *  links first; one that is still broken is removed and recreated from its branch (the branch and
 *  its commits are never touched). Returns true when it recreated the worktree. */
async function ensureHealthyWorktree(repo: string, path: string, branch: string): Promise<boolean> {
  if (!existsSync(path)) return false
  await repairWorktrees(repo)
  if ((await git(path, ['rev-parse', '--git-dir'], { allowFail: true })).code === 0) return false
  await git(repo, ['worktree', 'remove', '--force', path], { allowFail: true })
  rmSync(path, { recursive: true, force: true })
  await git(repo, ['worktree', 'prune'], { allowFail: true })
  await git(repo, ['worktree', 'add', '-q', path, branch])
  await shareCodegraph(repo, path)
  return true
}

/** A mission's own git handles: its branch and its worktree (the coordinator's cwd). */
export interface MissionRef { name: string; branch: string; path: string }

export const missionBranch = (mission: string): string => `mission/${mission}`
/** Mission names are [a-z0-9-], so "_mission" can never collide with one. */
export const missionPath = (repo: string, mission: string): string => join(repo, '.orc', 'worktrees', mission, '_mission')
/** Missions started before the mission worktree existed: integration/<name> and its _integration. */
export const legacyIntegrationBranch = (mission: string): string => `integration/${mission}`
export const legacyIntegrationPath = (repo: string, mission: string): string => join(repo, '.orc', 'worktrees', mission, '_integration')
export const missionRef = (repo: string, mission: string): MissionRef => ({ name: mission, branch: missionBranch(mission), path: missionPath(repo, mission) })

/** The mission's worktree on its branch, created from `base` the first time (an existing branch is
 *  kept with its commits). Returns the path. */
export async function ensureMissionWorktree(repo: string, ref: MissionRef, base: string): Promise<string> {
  return serialized(repo, async () => {
    const { path, branch } = ref
    const branchOk = (await git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { allowFail: true })).code === 0
    if (existsSync(path)) {
      if (branchOk) await ensureHealthyWorktree(repo, path, branch)
    } else {
      await repairWorktrees(repo)
      await ensureOrcExcluded(repo)
      if (branchOk) await git(repo, ['worktree', 'add', '-q', path, branch])
      else await git(repo, ['worktree', 'add', '-q', '-b', branch, path, base])
      await shareCodegraph(repo, path)
    }
    return path
  })
}

/** Whether a local branch exists. */
export async function branchExists(repo: string, branch: string): Promise<boolean> {
  return (await git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { allowFail: true })).code === 0
}

export type MergeResult =
  | { kind: 'merged'; commit: string }
  | { kind: 'up-to-date' }
  | { kind: 'conflict'; files: string[] }

/** Merges a worker branch into the mission worktree in one short serialized step. A
 *  conflict is always aborted cleanly and reported with the conflicting files: resolving it
 *  happens in a separate merge worktree (startConflictMerge), never here, so a conflict never
 *  holds this lock. */
export async function mergeIntoMission(repo: string, ref: MissionRef, branch: string, message: string): Promise<MergeResult> {
  return serialized(repo, async () => {
    const wt = ref.path
    // A merge left half-done (a crash) would make every later merge fail.
    if ((await git(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0) await git(wt, ['merge', '--abort'], { allowFail: true })
    const already = await git(wt, ['merge-base', '--is-ancestor', branch, 'HEAD'], { allowFail: true })
    if (already.code === 0) return { kind: 'up-to-date' as const }
    const r = await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', message, branch], { allowFail: true })
    if (r.code === 0) return { kind: 'merged' as const, commit: (await git(wt, ['rev-parse', 'HEAD'])).stdout }
    const files = (await git(wt, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
    await git(wt, ['merge', '--abort'], { allowFail: true })
    if (files.length === 0) throw new GitError(`merge of ${branch} failed: ${r.stderr}`, r.stderr, r.code)
    return { kind: 'conflict' as const, files }
  })
}

/** A conflicting worker's own merge worktree and branch: the merge agent resolves there while
 *  the mission worktree stays free for other merges. Worker names are [a-z0-9-], so

/** The merge worktree and branch of the ORC-branch merge agent (the key is OrcMergeKey). Worker
 *  names are [a-z0-9-], so "_merge-" can never collide with one. */
export const mergeBranchName = (mission: string, worker: string): string => `orc-merge/${mission}/${worker}`
export const mergePath = (repo: string, mission: string, worker: string): string => join(repo, '.orc', 'worktrees', mission, `_merge-${worker}`)

/** Which of `files` (relative to the worktree `wt`) still contain conflict markers. */
export function markersLeft(wt: string, files: string[]): string[] {
  return files.filter((f) => {
    try {
      return /^(<{7}( |$)|>{7}( |$))/m.test(readFileSync(join(wt, f), 'utf8'))
    } catch (err) {
      // A deleted file is resolved; an unreadable one is not (it may still hold markers).
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false
      console.error(`mission-git: markersLeft could not read ${f} in ${wt}; treating it as still conflicted:`, err)
      return true
    }
  })
}

async function removeMergeWorktree(repo: string, mission: string, worker: string): Promise<void> {
  await repairWorktrees(repo)
  await git(repo, ['worktree', 'remove', '--force', mergePath(repo, mission, worker)], { allowFail: true })
  await git(repo, ['worktree', 'prune'], { allowFail: true })
  await git(repo, ['branch', '-D', mergeBranchName(mission, worker)], { allowFail: true })
}

export type ConflictMerge = { kind: 'conflict'; files: string[]; path: string } | { kind: 'clean'; path: string }

/** Creates the worker's merge worktree on a temporary branch at the integration tip and merges
 *  the worker's branch there, leaving the conflict markers for a merge agent. The lock is held
 *  only to create the worktree; the merge itself runs in that private worktree. */
export async function startConflictMerge(repo: string, ref: MissionRef, worker: string, branch: string, message: string): Promise<ConflictMerge> {
  const mission = ref.name
  const path = mergePath(repo, mission, worker)
  await serialized(repo, async () => {
    await removeMergeWorktree(repo, mission, worker)
    await git(repo, ['worktree', 'add', '-q', '-b', mergeBranchName(mission, worker), path, ref.branch])
    await shareCodegraph(repo, path)
  })
  const r = await git(path, [...(await identityArgs(path)), 'merge', '--no-ff', '--no-verify', '-m', message, branch], { allowFail: true })
  if (r.code === 0) return { kind: 'clean', path }
  const files = (await git(path, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
  if (files.length === 0) {
    await discardMerge(repo, mission, worker)
    throw new GitError(`merge of ${branch} failed: ${r.stderr}`, r.stderr, r.code)
  }
  return { kind: 'conflict', files, path }
}

export type ConcludeResult = { kind: 'merged'; commit: string } | { kind: 'markers'; files: string[] } | { kind: 'moved' }

/** Moves the mission branch to the finished merge branch: the only step that holds the
 *  lock. A fast-forward when nothing else landed meanwhile, else a merge commit; if even that
 *  conflicts, `moved` (the caller starts over against the new tip). */
export async function landMerge(repo: string, ref: MissionRef, worker: string, message: string): Promise<ConcludeResult> {
  const mission = ref.name
  const r = await serialized(repo, async (): Promise<ConcludeResult> => {
    const wt = ref.path
    const mb = mergeBranchName(mission, worker)
    if ((await git(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0) await git(wt, ['merge', '--abort'], { allowFail: true })
    const ff = await git(wt, ['merge-base', '--is-ancestor', 'HEAD', mb], { allowFail: true })
    const m = ff.code === 0
      ? await git(wt, ['merge', '--ff-only', '-q', mb], { allowFail: true })
      : await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', message, mb], { allowFail: true })
    if (m.code !== 0) {
      await git(wt, ['merge', '--abort'], { allowFail: true })
      return { kind: 'moved' }
    }
    return { kind: 'merged', commit: (await git(wt, ['rev-parse', 'HEAD'])).stdout }
  })
  if (r.kind === 'merged') await serialized(repo, () => removeMergeWorktree(repo, mission, worker))
  return r
}

/** Concludes the merge a merge agent resolved in the worker's merge worktree: stages its edits,
 *  commits (the app owns git) and lands it on the mission branch. Refuses while markers remain. */
export async function concludeMerge(repo: string, ref: MissionRef, worker: string, files: string[], message: string): Promise<ConcludeResult> {
  const wt = mergePath(repo, ref.name, worker)
  const left = markersLeft(wt, files)
  if (left.length) return { kind: 'markers', files: left }
  await git(wt, ['add', '-u'])
  await git(wt, ['add', '--', ...files], { allowFail: true })
  await git(wt, [...(await identityArgs(wt)), 'commit', '--no-verify', '-m', message])
  return landMerge(repo, ref, worker, message)
}

/** Gives up on a merge worktree and branch (a worker's, or the ORC-branch merge agent's). */
export async function discardMerge(repo: string, mission: string, worker: string): Promise<void> {
  return serialized(repo, () => removeMergeWorktree(repo, mission, worker))
}

export interface GateResult {
  command: string
  ok: boolean
  exitCode: number | null
  output: string
  at: number
}

/** The bash that runs gate commands. On Windows a bare `bash` on PATH is usually WSL's
 *  (System32\bash.exe), so Git for Windows' bash is found next to git.exe instead. */
let gateBash: string | undefined
export function bashPath(): string {
  if (gateBash) return gateBash
  gateBash = 'bash'
  if (process.platform === 'win32') {
    const candidates: string[] = []
    try {
      // git.exe lives in <Git>\cmd or <Git>\bin (or <Git>\mingw64\bin); bash.exe in <Git>\bin.
      for (const git of execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter(Boolean)) {
        const dir = dirname(git)
        candidates.push(join(dir, '..', 'bin', 'bash.exe'), join(dir, '..', '..', 'bin', 'bash.exe'))
      }
    } catch {
      // `where git` fails when git is not on PATH: expected, the default install path is tried next.
    }
    candidates.push(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'))
    const found = candidates.find((c) => existsSync(c))
    if (found) gateBash = found
  }
  return gateBash
}

/** Runs the space's gate command in the integration worktree (shell, 10 min cap). */
export function runGate(cwd: string, command: string, timeoutMs = 600_000): Promise<GateResult> {
  return new Promise((resolve) => {
    execFile(bashPath(), ['-lc', command], { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : null) : 0
      const output = `${stdout}${stderr}`.slice(-8000)
      resolve({ command, ok: !err, exitCode: code, output, at: Date.now() })
    })
  })
}

export interface CombinedDiff {
  base: string
  head: string
  files: { path: string; added: number; removed: number }[]
  patch: string
  commits: number
}

/** Everything the mission brings: base...mission branch. Once the mission was integrated into the ORC
 *  branch (base) that range is empty, so with `firstIntegration` (the commit of its first
 *  integration) the base is that commit's first parent: the ORC branch as it was before the
 *  mission landed, whose merge-base with the mission branch is the fork point. */
export async function combinedDiff(repo: string, ref: MissionRef, base: string, firstIntegration?: string | null): Promise<CombinedDiff> {
  let from = base
  if (firstIntegration) {
    const p = await git(repo, ['rev-parse', '--verify', '-q', `${firstIntegration}^1`], { allowFail: true })
    if (p.code === 0 && p.stdout) from = p.stdout
  }
  return rangeDiff(repo, from, ref.branch)
}

/** base...head: what head would bring to base. */
async function rangeDiff(repo: string, base: string, head: string): Promise<CombinedDiff> {
  const numstat = (await git(repo, ['diff', '--numstat', `${base}...${head}`])).stdout
  const files = numstat.split('\n').filter(Boolean).map((l) => {
    const [a, r, ...p] = l.split('\t')
    return { path: p.join('\t'), added: Number(a) || 0, removed: Number(r) || 0 }
  })
  const patch = (await git(repo, ['diff', `${base}...${head}`])).stdout
  const commits = Number((await git(repo, ['rev-list', '--count', `${base}..${head}`])).stdout) || 0
  return { base, head, files, patch: patch.length > 400_000 ? `${patch.slice(0, 400_000)}\n… (truncated)` : patch, commits }
}

export type MainMergeResult = { ok: true; commit: string } | { ok: false; reason: string; files?: string[] }

// The ORC branch ---------------------------------------------------------------
// One per repository. Every mission starts from it and is integrated back into it; Merge to
// main brings everything on it into the owner's main. Missions can then run in parallel: each
// integration is a real merge into the ORC branch, never a fast-forward of main.

/** Not "orc": worker branches live under orc/…, and git can't have both orc and orc/x. */
export const OrcBranch = 'orc-integration'
/** Mission names are [a-z0-9-], so "_orc" can never collide with one. */
export const orcPath = (repo: string): string => join(repo, '.orc', 'worktrees', '_orc')

const isAncestor = async (cwd: string, a: string, b: string): Promise<boolean> =>
  (await git(cwd, ['merge-base', '--is-ancestor', a, b], { allowFail: true })).code === 0

/** Call only inside serialized(). Creates the ORC branch from `main` and its worktree the first
 *  time; afterwards fast-forwards it when the owner committed to `main` and it has nothing new. */
async function ensureOrcLocked(repo: string, main: string): Promise<string> {
  const path = orcPath(repo)
  const exists = (await git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${OrcBranch}`], { allowFail: true })).code === 0
  if (existsSync(path)) {
    if (exists) await ensureHealthyWorktree(repo, path, OrcBranch)
  } else {
    await ensureOrcExcluded(repo)
    await repairWorktrees(repo)
    await git(repo, ['worktree', 'prune'], { allowFail: true })
    if (exists) await git(repo, ['worktree', 'add', '-q', path, OrcBranch])
    else await git(repo, ['worktree', 'add', '-q', '-b', OrcBranch, path, main])
    await shareCodegraph(repo, path)
  }
  // A merge left half-done (a crash) would make every later merge fail.
  if ((await git(path, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0) await git(path, ['merge', '--abort'], { allowFail: true })
  if (await isAncestor(path, 'HEAD', main)) await git(path, ['merge', '--ff-only', '-q', main], { allowFail: true })
  return path
}

/** The ORC branch, up to date with `main` when that needs no merge. */
export async function ensureOrcBranch(repo: string, main: string): Promise<string> {
  return serialized(repo, () => ensureOrcLocked(repo, main))
}

export type IntegrateResult =
  | { kind: 'merged'; commit: string }
  | { kind: 'up-to-date' }
  | { kind: 'conflict'; files: string[] }

/** Merges a mission's integration branch into the ORC branch. A conflict is aborted cleanly and
 *  reported with its files; the ORC worktree is never left mid-merge. */
export async function integrateIntoOrc(repo: string, ref: MissionRef, main: string): Promise<IntegrateResult> {
  return serialized(repo, async () => {
    const wt = await ensureOrcLocked(repo, main)
    const branch = ref.branch
    if (await isAncestor(wt, branch, 'HEAD')) return { kind: 'up-to-date' as const }
    const r = await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', `Integrate ${ref.name} into the ORC branch`, branch], { allowFail: true })
    if (r.code === 0) return { kind: 'merged' as const, commit: (await git(wt, ['rev-parse', 'HEAD'])).stdout }
    const files = (await git(wt, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
    await git(wt, ['merge', '--abort'], { allowFail: true })
    if (files.length === 0) throw new GitError(`merge of ${branch} into ${OrcBranch} failed: ${r.stderr}`, r.stderr, r.code)
    return { kind: 'conflict' as const, files }
  })
}

/** The merge-worktree key for integrating a mission into the ORC branch (worker names are
 *  [a-z0-9-], so it never collides with a worker's). */
export const OrcMergeKey = '_orc'

export type OrcConflictMerge = { kind: 'conflict'; files: string[]; path: string } | { kind: 'clean'; path: string } | { kind: 'up-to-date' }

/** Merges the mission's branch into the ORC branch in a throwaway merge worktree
 *  (never the ORC worktree or the owner's checkout), leaving conflict markers for a merge agent. */
export async function startOrcConflictMerge(repo: string, ref: MissionRef, main: string): Promise<OrcConflictMerge> {
  const mission = ref.name
  const path = mergePath(repo, mission, OrcMergeKey)
  const branch = ref.branch
  const up = await serialized(repo, async () => {
    const wt = await ensureOrcLocked(repo, main)
    if (await isAncestor(wt, branch, 'HEAD')) return true
    await removeMergeWorktree(repo, mission, OrcMergeKey)
    await git(repo, ['worktree', 'add', '-q', '-b', mergeBranchName(mission, OrcMergeKey), path, OrcBranch])
    await shareCodegraph(repo, path)
    return false
  })
  if (up) return { kind: 'up-to-date' }
  const r = await git(path, [...(await identityArgs(path)), 'merge', '--no-ff', '--no-verify', '-m', `Integrate ${mission} into the ORC branch`, branch], { allowFail: true })
  if (r.code === 0) return { kind: 'clean', path }
  const files = (await git(path, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
  if (files.length === 0) {
    await discardMerge(repo, mission, OrcMergeKey)
    throw new GitError(`merge of ${branch} into ${OrcBranch} failed: ${r.stderr}`, r.stderr, r.code)
  }
  return { kind: 'conflict', files, path }
}

/** Stages and commits what the merge agent resolved in the ORC merge worktree. Refuses while
 *  markers remain. Safe to call again after a follow-up edit (a failed gate). */
export async function commitOrcMerge(repo: string, mission: string, files: string[], message: string): Promise<{ kind: 'committed' } | { kind: 'markers'; files: string[] }> {
  const wt = mergePath(repo, mission, OrcMergeKey)
  const left = markersLeft(wt, files)
  if (left.length) return { kind: 'markers', files: left }
  await git(wt, ['add', '-u'])
  await git(wt, ['add', '--', ...files], { allowFail: true })
  const dirty = (await git(wt, ['status', '--porcelain', '--untracked-files=no'])).stdout
  const merging = (await git(wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFail: true })).code === 0
  if (dirty || merging) await git(wt, [...(await identityArgs(wt)), 'commit', '--no-verify', '-m', message])
  return { kind: 'committed' }
}

/** Moves the ORC branch to the finished merge branch (fast-forward, else a merge commit; if even
 *  that conflicts, `moved`: the caller starts over). Removes the merge worktree on success. */
export async function landOrcMerge(repo: string, mission: string, main: string, message: string): Promise<{ kind: 'merged'; commit: string } | { kind: 'moved' }> {
  const mb = mergeBranchName(mission, OrcMergeKey)
  const r = await serialized(repo, async () => {
    const wt = await ensureOrcLocked(repo, main)
    const ff = await isAncestor(wt, 'HEAD', mb)
    const m = ff
      ? await git(wt, ['merge', '--ff-only', '-q', mb], { allowFail: true })
      : await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', message, mb], { allowFail: true })
    if (m.code !== 0) {
      await git(wt, ['merge', '--abort'], { allowFail: true })
      return { kind: 'moved' as const }
    }
    return { kind: 'merged' as const, commit: (await git(wt, ['rev-parse', 'HEAD'])).stdout }
  })
  if (r.kind === 'merged') await serialized(repo, () => removeMergeWorktree(repo, mission, OrcMergeKey))
  return r
}

/** Diff of one integration: against the previous integration's sha, else its first parent; a root
 *  commit has no base and gives an empty diff. */
export async function diffIntegration(repo: string, prev: string | null, commit: string): Promise<CombinedDiff> {
  let base = prev
  if (!base) {
    const p = await git(repo, ['rev-parse', '--verify', '-q', `${commit}^1`], { allowFail: true })
    base = p.code === 0 && p.stdout ? p.stdout : null
  }
  if (!base) return { base: '', head: commit, files: [], patch: '', commits: 0 }
  return rangeDiff(repo, base, commit)
}

/** Is `sha` on `branch` already (ancestor of it)? False when either is unknown. */
export async function isOnBranch(repo: string, sha: string, branch: string): Promise<boolean> {
  return (await git(repo, ['merge-base', '--is-ancestor', sha, branch], { allowFail: true })).code === 0
}

/** Everything the ORC branch would bring to `main`. */
export async function orcDiff(repo: string, main: string): Promise<CombinedDiff> {
  const exists = (await git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${OrcBranch}`], { allowFail: true })).code === 0
  if (!exists) return { base: main, head: OrcBranch, files: [], patch: '', commits: 0 }
  return rangeDiff(repo, main, OrcBranch)
}

/** Brings the ORC branch into the owner's checkout of `main`. The checkout must be on `main`
 *  and clean. If the owner committed to `main` since, `main` is first merged into the ORC branch
 *  (in its own worktree); a conflict there is aborted and reported, and nothing changes. */
export async function mergeOrcToMain(repo: string, main: string): Promise<MainMergeResult> {
  return serialized(repo, async () => {
    const current = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout
    if (current !== main) return { ok: false as const, reason: `Your checkout is on "${current}", not "${main}". Switch to ${main} first.` }
    const dirty = (await git(repo, ['status', '--porcelain', '--untracked-files=no'])).stdout
    if (dirty) return { ok: false as const, reason: `Your checkout of ${main} has uncommitted changes:\n${dirty}` }
    const wt = await ensureOrcLocked(repo, main)
    if (await isAncestor(repo, OrcBranch, main)) return { ok: false as const, reason: `Nothing on ${OrcBranch} that isn't on ${main} already.` }
    if (!(await isAncestor(repo, main, OrcBranch))) {
      const r = await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', `Catch the ORC branch up with ${main}`, main], { allowFail: true })
      if (r.code !== 0) {
        const files = (await git(wt, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
        await git(wt, ['merge', '--abort'], { allowFail: true })
        return { ok: false as const, files, reason: files.length ? `${main} has commits that conflict with the ORC branch in ${files.join(', ')}. Nothing was merged.` : `git refused to merge ${main} into ${OrcBranch}: ${r.stderr || 'unknown error'}` }
      }
    }
    const r = await git(repo, ['merge', '--ff-only', '-q', OrcBranch], { allowFail: true })
    if (r.code !== 0) return { ok: false as const, reason: `git refused the merge: ${r.stderr || 'unknown error'}` }
    return { ok: true as const, commit: (await git(repo, ['rev-parse', 'HEAD'])).stdout }
  })
}

export type UpdateFromMainResult = { kind: 'up-to-date' } | { kind: 'merged'; commit: string } | { kind: 'conflict'; files: string[] } | { kind: 'error'; reason: string }

/** Merges `main` into the ORC branch inside its own worktree, so Merge to main can then
 *  fast-forward. A conflict is aborted cleanly (no markers are ever left or committed) and
 *  reported with its files. */
export async function updateOrcFromMain(repo: string, main: string): Promise<UpdateFromMainResult> {
  return serialized(repo, async (): Promise<UpdateFromMainResult> => {
    const wt = await ensureOrcLocked(repo, main)
    if (await isAncestor(wt, main, 'HEAD')) return { kind: 'up-to-date' }
    const r = await git(wt, [...(await identityArgs(wt)), 'merge', '--no-ff', '--no-verify', '-m', `Catch the ORC branch up with ${main}`, main], { allowFail: true })
    if (r.code === 0) return { kind: 'merged', commit: (await git(wt, ['rev-parse', 'HEAD'])).stdout }
    const files = (await git(wt, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })).stdout.split('\n').filter(Boolean)
    await git(wt, ['merge', '--abort'], { allowFail: true })
    return files.length ? { kind: 'conflict', files } : { kind: 'error', reason: r.stderr || 'unknown error' }
  })
}

/** After a merge to main: remove the mission's worktree and branch and those of the workers that are
 *  in main now (`merged`), plus leftover merge worktrees. Anything else (a worker still working or
 *  in conflict) is left exactly as it is. */
export async function cleanupMission(repo: string, ref: MissionRef, merged: { path: string; branch: string }[] = []): Promise<void> {
  return serialized(repo, async () => {
    const mission = ref.name
    for (const w of merged) {
      await git(repo, ['worktree', 'remove', '--force', w.path], { allowFail: true })
      await git(repo, ['branch', '-D', w.branch], { allowFail: true })
    }
    await git(repo, ['worktree', 'remove', '--force', ref.path], { allowFail: true })
    const leftover = (await git(repo, ['for-each-ref', '--format=%(refname:short)', `refs/heads/orc-merge/${mission}/`], { allowFail: true })).stdout.split('\n').filter(Boolean)
    for (const b of leftover) {
      await git(repo, ['worktree', 'remove', '--force', mergePath(repo, mission, b.slice(`orc-merge/${mission}/`.length))], { allowFail: true })
      await git(repo, ['branch', '-D', b], { allowFail: true })
    }
    await git(repo, ['worktree', 'prune'], { allowFail: true })
    await git(repo, ['branch', '-D', ref.branch], { allowFail: true })
  })
}

/** One worker's change: base...branch. */
export async function branchDiff(repo: string, base: string, branch: string): Promise<CombinedDiff> {
  const numstat = (await git(repo, ['diff', '--numstat', `${base}...${branch}`])).stdout
  const files = numstat.split('\n').filter(Boolean).map((l) => {
    const [a, r, ...p] = l.split('\t')
    return { path: p.join('\t'), added: Number(a) || 0, removed: Number(r) || 0 }
  })
  const patch = (await git(repo, ['diff', `${base}...${branch}`])).stdout
  const commits = Number((await git(repo, ['rev-list', '--count', `${base}..${branch}`])).stdout) || 0
  return { base, head: branch, files, patch: patch.length > 400_000 ? `${patch.slice(0, 400_000)}\n… (truncated)` : patch, commits }
}

/** Starts merging `integration` into a worker's worktree and leaves the conflict markers
 *  there for the worker to resolve. Its next commit concludes the merge. */
export async function prepareConflict(repo: string, worktree: string, integration: string): Promise<void> {
  return serialized(repo, async () => {
    await git(worktree, [...(await identityArgs(worktree)), 'merge', '--no-ff', '--no-commit', integration], { allowFail: true })
  })
}

// ---- Push to the remote (always an explicit human click; agents never push) ----

// ---- Push to the remote (always an explicit human click; agents never push) ----

/** The remote to push to: `origin`, else the repo's only remote, else null. */
export async function pushRemote(repo: string): Promise<string | null> {
  const remotes = (await git(repo, ['remote'], { allowFail: true })).stdout.split('\n').filter(Boolean)
  return remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null
}

/** Commits on `branch` that `remote` doesn't have yet (local refs only, no fetch). When the remote
 *  has no such branch, counts what no remote ref has. Null when it can't be told. */
export async function aheadOfRemote(repo: string, branch: string, remote: string): Promise<number | null> {
  const has = (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}`], { allowFail: true })).code === 0
  const args = has ? ['rev-list', '--count', `refs/remotes/${remote}/${branch}..refs/heads/${branch}`] : ['rev-list', '--count', `refs/heads/${branch}`, '--not', `--remotes=${remote}`]
  const r = await git(repo, args, { allowFail: true })
  const n = r.code === 0 ? Number.parseInt(r.stdout.trim(), 10) : NaN
  return Number.isFinite(n) ? n : null
}

export type PushResult = { ok: true; remote: string; branch: string; message: string } | { ok: false; message: string }

/** `git push -u <remote> <branch>`: never forced, never prompts, times out. */
export async function pushBranch(repo: string, branch: string, remote?: string): Promise<PushResult> {
  const name = remote ?? (await pushRemote(repo))
  if (!name) return { ok: false, message: 'No remote configured. Add one with `git remote add origin <url>`.' }
  const auth = await githubGitArgs()
  const r = await serialized(repo, () => git(repo, [...auth, 'push', '-u', name, `refs/heads/${branch}:refs/heads/${branch}`], { timeoutMs: 120_000, allowFail: true }))
  if (r.code === 0) return { ok: true, remote: name, branch, message: `Pushed ${branch} to ${name}.` }
  const err = r.stderr || r.stdout || 'git push failed'
  if (/non-fast-forward|\[rejected\]|fetch first|tip of your current branch is behind/i.test(err)) return { ok: false, message: `Rejected: ${name}/${branch} has commits this branch doesn't. Pull or merge them first (The ORC never force-pushes).` }
  if (/authentication|could not read username|permission denied|access denied|403|invalid credentials|terminal prompts disabled/i.test(err)) return { ok: false, message: `Authentication failed for ${name}. Connect GitHub in Settings → Accounts (or set up a credential helper or SSH key), then try again.` }
  if (/does not appear to be a git repository|no such remote|repository not found|could not resolve host/i.test(err)) return { ok: false, message: `Cannot reach ${name}: ${err.split('\n')[0]}` }
  return { ok: false, message: err.split('\n').slice(0, 3).join(' ') }
}
