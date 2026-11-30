import { AlertTriangle, GitCommit, RotateCw, X } from 'lucide-react'
import type { HistoryEntry } from '../../../../shared/history-types'
import type { OverviewCommit } from '../../../../shared/overview-types'
import type { MissionView } from '../../../../shared/types'
import { ago, cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { recordFor, useCommitDetail } from './data'
import { missionStatus } from './RecentMissions'

export type Selection = { kind: 'commit'; sha: string } | { kind: 'mission'; id: string }

const chip = 'inline-flex items-center gap-1 rounded border px-1.5 py-px font-mono text-[11px] text-muted-foreground'

interface Props {
  root: string
  selection: Selection
  missions: MissionView[]
  commits: OverviewCommit[]
  records: HistoryEntry[]
  onSelect: (s: Selection) => void
  onClose: () => void
  onOpenMission: (id: string) => void
  onOpenHistory?: () => void
}

/** Right-hand panel: the selected commit or mission, closed back to the missions list. */
export function DetailPanel(props: Props): React.JSX.Element {
  const { selection, onClose } = props
  const title = selection.kind === 'commit' ? 'Commit' : 'Mission'
  return (
    <section className="min-w-0 rounded-lg border bg-card" data-testid="overview-detail">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <h3 className="flex-1 text-[12px] font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
        <button type="button" aria-label="Close details" onClick={onClose}
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </header>
      <div className="px-4 py-3">
        {selection.kind === 'commit' ? <CommitDetail root={props.root} sha={selection.sha} missions={props.missions} onOpenMission={props.onOpenMission} /> : <MissionDetail {...props} id={selection.id} />}
      </div>
    </section>
  )
}

function CommitDetail({ root, sha, missions, onOpenMission }: {
  root: string
  sha: string
  missions: MissionView[]
  onOpenMission: (id: string) => void
}): React.JSX.Element {
  const d = useCommitDetail(root, sha)

  if (d.status === 'loading') {
    return (
      <div className="space-y-2" data-testid="overview-detail-loading">
        <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
      </div>
    )
  }
  if (d.status === 'error') {
    return (
      <div className="flex items-center gap-3 text-[13px]" data-testid="overview-detail-error">
        <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
        <span className="min-w-0 flex-1 text-destructive">{d.error}</span>
        <Button size="sm" variant="outline" className="shrink-0 text-xs" onClick={d.retry}><RotateCw /> Retry</Button>
      </div>
    )
  }

  const c = d.detail
  const added = c.files.reduce((n, f) => n + f.added, 0)
  const removed = c.files.reduce((n, f) => n + f.removed, 0)
  const mission = c.mission ? missions.find((m) => m.name === c.mission) : undefined
  return (
    <div className="space-y-3 text-[13px]">
      <h4 className="text-[14px] font-medium leading-snug">{c.subject}</h4>
      {c.body.trim() && <p className="whitespace-pre-wrap text-[12.5px] text-muted-foreground">{c.body.trim()}</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-faint">Author</dt><dd className="truncate">{c.author}</dd>
        <dt className="text-faint">Date</dt><dd>{new Date(c.at).toLocaleString()} <span className="text-faint">({ago(c.at)})</span></dd>
        <dt className="text-faint">Commit</dt><dd className="break-all font-mono text-[11px]">{c.sha}</dd>
        <dt className="text-faint">Parents</dt><dd className="font-mono text-[11px]">{c.parents.map((p) => p.slice(0, 7)).join(', ') || 'none'}</dd>
      </dl>
      {(c.mission || c.agent) && (
        <div className="flex flex-wrap items-center gap-2">
          {c.mission && (
            mission
              ? <button type="button" onClick={() => onOpenMission(mission.id)} className={cn(chip, 'hover:bg-accent')}>{c.mission}</button>
              : <span className={chip}>{c.mission}</span>
          )}
          {c.agent && <span className={chip}>{c.agent}</span>}
        </div>
      )}
      <div>
        <div className="mb-1 flex items-baseline gap-2 text-[12px] text-muted-foreground">
          <span>Files changed · {c.files.length}</span>
          <span className="ml-auto font-mono text-[11px]"><span className="text-working">+{added}</span> <span className="text-destructive">-{removed}</span></span>
        </div>
        {c.files.length === 0 ? (
          <p className="text-[12px] text-faint">No file changes.</p>
        ) : (
          <ul className="divide-y">
            {c.files.map((f) => (
              <li key={f.path} className="flex items-center gap-2 py-1 text-[12px]">
                <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>{f.path}</span>
                {f.binary ? <span className="shrink-0 text-[11px] text-faint">binary</span> : (
                  <>
                    <span className="shrink-0 tabular-nums text-working">+{f.added}</span>
                    <span className="shrink-0 tabular-nums text-destructive">-{f.removed}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function MissionDetail({ id, missions, commits, records, onSelect, onOpenMission, onOpenHistory }: Props & { id: string }): React.JSX.Element {
  const m = missions.find((x) => x.id === id)
  if (!m) return <p className="text-[13px] text-muted-foreground">This mission is no longer in the list.</p>

  const st = missionStatus(m)
  const rec = recordFor(m.name, records)
  const mine = commits.filter((c) => c.mission === m.name)
  const live = m.agents.filter((a) => a.status !== 'done' && a.status !== 'exited').length
  return (
    <div className="space-y-3 text-[13px]">
      <h4 className="text-[14px] font-medium leading-snug">{m.name}</h4>
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className={cn('rounded border border-current/40 px-1.5 py-px', st.cls)}>{st.label}</span>
        <span className="text-muted-foreground">{live} live</span>
        {m.tokens > 0 && <span className="text-muted-foreground">{formatTokens(m.tokens)} tokens</span>}
        <span className="text-faint">{ago(m.createdAt)}</span>
      </div>
      {rec ? (
        <p className="whitespace-pre-wrap text-[12.5px] text-muted-foreground">{rec.summary}</p>
      ) : (
        <p className="text-[12px] text-faint">No record yet.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="text-xs" onClick={() => onOpenMission(m.id)}>Open mission</Button>
        {onOpenHistory && <Button size="sm" variant="outline" className="text-xs" onClick={onOpenHistory}>Open record</Button>}
      </div>
      <div>
        <div className="mb-1 text-[12px] text-muted-foreground">Commits · {mine.length}</div>
        {mine.length === 0 ? (
          <p className="text-[12px] text-faint">No commits in the loaded history.</p>
        ) : (
          <ul className="-mx-1.5">
            {mine.map((c) => (
              <li key={c.sha}>
                <button type="button" onClick={() => onSelect({ kind: 'commit', sha: c.sha })}
                  className="flex w-full min-w-0 items-center gap-2 rounded px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-accent">
                  <GitCommit className="size-3 shrink-0 text-faint" />
                  <span className="shrink-0 font-mono text-[11px] text-faint">{c.short}</span>
                  <span className="min-w-0 flex-1 truncate">{c.subject}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
