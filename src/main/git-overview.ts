import { execFile } from 'node:child_process'
import type { IpcMain } from 'electron'
import type { OverviewCommit, OverviewCommitDetail, OverviewFile, OverviewLog, OverviewRef } from '../shared/overview-types.ts'

/** Overview screen: read-only git history for the repo home. Every call runs git through execFile
 *  (no shell) and never writes to the repository. */

const TIMEOUT_MS = 15_000
const MAX_BUFFER = 20 * 1024 * 1024
const MAX_FILES = 300
const SHA_RE = /^[0-9a-f]{7,40}$/
const US = '\x1f'
const RS = '\x1e'

function git(repo: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      const text = `${stderr || ''}${err.message || ''}`
      if (/not a git repository/i.test(text)) return reject(new Error('Not a git repository'))
      if (/timed out|ETIMEDOUT|killed/i.test(text) || (err as { killed?: boolean }).killed === true) return reject(new Error('git timed out'))
      reject(new Error(stderr?.trim() || err.message))
    })
  })
}

/** Branch kind from its name. Remote-tracking names are classified by their bare name. */
function classify(name: string): OverviewRef['kind'] {
  const bare = name.replace(/^origin\//, '')
  if (bare === 'main' || bare === 'master') return 'main'
  if (bare === 'orc' || bare === 'orc-integration' || bare.startsWith('integration/')) return 'orc'
  if (bare.startsWith('mission/')) return 'mission'
  if (bare.startsWith('orc/')) return bare.split('/').length >= 3 ? 'lead' : 'mission'
  return 'other'
}

/** Parses the %D decoration of one commit. Returns refs (without head flag) and the checked-out branch, if any. */
function parseDecorations(d: string): { refs: OverviewRef[]; checkedOut: string | null } {
  const refs: OverviewRef[] = []
  let checkedOut: string | null = null
  for (const raw of d.split(', ')) {
    const item = raw.trim()
    if (!item || item === 'HEAD' || item === 'origin/HEAD' || item === 'stash' || item.startsWith('refs/')) continue
    if (item.startsWith('HEAD -> ')) {
      const name = item.slice('HEAD -> '.length)
      checkedOut = name
      refs.push({ name, kind: classify(name), head: false })
    } else if (item.startsWith('tag: ')) {
      refs.push({ name: item.slice('tag: '.length), kind: 'tag', head: false })
    } else {
      refs.push({ name: item, kind: classify(item), head: false })
    }
  }
  return { refs, checkedOut }
}

function toCommit(fields: string[]): { commit: OverviewCommit; checkedOut: string | null } {
  const [sha, parents, at, author, decorations, subject, mission, agent] = fields
  const { refs, checkedOut } = parseDecorations(decorations ?? '')
  return {
    checkedOut,
    commit: {
      sha,
      short: sha.slice(0, 7),
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      subject: subject ?? '',
      at: Number(at) * 1000,
      author: author ?? '',
      refs,
      mission: mission?.trim() || null,
      agent: agent?.trim() || null,
    },
  }
}

export async function getOverviewLog(repo: string, skip: number, limit: number): Promise<OverviewLog> {
  const safeSkip = Math.max(0, Math.floor(Number.isFinite(skip) ? skip : 0))
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 50)))
  const format = [
    '%H', '%P', '%at', '%an', '%D', '%s',
    '%(trailers:key=Mission,valueonly,separator=%x20)',
    '%(trailers:key=ORC-Agent,valueonly,separator=%x20)',
  ].join(US) + RS
  let out: string
  try {
    out = await git(repo, [
      'log', '--all', '--topo-order', '--decorate=short', `--skip=${safeSkip}`, `-n`, String(safeLimit + 1), `--format=${format}`,
    ])
  } catch (e) {
    // A repo with no commits yet is an empty overview, not an error.
    if (e instanceof Error && /does not have any commits|bad default revision/i.test(e.message)) {
      return { commits: [], hasMore: false, branches: [] }
    }
    throw e
  }
  const records = out.split(RS).map((r) => r.replace(/^\n+/, '')).filter((r) => r.trim() !== '')
  const hasMore = records.length > safeLimit
  const commits: OverviewCommit[] = []
  let checkedOut: string | null = null
  for (const rec of records.slice(0, safeLimit)) {
    const parsed = toCommit(rec.split(US))
    if (parsed.checkedOut && checkedOut === null) checkedOut = parsed.checkedOut
    commits.push(parsed.commit)
  }
  // Mark the checked-out branch and collect the legend in first-seen order.
  const branches: OverviewRef[] = []
  const seen = new Set<string>()
  for (const c of commits) {
    c.refs = c.refs.map((r) => ({ ...r, head: r.kind !== 'tag' && r.name === checkedOut }))
    for (const r of c.refs) {
      if (r.kind === 'tag' || seen.has(r.name)) continue
      seen.add(r.name)
      branches.push(r)
    }
  }
  return { commits, hasMore, branches }
}

export async function getOverviewCommit(repo: string, sha: string): Promise<OverviewCommitDetail> {
  if (!SHA_RE.test(sha)) throw new Error('Invalid commit id')
  const format = ['%H', '%h', '%s', '%b', '%an', '%at', '%P'].join(US) + RS
  const out = await git(repo, ['show', '--numstat', '--no-color', '-M', `--format=${format}`, sha])
  const cut = out.indexOf(RS)
  if (cut < 0) throw new Error('Commit not found')
  const [full, short, subject, rawBody, author, at, parents] = out.slice(0, cut).split(US)

  const bodyLines = (rawBody ?? '').split('\n')
  let mission: string | null = null
  let agent: string | null = null
  const kept: string[] = []
  for (const line of bodyLines) {
    const m = /^(Mission|ORC-Agent):\s*(.*)$/.exec(line)
    if (m) {
      if (m[1] === 'Mission') mission = m[2].trim() || null
      else agent = m[2].trim() || null
    } else kept.push(line)
  }
  const body = kept.join('\n').trim()

  const files: OverviewFile[] = []
  for (const line of out.slice(cut + 1).split('\n')) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    if (files.length >= MAX_FILES) break
    const binary = parts[0] === '-' || parts[1] === '-'
    files.push({
      path: parts.slice(2).join('\t'),
      added: binary ? 0 : Number(parts[0]) || 0,
      removed: binary ? 0 : Number(parts[1]) || 0,
      binary,
    })
  }

  return {
    sha: full,
    short: short ?? full.slice(0, 7),
    subject: subject ?? '',
    body,
    author: author ?? '',
    at: Number(at) * 1000,
    parents: parents ? parents.split(' ').filter(Boolean) : [],
    files,
    mission,
    agent,
  }
}

export function registerOverviewIpc(ipcMain: IpcMain): void {
  ipcMain.handle('overview:log', (_e, repo: string, skip: number, limit: number) => getOverviewLog(repo, skip, limit))
  ipcMain.handle('overview:commit', (_e, repo: string, sha: string) => getOverviewCommit(repo, sha))
}
