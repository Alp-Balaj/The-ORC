import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Compass, GitBranch, History, Play } from 'lucide-react'
import { shownAgents, type MainSessionView, type MissionView, type QueueItem, type QueueView, type SpaceView } from '../../../shared/types'
import { agentTier, missionAttention, tierBg, type Tier } from '../lib/attention'
import { ago, cn, formatTokens } from '../lib/utils'
import { StatusDot, statusLabel } from './AgentCard'
import { DetailPanel, type Selection } from './overview/DetailPanel'
import { GitGraph } from './overview/GitGraph'
import { useOverviewLog, useRecords } from './overview/data'
import { RecentMissions } from './overview/RecentMissions'
import { Button } from './ui/button'

const sectionTitle = 'mb-2 section-title'
const chip = 'inline-flex items-center gap-1 rounded border px-1.5 py-px font-mono text-[11px] text-muted-foreground'

interface WaitItem { key: string; missionId: string; mission: string; tier: Tier; label: string; detail: string; at: number }

/** Everything in this repo that is waiting on the owner, most urgent first. */
function waitingItems(ms: MissionView[]): WaitItem[] {
  const out: WaitItem[] = []
  for (const m of ms) {
    if (m.state === 'stopped') continue
    const add = (key: string, tier: Tier, label: string, detail: string, at = m.createdAt): void => void out.push({ key: `${m.id}:${key}`, missionId: m.id, mission: m.name, tier, label, detail, at })
    for (const a of shownAgents(m)) {
      const t = agentTier(a)
      if (t === 'error') add(a.name, 'error', a.merge === 'conflict' ? 'Conflict' : 'Crashed', a.merge === 'conflict' ? `${a.name} has a merge conflict` : `${a.name} crashed`)
      else if (t === 'needs') add(a.name, 'needs', a.question ? 'Question' : 'Permission', a.question ? `${a.name} asks: ${a.question}` : `${a.name} is waiting on you for permission`)
      else if (t === 'ready') add(a.name, 'ready', 'Ready to review', `${a.name} finished; review and merge its work`)
    }
    if (m.split?.status === 'pending') add('split', 'needs', 'Plan check', `Approve the proposed split (${m.split.workers.length} workers)`)
    if (m.gate && !m.gate.ok && !m.gate.running) add('gate', 'error', 'Gate failed', `${m.gate.command} failed`, m.gate.at)
    if (m.integrateError) add('integrate', 'error', 'Conflict', `Integration into the ORC branch conflicts: ${m.integrateError.files.slice(0, 2).join(', ') || m.integrateError.message}`, m.integrateError.at)
    else if (m.verifier && !m.mergedToMain && !m.integrated && m.agents.length > 0 && m.agents.every((a) => a.status === 'done' || a.status === 'exited') && m.merged.length > 0) add('integrate-ready', 'ready', 'Ready to integrate', `${m.merged.length} merged into the mission branch`)
  }
  const rank: Record<Tier, number> = { error: 0, needs: 1, ready: 2, working: 3, done: 4 }
  return out.sort((a, b) => rank[a.tier] - rank[b.tier] || b.at - a.at)
}

/** One repo's overview, in priority order: main session, what waits on you, missions, backlog, activity. */
export function RepoDashboard({ root, space, missions, main, onOpenMission, onOpenMain, onOpenHistory }: {
  root: string
  space: SpaceView | undefined
  missions: MissionView[]
  main: MainSessionView | undefined
  onOpenMission: (id: string) => void
  onOpenMain: () => void
  onOpenHistory?: () => void
}): React.JSX.Element {
  const [queue, setQueue] = useState<QueueView | null>(null)
  const [queueState, setQueueState] = useState<'loading' | 'ok' | 'error'>('loading')
  useEffect(() => {
    let live = true
    setQueueState('loading')
    void window.orc.listQueues().then(
      (qs) => { if (live) { setQueue(qs.find((q) => q.root === root) ?? null); setQueueState('ok') } },
      () => { if (live) setQueueState('error') }
    )
    const off = window.orc.onQueues((qs) => setQueue(qs.find((q) => q.root === root) ?? null))
    return () => {
      live = false
      off()
    }
  }, [root])

  const name = space?.name ?? root.split(/[\\/]/).pop() ?? root
  const ms = missions.filter((m) => m.repoPath === root).sort((a, b) => b.createdAt - a.createdAt)
  const runningMs = ms.filter((m) => m.state === 'running' && !m.mergedToMain)
  const stoppedMs = ms.filter((m) => m.state === 'stopped' && !m.mergedToMain)
  const mergedMs = ms.filter((m) => m.mergedToMain)
  const mainBranch = ms[0]?.mainBranch ?? null
  const orcBranch = ms.find((m) => m.integrated)?.baseBranch ?? null
  const totalTokens = ms.reduce((n, m) => n + m.tokens, 0)
  const waiting = waitingItems(ms)
  const [selection, setSelection] = useState<Selection | null>(null)
  const log = useOverviewLog(root)
  const records = useRecords(root)

  const mainLive = !!main && main.status !== 'off' && main.status !== 'exited'
  const mainDot = main && main.status !== 'off' ? main.status : 'exited'

  const items: QueueItem[] = queue?.items ?? []
  const count = (s: QueueItem['status']): number => items.filter((i) => i.status === s).length
  const nextItem = items.find((i) => i.status === 'queued')
  const queueLabel = queue?.pausedReason ? `Paused: ${queue.pausedReason}` : queue?.running ? 'Running' : 'Not running'

  const oneMission = new Set(ms.filter((m) => m.feed.length > 0).map((m) => m.id)).size <= 1
  const recent = ms.flatMap((m) => m.feed.map((e) => ({ e, m }))).sort((a, b) => b.e.at - a.e.at).slice(0, 10)

  const missionRow = (m: MissionView): React.JSX.Element => {
    const att = missionAttention(m)
    const live = m.agents.filter((a) => a.status !== 'done' && a.status !== 'exited').length
    return (
      <button key={m.id} type="button" onClick={() => onOpenMission(m.id)} title={att.title || undefined}
        className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-accent">
        <span className="flex w-2 shrink-0 justify-center">{att.tier && <span className={cn('size-1.5 rounded-full', tierBg[att.tier])} />}</span>
        <span className={cn('min-w-0 flex-1 truncate font-medium', m.state === 'stopped' && !m.mergedToMain && 'text-muted-foreground')}>{m.name}</span>
        <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{m.mergedToMain ? 'merged' : `${live} live`}</span>
        <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-faint">{m.tokens > 0 ? formatTokens(m.tokens) : ''}</span>
        <span className="w-16 shrink-0 text-right text-[11px] text-faint">{ago(m.createdAt)}</span>
      </button>
    )
  }
  const group = (label: string, list: MissionView[]): React.JSX.Element | null =>
    list.length === 0 ? null : (
      <div className="mb-2 last:mb-0">
        <div className="px-1.5 pb-0.5 text-[11px] text-faint">{label} · {list.length}</div>
        {list.map(missionRow)}
      </div>
    )

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-testid="repo-dashboard">
      <div className="mx-auto w-full max-w-6xl px-6 py-6">
        <header className="flex items-start gap-3 pb-5">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold tracking-tight">{name}</h2>
            <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={root}>{root}</p>
          </div>
          {onOpenHistory && <Button size="sm" variant="outline" className="shrink-0 text-xs" data-testid="dash-open-history" onClick={onOpenHistory}><History /> History</Button>}
        </header>

        {/* Main session: the owner's entry point. */}
        <section className="mb-5 flex items-center gap-3 rounded-lg border bg-card px-4 py-3" data-testid="dash-main">
          <Compass className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13px] font-medium">Main session <StatusDot status={mainDot} /></div>
            <div className="truncate text-[12px] text-muted-foreground" data-testid="dash-main-activity">
              {main?.activity || (mainLive ? statusLabel[mainDot] : 'Not started. Talk to the repo directly, outside any mission.')}
            </div>
          </div>
          <Button size="sm" variant={mainLive ? 'outline' : 'default'} className="shrink-0 text-xs" data-testid="dash-open-main" onClick={onOpenMain}>
            {mainLive ? 'Open terminal' : <><Play /> Start main session</>}
          </Button>
        </section>

        {ms.length === 0 ? (
          <section className="rounded-lg border border-dashed px-5 py-6" data-testid="dash-empty">
            <h3 className="text-[13px] font-medium">No missions in this repo yet</h3>
            <ol className="mt-3 space-y-2 text-[13px] text-muted-foreground">
              <li className="flex items-start gap-2"><span className="mt-px font-mono text-[11px] text-faint">1</span>Start a mission with the + on this repo's row in the sidebar.</li>
              <li className="flex items-start gap-2"><span className="mt-px font-mono text-[11px] text-faint">2</span>{space?.gateCommand ? <>Finished work runs the gate: <span className="font-mono">{space.gateCommand}</span></> : 'Optional: set a gate command so finished work is checked before it merges.'}</li>
              <li className="flex items-start gap-2"><span className="mt-px font-mono text-[11px] text-faint">3</span>Or queue tasks in the backlog and let them run one after another.</li>
            </ol>
          </section>
        ) : (
          <>
            <section className="border-t py-4" data-testid="dash-waiting">
              <h3 className={sectionTitle}>Needs you{waiting.length > 0 && <span className="ml-1.5 tabular-nums text-needs">{waiting.length}</span>}</h3>
              {waiting.length === 0 ? (
                <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Check className="size-3.5 text-working" />Nothing is waiting on you.</p>
              ) : (
                <div className="-mx-1.5">
                  {waiting.map((w) => (
                    <button key={w.key} type="button" onClick={() => onOpenMission(w.missionId)} data-testid="dash-wait-item" data-tier={w.tier}
                      className="flex w-full min-w-0 cursor-pointer items-baseline gap-3 rounded-md px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-accent">
                      <span className={cn('size-1.5 shrink-0 self-center rounded-full', tierBg[w.tier])} />
                      <span className="w-36 shrink-0 truncate font-medium">{w.label}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{w.detail}</span>
                      <span className="w-28 shrink-0 truncate text-right text-[11px] text-faint">{w.mission}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

          </>
        )}

        {runningMs.length > 0 && (
          <section className="border-t py-4" data-testid="dash-running">
            <h3 className={sectionTitle}>Running now<span className="ml-1.5 tabular-nums text-muted-foreground">{runningMs.length}</span></h3>
            <div className="-mx-1.5">
              {runningMs.map((m) => (
                <button key={m.id} type="button" onClick={() => onOpenMission(m.id)}
                  className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-accent">
                  <span className="size-1.5 shrink-0 rounded-full bg-working" />
                  <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
                  <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{m.agents.filter((a) => a.status !== 'done' && a.status !== 'exited').length} live</span>
                  <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-faint">{m.tokens > 0 ? formatTokens(m.tokens) : ''}</span>
                  <span className="w-16 shrink-0 text-right text-[11px] text-faint">{ago(m.createdAt)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="grid items-start gap-6 border-t py-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <GitGraph log={log} selectedSha={selection?.kind === 'commit' ? selection.sha : null}
            onSelect={(sha) => setSelection({ kind: 'commit', sha })} />
          <div className="min-w-0">
            {selection ? (
              <DetailPanel root={root} selection={selection} missions={ms} commits={log.commits} records={records}
                onSelect={setSelection} onClose={() => setSelection(null)} onOpenMission={onOpenMission} onOpenHistory={onOpenHistory} />
            ) : (
              <RecentMissions missions={ms} records={records} onSelect={(id) => setSelection({ kind: 'mission', id })} />
            )}
          </div>
        </div>

        {ms.length > 0 && (
          <section className="border-t py-4" data-testid="dash-missions">
            <h3 className={sectionTitle}>Missions</h3>
            <div className="-mx-1.5">
              {group('Running', runningMs)}
              {group('Stopped', stoppedMs)}
              {group('Merged to main', mergedMs)}
            </div>
          </section>
        )}

        <section className="border-t py-4" data-testid="dash-backlog">
          <h3 className={sectionTitle}>Backlog</h3>
          {queueState === 'loading' ? (
            <div className="h-4 w-48 animate-pulse rounded bg-muted" data-testid="dash-loading" />
          ) : queueState === 'error' ? (
            <p className="flex items-center gap-2 text-[13px] text-destructive" data-testid="dash-error"><AlertTriangle className="size-3.5" />Couldn't load the backlog.</p>
          ) : items.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">Backlog is empty.</p>
          ) : (
            <div className="space-y-1.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                <span className="text-foreground">{queueLabel}</span>
                <span className="text-faint">·</span><span>{count('queued')} queued</span>
                <span className="text-faint">·</span><span>{count('running')} running</span>
                <span className="text-faint">·</span><span>{count('paused')} paused</span>
                <span className="text-faint">·</span><span>{count('done')} done</span>
              </div>
              {nextItem && <p className="truncate text-muted-foreground">Next: <span className="text-foreground">{nextItem.title}</span></p>}
            </div>
          )}
        </section>

        {ms.length > 0 && (
          <section className="border-t py-4" data-testid="dash-activity">
            <h3 className={sectionTitle}>Recent activity{oneMission && recent[0] && <span className="ml-1.5 font-normal normal-case text-faint">{recent[0].m.name}</span>}</h3>
            {recent.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No activity yet.</p>
            ) : (
              <div className="-mx-1.5">
                {recent.map(({ e, m }) => (
                  <button key={`${m.id}:${e.id}`} type="button" onClick={() => onOpenMission(m.id)}
                    className="flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-accent">
                    {!oneMission && <span className="w-28 shrink-0 truncate text-muted-foreground">{m.name}</span>}
                    <span className="shrink-0 font-mono text-[10.5px] text-faint">{e.kind}</span>
                    <span className="min-w-0 flex-1 truncate">{e.text}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-faint">{ago(e.at)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        <footer className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-4" data-testid="dash-footer">
          {mainBranch && <span className={chip} title="Merge to main targets this branch"><GitBranch className="size-3" />{mainBranch}</span>}
          {orcBranch && <span className={chip} title="ORC branch: integrated missions land here"><GitBranch className="size-3" />{orcBranch}</span>}
          {space?.gateCommand && <span className="text-[12px] text-muted-foreground">Gate: <span className="font-mono">{space.gateCommand}</span></span>}
          {totalTokens > 0 && <span className="ml-auto text-[12px] tabular-nums text-muted-foreground">{formatTokens(totalTokens)} tokens</span>}
        </footer>
      </div>
    </div>
  )
}
