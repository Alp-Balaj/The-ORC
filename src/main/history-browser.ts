import { readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import type { IpcMain } from 'electron'
import type { HistoryIndex, SearchRow } from './history-index.ts'
import type { HistoryDetail, HistoryEntry, HistoryHit, HistoryList } from '../shared/history-types.ts'

/** History browser (usability-debate P6): lists the space's mission records and the repo's
 *  docs/history/*.md, reads one, and searches with the existing HistoryIndex (no second engine).
 *  Records are plain markdown headings written by appendRecord, so everything here parses
 *  defensively and degrades to "absent" instead of throwing. */

const RECORD_FILE = /^(\d{4}-\d{2}-\d{2}) - (.+)\.md$/
const MAX_READ = 400_000

interface Section { level: number; heading: string; body: string }

/** Splits markdown into sections by heading (ignoring headings inside code fences). */
export function sections(md: string): Section[] {
  const out: Section[] = []
  let cur: Section | null = null
  let fence = false
  for (const line of md.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    const m = !fence ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line) : null
    if (m) {
      cur = { level: m[1].length, heading: m[2], body: '' }
      out.push(cur)
    } else if (cur) cur.body += line + '\n'
  }
  return out.map((s) => ({ ...s, body: s.body.trim() }))
}

function stripMd(s: string): string {
  return s.replace(/<!--.*?-->/g, '').replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim()
}

/** One line from the Brief section, else the first prose paragraph after the title. */
export function summaryOf(md: string): string {
  const brief = sections(md).find((s) => /^(mission\s+)?brief\b/i.test(s.heading) && s.body)
  const text = brief?.body ?? firstProse(md)
  const line = stripMd(text.split(/\n\s*\n/)[0] ?? '')
  return line.length > 160 ? line.slice(0, 157) + '…' : line
}

function firstProse(md: string): string {
  const noFront = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  for (const para of noFront.split(/\n\s*\n/)) {
    const p = para.trim()
    if (!p || /^#|^<!--|^Repository:|^```/.test(p)) continue
    return p
  }
  return ''
}

function titleOf(file: string, md: string): string {
  const m = RECORD_FILE.exec(basename(file))
  if (m) return m[2]
  const h = /^#\s+(.+)$/m.exec(md)
  return h ? stripMd(h[1]) : basename(file, '.md')
}

function dateOf(file: string, mtime: number): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(basename(file))
  if (m) return m[1]
  const d = new Date(mtime)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function readText(file: string): string {
  return readFileSync(file, 'utf8').slice(0, MAX_READ)
}

function entryFor(file: string, kind: HistoryEntry['kind']): HistoryEntry | null {
  try {
    const st = statSync(file)
    if (!st.isFile()) return null
    const md = readText(file)
    return { path: file, kind, title: titleOf(file, md), date: dateOf(file, st.mtimeMs), summary: summaryOf(md) }
  } catch {
    return null
  }
}

export function listHistory(recordsDir: string | null, repoRoot: string): HistoryList {
  const entries: HistoryEntry[] = []
  let error: string | null = null
  if (recordsDir) {
    try {
      for (const f of readdirSync(recordsDir)) {
        if (!RECORD_FILE.test(f)) continue
        const e = entryFor(join(recordsDir, f), 'record')
        if (e) entries.push(e)
      }
    } catch (err) {
      // A folder that doesn't exist yet is just "no records"; anything else is an unreadable folder.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') error = err instanceof Error ? err.message : String(err)
    }
  }
  const docs = join(repoRoot, 'docs', 'history')
  try {
    for (const f of readdirSync(docs)) {
      if (!f.endsWith('.md')) continue
      const e = entryFor(join(docs, f), 'doc')
      if (e) entries.push(e)
    }
  } catch {
    /* no docs/history in this repo */
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
  return { entries, recordsDir, error }
}

function allowed(file: string, recordsDir: string | null, repoRoot: string): 'record' | 'doc' | null {
  const p = resolve(file)
  if (!p.endsWith('.md')) return null
  if (recordsDir && p.startsWith(resolve(recordsDir) + sep)) return 'record'
  if (p.startsWith(join(resolve(repoRoot), 'docs') + sep)) return 'doc'
  return null
}

const STATS_HEADING = /^(tokens?(\s*(and|&|\/)\s*time)?|time(\s*(and|&|\/)\s*tokens?)?|usage|duration|cost)\b/i

export function readHistory(file: string, recordsDir: string | null, repoRoot: string): HistoryDetail | null {
  const kind = allowed(file, recordsDir, repoRoot)
  if (!kind) return null
  const md = readText(resolve(file))
  const secs = sections(md)
  const statsSec = secs.find((s) => STATS_HEADING.test(s.heading) && s.body)
  let stats = statsSec?.body ?? null
  if (!stats) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? ''
    const kv = front.split(/\r?\n/).filter((l) => /^(tokens|time|duration|cost)\w*\s*:/i.test(l))
    if (kv.length) stats = kv.join('\n')
  }
  if (stats && stats.length > 800) stats = stats.slice(0, 797) + '…'
  const corrections = secs.filter((s) => /^corrections?\b/i.test(s.heading) && s.body).map((s) => s.body)
  return { path: resolve(file), kind, title: titleOf(file, md), markdown: md, summary: summaryOf(md), stats, corrections }
}

export function searchHistory(index: HistoryIndex, recordsDir: string | null, repoRoot: string, query: string): HistoryHit[] {
  if (!query.trim()) return []
  const rows: SearchRow[] = []
  index.search({ recordsDir, repoRoot, query, limit: 20 }, rows)
  return rows.map((r) => ({
    path: r.path,
    kind: r.kind === 'record' ? 'record' : 'doc',
    label: r.kind === 'record' ? titleOf(r.path, '') : r.label,
    date: r.kind === 'record' ? dateOf(r.path, 0) : r.date,
    snippet: r.snip.replace(/\s+/g, ' ').trim()
  }))
}

export function registerHistoryBrowserIpc(
  ipcMain: IpcMain,
  deps: { index: () => HistoryIndex; recordsDir: (repo: string) => string | null }
): void {
  ipcMain.handle('history:list', (_e, repo: string): HistoryList => listHistory(deps.recordsDir(repo), repo))
  ipcMain.handle('history:read', (_e, repo: string, file: string): HistoryDetail | null => {
    try {
      return readHistory(String(file), deps.recordsDir(repo), repo)
    } catch {
      return null
    }
  })
  ipcMain.handle('history:search', (_e, repo: string, query: string): HistoryHit[] =>
    searchHistory(deps.index(), deps.recordsDir(repo), repo, String(query ?? ''))
  )
}
