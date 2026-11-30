import { useMemo } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import type { OverviewCommit, OverviewRef } from '../../../../shared/overview-types'
import { layoutGraph, type GraphRow } from '../../lib/graph-layout'
import { ago, cn } from '../../lib/utils'
import { Button } from '../ui/button'
import type { OverviewLogState } from './data'

const ROW_H = 28
const LANE_W = 12
/** Lane colours, cycled by lane index. Theme tokens, so they follow light and dark. */
const LANE_COLORS = [
  'var(--color-working)',
  'var(--color-primary)',
  'var(--color-done)',
  'var(--color-waiting)',
  'var(--color-needs)',
  'var(--color-destructive)'
]
const laneColor = (k: number): string => LANE_COLORS[k % LANE_COLORS.length]

const refTone: Record<OverviewRef['kind'], string> = {
  main: 'text-working',
  orc: 'text-primary',
  mission: 'text-done',
  lead: 'text-waiting',
  tag: 'text-needs',
  other: 'text-muted-foreground'
}

function LaneSvg({ row, lanes }: { row: GraphRow; lanes: number }): React.JSX.Element {
  const mid = ROW_H / 2
  const xs = (k: number): number => k * LANE_W + LANE_W / 2
  const curve = (x1: number, y1: number, x2: number, y2: number): string => {
    const my = (y1 + y2) / 2
    return `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`
  }
  const stroke = 1.5
  return (
    <svg width={lanes * LANE_W} height={ROW_H} className="shrink-0" aria-hidden>
      {row.through.map((k) => (
        <line key={`t${k}`} x1={xs(k)} x2={xs(k)} y1={0} y2={ROW_H} strokeWidth={stroke} style={{ stroke: laneColor(k) }} />
      ))}
      {row.inTop.map((k) => (
        <path key={`i${k}`} fill="none" strokeWidth={stroke} style={{ stroke: laneColor(k) }}
          d={k === row.lane ? `M${xs(k)} 0 V${mid}` : curve(xs(k), 0, xs(row.lane), mid)} />
      ))}
      {row.outBottom.map((p) => (
        <path key={`o${p}`} fill="none" strokeWidth={stroke} style={{ stroke: laneColor(p) }}
          d={p === row.lane ? `M${xs(p)} ${mid} V${ROW_H}` : curve(xs(row.lane), mid, xs(p), ROW_H)} />
      ))}
      <circle cx={xs(row.lane)} cy={mid} r={3.5} style={{ fill: laneColor(row.lane) }} />
    </svg>
  )
}

function CommitRow({ commit, row, lanes, selected, onSelect }: {
  commit: OverviewCommit
  row: GraphRow
  lanes: number
  selected: boolean
  onSelect: (sha: string) => void
}): React.JSX.Element {
  return (
    <button type="button" data-testid="overview-commit-row" data-sha={commit.sha} aria-pressed={selected}
      onClick={() => onSelect(commit.sha)} style={{ height: ROW_H }}
      className={cn('flex w-full min-w-0 cursor-pointer items-center gap-2 pr-2 text-left text-[13px] transition-colors hover:bg-accent', selected && 'bg-selected')}>
      <LaneSvg row={row} lanes={lanes} />
      <span className="w-14 shrink-0 font-mono text-[11px] text-faint">{commit.short}</span>
      <span className="min-w-0 flex-1 truncate">{commit.subject}</span>
      {[...commit.refs].sort((a, b) => Number(b.head) - Number(a.head)).slice(0, 2).map((r) => (
        <span key={r.name} title={r.name} className={cn('inline-flex max-w-[11rem] shrink-0 items-center gap-1 rounded border border-current/40 px-1 font-mono text-[10px] leading-4', refTone[r.kind])}>
          {r.head && <span className="font-semibold">HEAD</span>}
          <span className="truncate">{r.name}</span>
        </span>
      ))}
      {commit.refs.length > 2 && <span className="shrink-0 text-[10px] text-faint" title={commit.refs.slice(2).map((r) => r.name).join(', ')}>+{commit.refs.length - 2}</span>}
      {commit.mission && (
        <span className="max-w-[9rem] shrink-0 truncate rounded border px-1 font-mono text-[10px] leading-4 text-muted-foreground" title="Mission">{commit.mission}</span>
      )}
      <span className="w-16 shrink-0 text-right text-[11px] text-faint">{ago(commit.at)}</span>
    </button>
  )
}

/** The repo's git graph with lanes, one fixed-height row per commit. */
export function GitGraph({ log, selectedSha, onSelect }: {
  log: OverviewLogState
  selectedSha: string | null
  onSelect: (sha: string) => void
}): React.JSX.Element {
  const layout = useMemo(() => layoutGraph(log.commits), [log.commits])

  return (
    <section className="min-w-0" data-testid="overview-graph">
      <h3 className="mb-2 section-title">Git graph</h3>
      {log.status === 'loading' ? (
        <div className="space-y-1.5" data-testid="overview-graph-loading">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3 px-1" style={{ height: ROW_H }}>
              <div className="h-2.5 w-3 animate-pulse rounded-full bg-muted" />
              <div className="h-2.5 w-12 animate-pulse rounded bg-muted" />
              <div className={cn('h-2.5 animate-pulse rounded bg-muted', i % 2 ? 'w-2/3' : 'w-1/2')} />
            </div>
          ))}
        </div>
      ) : log.status === 'error' ? (
        <div className="flex items-center gap-3 rounded-md border border-destructive/40 px-3 py-2 text-[13px]" data-testid="overview-graph-error">
          <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1 truncate text-destructive">{log.error}</span>
          <Button size="sm" variant="outline" className="shrink-0 text-xs" onClick={log.retry}><RotateCw /> Retry</Button>
        </div>
      ) : log.commits.length === 0 ? (
        <p className="text-[13px] text-muted-foreground" data-testid="overview-graph-empty">No commits yet</p>
      ) : (
        <>
          <div className="-mx-1.5">
            {log.commits.map((c, i) => (
              <CommitRow key={c.sha} commit={c} row={layout.rows[i]} lanes={layout.lanes}
                selected={selectedSha === c.sha} onSelect={onSelect} />
            ))}
          </div>
          {(log.hasMore || log.moreError) && (
            <div className="mt-2 flex items-center gap-3 px-1.5">
              {log.hasMore && (
                <Button size="sm" variant="outline" className="text-xs" disabled={log.moreBusy} onClick={log.loadMore}>Load more</Button>
              )}
              {log.moreError && <span className="truncate text-[12px] text-destructive">{log.moreError}</span>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
