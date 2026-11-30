import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, FileText, Search } from 'lucide-react'
import type { HistoryDetail, HistoryEntry, HistoryHit, HistoryList } from '../../../shared/history-types'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Input } from './ui/input'

/** Minimal markdown for mission records: headings, lists, fenced code, paragraphs, **bold**, `code`. */
function inline(s: string): React.ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i} className="rounded bg-muted px-1 font-mono text-[12px]">{p.slice(1, -1)}</code>
    : p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong>
    : p
  )
}

export function Markdown({ md }: { md: string }): React.JSX.Element {
  const body = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/<!--[\s\S]*?-->/g, '')
  const out: React.ReactNode[] = []
  const lines = body.split(/\r?\n/)
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      const code: string[] = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++])
      i++
      out.push(<pre key={k++} className="my-2 overflow-x-auto rounded-md border bg-muted/50 p-2.5 font-mono text-[12px] leading-relaxed">{code.join('\n')}</pre>)
    } else if (/^#{1,6}\s/.test(line)) {
      const level = /^#+/.exec(line)![0].length
      const text = line.replace(/^#+\s*/, '')
      out.push(level <= 1
        ? <h2 key={k++} className="mt-1 mb-2 text-[15px] font-semibold tracking-tight">{inline(text)}</h2>
        : <h3 key={k++} className="mt-4 mb-1.5 section-title">{inline(text)}</h3>)
      i++
    } else if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))
      out.push(<ul key={k++} className="my-1.5 list-disc space-y-0.5 pl-5 text-[13px]">{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>)
    } else if (!line.trim()) i++
    else {
      const para: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*([-*]|\d+\.)\s+)/.test(lines[i])) para.push(lines[i++])
      out.push(<p key={k++} className="my-1.5 text-[13px] leading-relaxed">{inline(para.join(' '))}</p>)
    }
  }
  return <div>{out}</div>
}

const sectionLabel = 'mb-1 section-title'

/** Browse and search past mission records (the space's records folder plus docs/history). */
export function HistoryBrowser({ root, onBack }: { root: string; onBack: () => void }): React.JSX.Element {
  const [list, setList] = useState<HistoryList | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<HistoryHit[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<HistoryDetail | null>(null)
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'error'>('idle')
  const seq = useRef(0)

  useEffect(() => {
    let live = true
    setList(null)
    setFailed(false)
    void window.orc.historyList(root).then(
      (l) => { if (live) { setList(l); if (l.entries[0]) setSelected((s) => s ?? l.entries[0].path) } },
      () => { if (live) setFailed(true) }
    )
    return () => { live = false }
  }, [root])

  useEffect(() => {
    const q = query.trim()
    if (!q) { setHits(null); return }
    const id = ++seq.current
    const t = setTimeout(() => {
      void window.orc.historySearch(root, q).then((h) => { if (id === seq.current) setHits(h) }, () => { if (id === seq.current) setHits([]) })
    }, 150)
    return () => clearTimeout(t)
  }, [query, root])

  useEffect(() => {
    if (!selected) { setDetail(null); setDetailState('idle'); return }
    let live = true
    setDetailState('loading')
    void window.orc.historyRead(root, selected).then(
      (d) => { if (live) { setDetail(d); setDetailState(d ? 'idle' : 'error') } },
      () => { if (live) setDetailState('error') }
    )
    return () => { live = false }
  }, [root, selected])

  const row = (key: string, path: string, title: string, meta: string, text: string, kind: string): React.JSX.Element => (
    <button key={key} type="button" onClick={() => setSelected(path)} data-testid="history-row" data-path={path}
      className={cn('block w-full min-w-0 cursor-pointer rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent', selected === path && 'bg-selected')}>
      <div className="flex min-w-0 items-baseline gap-2 text-[13px]">
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-faint">{meta}</span>
      </div>
      {text && <div className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground">{text}</div>}
      {kind === 'doc' && <span className="mt-0.5 inline-block font-mono text-[10.5px] text-faint">docs/history</span>}
    </button>
  )

  const searching = query.trim().length > 0
  let left: React.ReactNode
  if (failed) left = <p className="flex items-center gap-2 px-2 py-4 text-[13px] text-destructive" data-testid="history-error"><AlertTriangle className="size-3.5" />Couldn't load history.</p>
  else if (!list) left = <div className="space-y-2 p-2" data-testid="history-loading">{[0, 1, 2, 3].map((n) => <div key={n} className="h-9 animate-pulse rounded bg-muted" />)}</div>
  else if (searching) {
    left = hits === null ? <div className="h-4 w-32 animate-pulse rounded bg-muted m-2" data-testid="history-searching" />
      : hits.length === 0 ? <p className="px-2 py-4 text-[13px] text-muted-foreground" data-testid="history-no-hits">No matches for “{query.trim()}”. Try other or fewer words.</p>
      : hits.map((h, i) => row(`${h.path}:${i}`, h.path, h.label, h.date, h.snippet, h.kind))
  } else if (list.error) {
    left = null
  } else if (list.entries.length === 0) {
    left = (
      <div className="px-3 py-6 text-[13px] text-muted-foreground" data-testid="history-empty">
        <p className="font-medium text-foreground">No records yet</p>
        <p className="mt-1">Each mission writes a note when it ends. They will show up here.</p>
      </div>
    )
  } else left = list.entries.map((e: HistoryEntry) => row(e.path, e.path, e.title, e.date, e.summary, e.kind))

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="history-browser">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
        <Button size="sm" variant="ghost" className="text-xs" onClick={onBack} data-testid="history-back"><ArrowLeft /> Dashboard</Button>
        <h2 className="text-[13px] font-semibold">History</h2>
        <span className="min-w-0 truncate font-mono text-[11px] text-faint" title={list?.recordsDir ?? undefined}>{list?.recordsDir ?? ''}</span>
      </div>
      {list?.error && (
        <div className="m-4 flex items-start gap-2 rounded-lg border border-destructive/40 px-4 py-3 text-[13px]" data-testid="history-unreadable">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <div className="min-w-0"><p className="font-medium">Can't read the records folder</p><p className="mt-0.5 break-words text-muted-foreground">{list.error}</p>
            <p className="mt-1 text-muted-foreground">Check the folder in the space settings. docs/history notes still show below.</p></div>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[22rem] shrink-0 flex-col border-r">
          <div className="relative p-2">
            <Search className="pointer-events-none absolute left-4.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search records and docs" className="pl-8" data-testid="history-search" aria-label="Search history" />
          </div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2" data-testid="history-list">{left}</div>
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto" data-testid="history-detail">
          {!selected ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-faint"><FileText className="size-5" />Select a record to read it.</div>
          ) : detailState === 'loading' && !detail ? (
            <div className="space-y-2 p-6"><div className="h-5 w-56 animate-pulse rounded bg-muted" /><div className="h-4 w-full animate-pulse rounded bg-muted" /></div>
          ) : detailState === 'error' || !detail ? (
            <p className="flex items-center gap-2 p-6 text-[13px] text-destructive"><AlertTriangle className="size-3.5" />Couldn't read this file.</p>
          ) : (
            <div className="mx-auto w-full max-w-2xl px-6 py-5">
              <h2 className="text-base font-semibold tracking-tight" data-testid="history-title">{detail.title}</h2>
              <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={detail.path}>{detail.path}</p>
              {(detail.summary || detail.stats || detail.corrections.length > 0) && (
                <div className="mt-4 space-y-3 rounded-lg border bg-card px-4 py-3" data-testid="history-pulled">
                  {detail.summary && <div><div className={sectionLabel}>Brief</div><p className="text-[13px]">{detail.summary}</p></div>}
                  {detail.stats && <div data-testid="history-stats"><div className={sectionLabel}>Tokens and time</div><pre className="whitespace-pre-wrap font-sans text-[13px]">{detail.stats}</pre></div>}
                  {detail.corrections.length > 0 && <div data-testid="history-corrections"><div className={sectionLabel}>Corrections</div>{detail.corrections.map((c, i) => <Markdown key={i} md={c} />)}</div>}
                </div>
              )}
              <div className="mt-4 border-t pt-2"><Markdown md={detail.markdown} /></div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
