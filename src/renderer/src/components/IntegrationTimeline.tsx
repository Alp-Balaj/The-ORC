import { useEffect, useState } from 'react'
import { AlertTriangle, CircleCheck, CircleX, GitMerge, X } from 'lucide-react'
import type { DiffView as Diff, IntegrationEntry, MissionView } from '../../../shared/types'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { dialogPanel } from './ui/dialog'
import { DiffView } from './DiffView'

export const OpenIntegrationsEvent = 'orc:open-integrations'
export const openIntegrations = (missionId: string): void => { window.dispatchEvent(new CustomEvent(OpenIntegrationsEvent, { detail: missionId })) }

const ago = (t: number): string => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Small note: the ORC branch holds integrations that are not in main yet. Null when there is nothing ahead. */
export function AheadOfMainNote({ mission, className }: { mission: Pick<MissionView, 'integrations'>; className?: string }): React.JSX.Element | null {
  const ahead = mission.integrations.filter((e) => !e.inMain).length
  if (!ahead) return null
  const latest = mission.integrations[mission.integrations.length - 1]
  return (
    <span className={cn('rounded-full bg-waiting/15 px-2 py-0.5 text-[11px] text-waiting', className)} data-testid="ahead-of-main-note">
      ORC branch is ahead of main: integration {latest.n} ({latest.commit.slice(0, 7)}) is not merged yet
    </span>
  )
}

type Tone = 'ok' | 'warn' | 'bad' | null
const toneClass: Record<NonNullable<Tone>, string> = { ok: 'text-done', warn: 'text-waiting', bad: 'text-error' }
const verdictTone = (v: string | null, status: string): Tone => (status !== 'done' ? 'bad' : v === 'PASS' || v === 'done' ? 'ok' : v === 'CONCERNS' ? 'warn' : 'bad')

function Chip({ tone, label }: { tone: Tone; label: string }): React.JSX.Element {
  const Icon = tone === 'bad' ? CircleX : tone === 'warn' ? AlertTriangle : CircleCheck
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]', tone ? toneClass[tone] : 'text-muted-foreground')} data-tone={tone ?? 'none'}>
      {tone && <Icon className="size-3" />}{label}
    </span>
  )
}

function Details({ mission, e, latest }: { mission: MissionView; e: IntegrationEntry; latest: boolean }): React.JSX.Element {
  const [diff, setDiff] = useState<Diff | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [showPatch, setShowPatch] = useState(false)
  useEffect(() => {
    let live = true
    setDiff(null); setErr(null); setShowPatch(false)
    window.orc.integrationDiff(mission.id, e.n).then((d) => live && setDiff(d)).catch((x: unknown) => live && setErr(String(x instanceof Error ? x.message : x)))
    return () => { live = false }
  }, [mission.id, e.n, e.commit])
  const verdict = e.verifier ? (e.verifier.verdict ?? e.verifier.status) : null
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4" data-testid="integration-details">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Integration {e.n}</span>
        {latest && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-primary">Latest</span>}
        <code className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{e.commit.slice(0, 8)}</code>
        <span className="text-xs text-muted-foreground">{ago(e.at)}</span>
      </div>
      <p className="text-sm">{e.summary}</p>
      <div className="flex flex-wrap gap-1.5">
        <Chip tone={e.gate ? (e.gate.ok ? 'ok' : 'bad') : null} label={e.gate ? (e.gate.ok ? 'Gate passed' : 'Gate failed') : 'No gate result'} />
        <Chip tone={e.verifier ? verdictTone(verdict, e.verifier.status) : null} label={e.verifier ? `Verifier: ${verdict}` : 'Verifier not run'} />
        <Chip tone={e.inMain ? 'ok' : 'warn'} label={e.inMain ? 'In main' : 'Not in main yet'} />
      </div>
      <div className="text-xs">
        <div className="mb-1 text-muted-foreground">Merged leads</div>
        {e.leads.length ? (
          <ul className="space-y-0.5">{e.leads.map((l, i) => <li key={l}>{l}{e.branches[i] && <span className="text-muted-foreground"> · {e.branches[i]}</span>}</li>)}</ul>
        ) : <span className="text-muted-foreground">None recorded.</span>}
      </div>
      <div className="text-xs" data-testid="integration-diff-summary">
        <div className="mb-1 flex items-center gap-2 text-muted-foreground">
          Diff summary{e.n > 1 ? ` vs integration ${e.n - 1}` : ''}
          {diff && diff.patch && <Button size="sm" variant="ghost" onClick={() => setShowPatch((v) => !v)}>{showPatch ? 'Hide patch' : 'Show patch'}</Button>}
        </div>
        {err || e.diffError ? <span className="text-error" data-testid="integration-diff-unavailable">Diff unavailable: {err ?? e.diffError}</span> : !diff ? <span className="text-muted-foreground">Loading…</span> : diff.files.length === 0 ? <span className="text-muted-foreground">No file changes.</span> : (
          <ul className="space-y-0.5 font-mono">
            {diff.files.map((f) => <li key={f.path} className="flex gap-2"><span className="min-w-0 flex-1 truncate">{f.path}</span><span className="text-done">+{f.added}</span><span className="text-error">−{f.removed}</span></li>)}
          </ul>
        )}
        {showPatch && diff && <div className="mt-2"><DiffView diff={diff} /></div>}
      </div>
    </div>
  )
}

/** Newest-first list + details of every integration a mission made. */
export function IntegrationTimeline({ mission, onClose }: { mission: MissionView; onClose: () => void }): React.JSX.Element {
  const list = [...mission.integrations].reverse()
  const [sel, setSel] = useState<number | null>(null)
  const cur = list.find((e) => e.n === sel) ?? list[0]
  const ahead = mission.integrations.filter((e) => !e.inMain).length
  useEffect(() => {
    const k = (ev: KeyboardEvent): void => { if (ev.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} data-testid="integration-timeline">
      <div className={dialogPanel('lg', 'h-[28rem] max-w-[760px]')} role="dialog" aria-label={`Integrations of ${mission.name}`}>
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          <GitMerge className="size-4 text-primary" />
          <span className="text-sm font-semibold">Integrations · {mission.name}</span>
          <span className="text-xs text-muted-foreground" data-testid="integration-count">{list.length}</span>
          {list.length > 0 && (
            <span className={cn('ml-2 rounded-full px-2 py-0.5 text-[11px]', ahead ? 'bg-waiting/15 text-waiting' : 'bg-done/15 text-done')} data-testid="integration-ahead">
              {ahead ? `ORC branch is ${ahead} integration${ahead === 1 ? '' : 's'} ahead of main` : 'Everything is in main'}
            </span>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose} aria-label="Close"><X /></Button>
        </div>
        {list.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center" data-testid="integration-empty">
            <GitMerge className="size-6 text-muted-foreground" />
            <div className="text-sm font-medium">Not integrated yet</div>
            <div className="max-w-xs text-xs text-muted-foreground">Once this mission passes its gate and Verifier and you press Integrate, each integration into the ORC branch is listed here.</div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <ul className="w-56 shrink-0 overflow-y-auto border-r p-1.5" data-testid="integration-list">
              {list.map((e, i) => (
                <li key={e.n}>
                  <button type="button" onClick={() => setSel(e.n)} data-testid="integration-row" className={cn('w-full rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted', cur.n === e.n && 'bg-muted')}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">Integration {e.n}</span>
                      {i === 0 && <span className="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">Latest</span>}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-muted-foreground"><code>{e.commit.slice(0, 7)}</code><span>{ago(e.at)}</span></div>
                    <div className={cn('mt-0.5 text-[11px]', e.inMain ? 'text-done' : 'text-waiting')}>{e.inMain ? 'In main' : 'Ahead of main'}</div>
                  </button>
                </li>
              ))}
            </ul>
            <Details mission={mission} e={cur} latest={cur.n === list[0].n} />
          </div>
        )}
      </div>
    </div>
  )
}

/** Mounted once: opens the timeline for the mission named by an `orc:open-integrations` event. */
export function IntegrationTimelineHost({ missions }: { missions: MissionView[] }): React.JSX.Element | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const h = (e: Event): void => setId((e as CustomEvent<string>).detail)
    window.addEventListener(OpenIntegrationsEvent, h)
    return () => window.removeEventListener(OpenIntegrationsEvent, h)
  }, [])
  const m = id ? missions.find((x) => x.id === id) : null
  return m ? <IntegrationTimeline mission={m} onClose={() => setId(null)} /> : null
}
