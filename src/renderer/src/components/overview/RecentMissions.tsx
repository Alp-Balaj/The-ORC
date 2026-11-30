import { useState } from 'react'
import type { HistoryEntry } from '../../../../shared/history-types'
import type { MissionView } from '../../../../shared/types'
import { ago, cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { recordFor } from './data'

const PAGE = 8

/** The chip for a mission's place in the pipeline: merged, integrated, running or stopped. */
export function missionStatus(m: MissionView): { label: string; cls: string } {
  if (m.mergedToMain) return { label: 'Merged', cls: 'text-done' }
  if (m.integrated) return { label: 'Integrated', cls: 'text-primary' }
  if (m.state === 'running') return { label: 'Running', cls: 'text-working' }
  return { label: 'Stopped', cls: 'text-muted-foreground' }
}

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()

function dayLabel(t: number): string {
  const d = new Date(t)
  const now = new Date()
  if (sameDay(d, now)) return 'Today'
  if (sameDay(d, new Date(now.getTime() - 86_400_000))) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

/** Missions of this repo, newest first, grouped by day, each with the summary of its record. */
export function RecentMissions({ missions, records, onSelect }: {
  missions: MissionView[]
  records: HistoryEntry[]
  onSelect: (id: string) => void
}): React.JSX.Element {
  const [limit, setLimit] = useState(PAGE)
  const shown = missions.slice(0, limit)

  const groups: { label: string; list: MissionView[] }[] = []
  for (const m of shown) {
    const label = dayLabel(m.createdAt)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.list.push(m)
    else groups.push({ label, list: [m] })
  }
  const anyRecord = shown.some((m) => recordFor(m.name, records))

  return (
    <section data-testid="overview-missions">
      <h3 className="mb-2 section-title">Recent missions</h3>
      {missions.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No missions yet</p>
      ) : (
        <>
          {!anyRecord && <p className="mb-2 text-[12px] text-faint">No records yet</p>}
          {groups.map((g) => (
            <div key={g.label} className="mb-3">
              <div className="mb-1 text-[11px] text-faint">{g.label}</div>
              <ul className="space-y-1.5">
                {g.list.map((m) => {
                  const st = missionStatus(m)
                  const summary = recordFor(m.name, records)?.summary
                  return (
                    <li key={m.id}>
                      <button type="button" data-testid="overview-mission-card" data-mission-id={m.id} onClick={() => onSelect(m.id)}
                        className="w-full min-w-0 cursor-pointer rounded-md border bg-card px-3 py-2 text-left transition-colors hover:bg-accent">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{m.name}</span>
                          <span className={cn('shrink-0 rounded border border-current/40 px-1.5 py-px text-[10.5px]', st.cls)}>{st.label}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-faint">{ago(m.createdAt)}</div>
                        {summary && <p className="mt-1 line-clamp-2 text-[12px] text-muted-foreground">{summary}</p>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          {missions.length > limit && (
            <Button size="sm" variant="outline" className="text-xs" onClick={() => setLimit((n) => n + PAGE)}>
              Show more ({missions.length - limit})
            </Button>
          )}
        </>
      )}
    </section>
  )
}
