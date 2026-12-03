import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, FlaskConical, Loader2, X } from 'lucide-react'
import type { MissionView, QaRunView, QaSkip as QaSkipT } from '../../../shared/types'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { dialogPanel } from './ui/dialog'

/** Latest QA run of a mission (qaRuns is newest last), or null. */
export function latestQa(m: MissionView | null | undefined): QaRunView | null {
  const runs = m?.qaRuns ?? []
  return runs.length ? runs[runs.length - 1] : null
}

/** "Run QA": starts a QA session on the mission's current commit. Disabled while a run is going. */
export function QaRunButton({ mission }: { mission: MissionView }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = latestQa(mission)?.state === 'running'
  const start = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const r = await window.orc.runQa(mission.id)
      if (r && r.ok === false) setError(r.message)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }
  const off = running || busy || mission.state !== 'running'
  return (
    <span className="relative inline-flex shrink-0">
      <Button
        size="xs"
        variant="outline"
        data-testid="qa-run"
        disabled={off}
        title={running ? 'QA is running' : mission.state !== 'running' ? 'The mission is not running' : 'Start a QA session that tests the mission’s current commit'}
        onClick={() => void start()}
      >
        {running || busy ? <Loader2 className="animate-spin" /> : <FlaskConical />} {running ? 'QA running…' : busy ? 'Starting…' : 'Run QA'}
      </Button>
      {error && (
        <div role="alert" className="absolute top-full right-0 z-30 mt-1 flex w-[300px] flex-col gap-1.5 rounded-lg border border-destructive/50 bg-card p-2.5 text-xs shadow-xl" data-testid="qa-run-error">
          <span className="flex items-start gap-2 break-words text-destructive"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />Couldn't start QA: {error}</span>
          <Button size="xs" variant="ghost" className="self-end" onClick={() => setError(null)}>Dismiss</Button>
        </div>
      )}
    </span>
  )
}

const stateMeta: Record<QaRunView['state'], { cls: string; icon: React.JSX.Element; text: string }> = {
  running: { cls: 'bg-working/12 text-working ring-working/20', icon: <Loader2 className="size-3 animate-spin" />, text: 'QA running' },
  passed: { cls: 'bg-done/12 text-done ring-done/20', icon: <Check className="size-3" />, text: 'QA passed' },
  failed: { cls: 'bg-destructive/12 text-destructive ring-destructive/25', icon: <X className="size-3" />, text: 'QA failed' },
  error: { cls: 'bg-needs/15 text-needs ring-needs/35', icon: <AlertTriangle className="size-3" />, text: 'QA error' }
}

/** Severity words vary; map the common ones onto the app's status colours. */
function severityCls(s: string): string {
  const v = s.toLowerCase()
  if (/crit|block|high|major|severe|error/.test(v)) return 'bg-destructive/12 text-destructive ring-destructive/25'
  if (/med|warn|moder/.test(v)) return 'bg-needs/15 text-needs ring-needs/35'
  return 'bg-muted text-muted-foreground ring-border'
}

/** Latest QA run as a small chip; click it for the summary, commit tested and findings. */
export function QaBadge({ run }: { run: QaRunView | null }): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  if (!run) return null
  const meta = stateMeta[run.state]
  const n = run.findings.length
  return (
    <div ref={ref} className="relative shrink-0" data-testid="qa-badge" data-state={run.state}>
      <button
        type="button"
        aria-expanded={open}
        title={`Latest QA run on ${run.commit.slice(0, 7)}. Click for details.`}
        className={cn('inline-flex h-4.5 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-xs font-medium leading-4 ring-1 ring-inset outline-none focus-visible:ring-2 focus-visible:ring-ring', meta.cls)}
        onClick={() => setOpen((o) => !o)}
      >
        {meta.icon} {meta.text}
        {n > 0 && <span className="font-mono opacity-80">· {n}</span>}
        <ChevronDown className={cn('size-3 opacity-60 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute top-full left-0 z-40 mt-1 flex max-h-[60vh] w-[380px] max-w-[80vw] flex-col overflow-hidden rounded-lg border bg-card text-xs shadow-xl" data-testid="qa-details">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <span className={cn('inline-flex items-center gap-1 font-medium', meta.cls.split(' ').find((c) => c.startsWith('text-')))}>{meta.icon} {meta.text}</span>
            <span className="ml-auto font-mono text-faint" title={run.commit}>{run.commit.slice(0, 7)}</span>
            <span className="text-faint">· {run.trigger === 'button' ? 'Run QA' : 'coordinator'}</span>
          </div>
          <div className="min-h-0 overflow-y-auto">
            {run.focus && <p className="border-b px-3 py-2 text-muted-foreground"><span className="text-faint">Focus: </span>{run.focus}</p>}
            {run.summary && <p className="border-b px-3 py-2 leading-relaxed whitespace-pre-wrap text-foreground" data-testid="qa-summary">{run.summary}</p>}
            {n > 0 ? (
              <ul className="divide-y" data-testid="qa-findings">
                {run.findings.map((f, i) => (
                  <li key={i} className="px-3 py-2">
                    <div className="flex items-start gap-2">
                      <span className={cn('mt-px inline-flex h-4 shrink-0 items-center rounded-sm px-1 text-[10.5px] font-semibold uppercase ring-1 ring-inset', severityCls(String(f.severity)))}>{String(f.severity)}</span>
                      <span className="min-w-0 font-medium break-words">{f.title}</span>
                    </div>
                    {f.detail && <p className="mt-1 leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">{f.detail}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 py-2 text-muted-foreground">{run.state === 'running' ? `${run.sessionName} is testing. Findings appear here when it reports.` : 'No findings.'}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

type QaSkip = QaSkipT
const skipWord: Record<QaSkip['state'], string> = { none: 'no QA run', running: 'QA running', failed: 'QA failed', error: 'QA error' }

/**
 * Wraps a Merge to main action: asks qaSkips(repo) first and, when some missions going to main
 * haven't passed QA, shows "Are you sure you want to skip QA?" (Yes merges, No cancels).
 */
export function useQaSkipConfirm(repo: string): { guard: (proceed: () => void) => void; dialog: React.JSX.Element | null } {
  const [pending, setPending] = useState<{ skips: QaSkip[]; proceed: () => void } | null>(null)
  const guard = (proceed: () => void): void => {
    window.orc.qaSkips(repo)
      .then((skips) => (skips.length ? setPending({ skips, proceed }) : proceed()))
      // If the check itself fails, don't block the merge the human asked for.
      .catch(() => proceed())
  }
  const dialog = pending ? <QaSkipDialog skips={pending.skips} onNo={() => setPending(null)} onYes={() => { const p = pending.proceed; setPending(null); p() }} /> : null
  return { guard, dialog }
}

export function QaSkipDialog({ skips, onYes, onNo }: { skips: QaSkip[]; onYes: () => void; onNo: () => void }): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onNo() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onNo])
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onNo()}>
      <div role="alertdialog" aria-modal="true" aria-label="Are you sure you want to skip QA?" data-testid="qa-skip-dialog" className={dialogPanel('sm')}>
        <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-2">
          <FlaskConical className="mt-0.5 size-4 shrink-0 text-needs" />
          <h2 className="text-[14px] font-semibold">Are you sure you want to skip QA?</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-t px-4 py-3 text-[12.5px]">
          <p className="text-muted-foreground">{skips.length === 1 ? 'This mission goes' : 'These missions go'} to main without a passed QA run:</p>
          <ul className="mt-2 space-y-1" data-testid="qa-skip-list">
            {skips.map((s) => (
              <li key={s.missionId} className="flex items-center gap-2">
                <span className={cn('size-1.5 shrink-0 rounded-full', s.state === 'failed' ? 'bg-destructive' : s.state === 'running' ? 'bg-working' : s.state === 'error' ? 'bg-needs' : 'bg-faint')} />
                <span className="min-w-0 truncate" title={s.name}>{s.name}</span>
                <span className="ml-auto shrink-0 text-faint">{skipWord[s.state]}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button variant="outline" size="sm" autoFocus data-testid="qa-skip-no" onClick={onNo}>No</Button>
          <Button size="sm" data-testid="qa-skip-yes" onClick={onYes}>Yes</Button>
        </div>
      </div>
    </div>
  )
}
