import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Clock, X } from 'lucide-react'
import type { MissionView } from '../../../shared/types'
import { sinceAway } from '../../../shared/comms'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

const SEEN_KEY = 'orc.lastSeen'
/** Away at least this long before coming back shows the strip. */
const AWAY_MS = 2 * 60_000

function readSeen(): number | null {
  try {
    const v = Number(localStorage.getItem(SEEN_KEY))
    return v > 0 ? v : null
  } catch {
    return null
  }
}

function writeSeen(t: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(t))
  } catch {
    /* storage unavailable: the strip just resets next time */
  }
}

/** Strip under the header: what finished, runs and waits on you since the window was last looked at. */
export function SinceAway({ missions, onSelect }: { missions: MissionView[]; onSelect: (terminalId: string) => void }): React.JSX.Element | null {
  // The `since` snapshot is taken when the owner comes back; the stored last-seen moves to now at that point.
  const [since, setSince] = useState<number | null>(() => readSeen())
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let leftAt: number | null = null
    const leave = (): void => {
      leftAt ??= Date.now()
    }
    const back = (): void => {
      if (document.hidden) return
      const t0 = leftAt
      leftAt = null
      if (t0 === null || Date.now() - t0 < AWAY_MS) return
      setSince(readSeen())
      writeSeen(Date.now())
    }
    const onVisibility = (): void => (document.hidden ? leave() : back())
    window.addEventListener('blur', leave)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const summary = useMemo(() => (since === null ? null : sinceAway(missions, since)), [missions, since])
  if (!summary || (summary.finished.length === 0 && summary.waiting.length === 0)) return null

  const dismiss = (): void => {
    writeSeen(Date.now())
    setSince(null)
    setOpen(false)
  }

  return (
    <div className="col-span-full flex min-w-0 shrink-0 flex-col gap-1 border-b bg-panel px-3 py-1.5 text-xs" data-testid="since-away" role="status">
      <div className="flex min-w-0 items-center gap-2">
        <Clock className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">
          <span className="font-medium">Since you were away:</span>{' '}
          <span className="text-muted-foreground">
            {summary.finished.length} finished, {summary.running} running, <span className={cn(summary.waiting.length > 0 && 'font-medium text-needs')}>{summary.waiting.length} waiting on you</span>
          </span>
        </span>
        <Button size="xs" variant="ghost" className="ml-auto shrink-0" aria-expanded={open} data-testid="since-away-toggle" onClick={() => setOpen((v) => !v)}>
          Details <ChevronDown className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
        <Button size="icon-sm" variant="ghost" className="shrink-0" aria-label="Dismiss" data-testid="since-away-dismiss" onClick={dismiss}>
          <X />
        </Button>
      </div>
      {open && (
        <div className="grid min-w-0 gap-2 pl-6 pt-1 sm:grid-cols-2">
          {summary.waiting.length > 0 && (
            <ul className="min-w-0 space-y-px">
              {summary.waiting.map((w) => (
                <li key={w.terminalId}>
                  <button
                    type="button"
                    className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-foreground transition-colors hover:bg-accent"
                    data-testid="since-away-waiting"
                    title={`${w.missionName}: ${w.agent}${w.reason ? ` · ${w.reason}` : ''}`}
                    onClick={() => onSelect(w.terminalId)}
                  >
                    <span className="size-1.5 shrink-0 rounded-full bg-needs" />
                    <span className="min-w-0 truncate">{w.missionName}: {w.agent}{w.reason ? <span className="text-muted-foreground"> · {w.reason}</span> : null}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {summary.finished.length > 0 && (
            <ul className="min-w-0 space-y-px text-muted-foreground">
              {summary.finished.map((f, i) => (
                <li key={i} className="min-w-0 truncate px-1.5 py-1" title={f}>{f}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
