import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowLeft, Bot, Check, CheckCircle2, CircleDashed, GitMerge, ListChecks, Upload, Loader2, Play, Send, ShieldCheck, Undo2, X, XCircle } from 'lucide-react'
import type { AgentView, DiffView as Diff, MissionView, SpaceView } from '../../../shared/types'
import { cn } from '../lib/utils'
import { emitShortcut } from '../lib/shortcuts'
import { DiffView } from './DiffView'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { openIntegrations, AheadOfMainNote } from './IntegrationTimeline'

/** Plan check: the coordinator's proposed split, waiting for the human. */
export function SplitPanel({ mission }: { mission: MissionView }): React.JSX.Element | null {
  const [note, setNote] = useState('')
  const s = mission.split
  if (!s || s.status !== 'pending') return null
  const decide = (approve: boolean): void => {
    const trimmed = note.trim()
    if (note && !trimmed) console.debug('[split] approval note was blank after trimming; sending null instead of whitespace')
    void window.orc.decideSplit(mission.id, approve, trimmed || null)
  }
  return (
    <div className="border-b border-needs/30 bg-needs/5 px-4 py-3" data-testid="split-panel">
      <div className="flex items-center gap-2 text-base font-semibold">
        <ListChecks className="size-4 shrink-0 text-needs" />
        The coordinator proposes a split
        <span className="font-normal text-muted-foreground">· {s.workers.length} worker{s.workers.length === 1 ? '' : 's'}</span>
      </div>
      {s.summary && <p className="mt-1 pl-6 text-sm leading-relaxed text-muted-foreground">{s.summary}</p>}
      <ul className="mt-2.5 grid gap-2 pl-6 sm:grid-cols-2 min-[1440px]:grid-cols-3">
        {s.workers.map((w) => (
          <li key={w.name} className="rounded-lg border border-border bg-card px-3 py-2 transition-colors hover:border-border-strong">
            <div className="text-sm font-medium text-foreground">{w.name}</div>
            <div className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted-foreground" title={w.task}>{w.task}</div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center gap-1.5 pl-6">
        <Input placeholder="Note for the coordinator (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="max-w-md flex-1" data-testid="split-note" />
        <Button size="sm" variant="ghost-destructive" onClick={() => decide(false)} data-testid="reject-split"><X /> Reject</Button>
        <Button size="sm" onClick={() => decide(true)} data-testid="approve-split"><Check /> Approve</Button>
      </div>
    </div>
  )
}

function useDiff(load: () => Promise<Diff | null>, deps: unknown[]): { diff: Diff | null; error: string | null; loading: boolean } {
  const [diff, setDiff] = useState<Diff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    setDiff(null)
    setError(null)
    setLoading(true)
    load()
      .then((d) => live && setDiff(d))
      .catch((e: unknown) => {
        if (!live) return
        setDiff(null)
        setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
    // deps are caller-supplied and load is an inline closure that changes every render, so neither can be listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { diff, error, loading }
}

function DiffArea({ diff, error, loading, empty }: { diff: Diff | null; error: string | null; loading: boolean; empty: string }): React.JSX.Element {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {error ? <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-destructive/50 px-4 text-center text-base text-destructive" data-testid="diff-error">Couldn't load the diff: {error}</div> : diff ? <DiffView diff={diff} /> : <div className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong text-base text-faint" role="status">{loading && <Loader2 className="size-3.5 animate-spin" />}{loading ? 'Loading the diff…' : empty}</div>}
    </div>
  )
}

function DiffStats({ diff }: { diff: Diff | null }): React.JSX.Element | null {
  if (!diff) return null
  const added = diff.files.reduce((n, f) => n + f.added, 0)
  const removed = diff.files.reduce((n, f) => n + f.removed, 0)
  return (
    <div className="text-sm text-muted-foreground tabular-nums">
      {diff.files.length} file{diff.files.length === 1 ? '' : 's'} · <span className="text-working">+{added}</span> <span className="text-destructive">−{removed}</span> · {diff.commits} commit{diff.commits === 1 ? '' : 's'}
    </div>
  )
}

/** The worker's report as Done / Left / Needs from you; falls back to the plain done summary. */
function ReportBlocks({ a }: { a: AgentView }): React.JSX.Element | null {
  if (!a.report) {
    return a.doneSummary ? <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground" data-testid="report-fallback">{a.doneSummary}</p> : null
  }
  return (
    <div className="grid max-w-3xl gap-1.5 text-sm leading-relaxed" data-testid="report-blocks">
      <div className="flex gap-2"><span className="w-[7.5rem] shrink-0 font-medium text-foreground">Done</span><span className="min-w-0 break-words text-muted-foreground">{a.report.done}</span></div>
      {a.report.left && <div className="flex gap-2"><span className="w-[7.5rem] shrink-0 font-medium text-foreground">Left</span><span className="min-w-0 break-words text-muted-foreground">{a.report.left}</span></div>}
      {a.report.needsFromHuman && <div className="flex gap-2 text-needs"><span className="w-[7.5rem] shrink-0 font-medium">Needs from you</span><span className="min-w-0 break-words">{a.report.needsFromHuman}</span></div>}
    </div>
  )
}

/** Checkpointed: one worker's diff, approve or send back. */
export function ReviewScreen({ mission, agent, onBack }: { mission: MissionView; agent: string; onBack: () => void }): React.JSX.Element {
  const a = mission.agents.find((x) => x.name === agent)
  const { diff, error: diffError, loading } = useDiff(() => window.orc.workerDiff(mission.id, agent), [mission.id, agent, a?.merge])
  const [note, setNote] = useState('')
  const [changesNote, setChangesNote] = useState('')
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="review-screen">
      <div className="flex items-start gap-2 px-4 pt-3 pb-2.5">
        <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft /> Terminal</Button>
        <div className="min-w-0 flex-1 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold">Review {agent}</span>
            {a?.branch && <Badge variant="outline">{a.branch}</Badge>}
          </div>
          <div className="mt-1"><DiffStats diff={diff} /></div>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-4 pb-3">
        {a && <ReportBlocks a={a} />}
        <DiffArea diff={diff} error={diffError} loading={loading} empty="No diff to show." />
      </div>
      {a?.merge === 'review' ? (
        <div className="flex items-center gap-2 border-t border-border bg-background px-4 py-2.5">
          {a.status === 'exited' ? (
            <span className="text-sm text-muted-foreground">{agent} {a.exitKind === 'crashed' ? 'crashed' : 'was stopped'}, so it can't be sent back.</span>
          ) : (
            <>
              <Input placeholder="What should change?" value={note} onChange={(e) => setNote(e.target.value)} className="max-w-md flex-1" />
              <Button variant="outline" disabled={!note.trim()} onClick={() => void window.orc.sendBack(mission.id, agent, note).then(onBack)}><Undo2 /> Send back</Button>
            </>
          )}
          <Button className="ml-auto" onClick={() => void window.orc.approveWorker(mission.id, agent).then(onBack)} data-testid="approve-worker"><GitMerge /> Approve and merge into integration</Button>
        </div>
      ) : a && a.status !== 'exited' ? (
        <div className="flex items-center gap-2 border-t border-border bg-background px-4 py-2.5">
          <span className="shrink-0 text-sm text-faint">State: {a.merge ?? 'not reported yet'}</span>
          <Input placeholder="What should change?" value={changesNote} onChange={(e) => setChangesNote(e.target.value)} className="max-w-md flex-1" data-testid="changes-note" />
          <Button
            variant="outline"
            disabled={!changesNote.trim()}
            data-testid="request-changes"
            onClick={() => void window.orc.requestChanges(mission.id, agent, changesNote.trim()).then(() => { setChangesNote(''); onBack() })}
          >
            <Undo2 /> Request changes
          </Button>
        </div>
      ) : (
        <div className="border-t border-border bg-background px-4 py-2.5 text-sm text-faint">{a ? `State: ${a.merge ?? 'not reported yet'}` : `${agent} is no longer in this mission.`}</div>
      )}
    </div>
  )
}

function StatusIcon({ state }: { state: 'pass' | 'fail' | 'warn' | 'running' | 'idle' }): React.JSX.Element {
  if (state === 'pass') return <CheckCircle2 className="size-4 shrink-0 text-working" />
  if (state === 'fail') return <XCircle className="size-4 shrink-0 text-destructive" />
  if (state === 'warn') return <AlertTriangle className="size-4 shrink-0 text-needs" />
  if (state === 'running') return <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
  return <CircleDashed className="size-4 shrink-0 text-faint" />
}

function StaleNote({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="mt-1.5 flex items-center gap-1 text-xs text-needs"><AlertTriangle className="size-3.5 shrink-0" /> {children}</div>
}

/** The ORC branch's name in git (mission-git.ts OrcBranch). */
export const OrcBranch = 'orc-integration'

/** Integrate: the mission's combined diff, the gate, the Verifier, and the button that merges it
 *  into the repo's ORC branch. Merge to main (OrcMergeScreen) later brings the ORC branch to main. */
export function MergeScreen({ mission, space, onBack, onRemoved }: { mission: MissionView; space: SpaceView | undefined; onBack: () => void; onRemoved?: () => void }): React.JSX.Element {
  const { diff, error: diffError, loading } = useDiff(() => window.orc.missionDiff(mission.id), [mission.id, mission.integrationCommit, mission.integrated?.commit, mission.integrations.length, mission.merged.length])
  const [gateCmd, setGateCmd] = useState(space?.gateCommand ?? '')
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  /** The verifier run (its `at`) whose findings were sent to the lead. */
  const [findingsSentFor, setFindingsSentFor] = useState<number | null>(null)
  useEffect(() => setGateCmd(space?.gateCommand ?? ''), [space?.gateCommand])

  const v = mission.verifier
  const stale = v && v.integrationCommit !== mission.integrationCommit
  const gateStale = mission.gate && !mission.gate.running && mission.integrationCommit && mission.gate.at < (mission.feed.findLast((f) => f.kind === 'merge')?.at ?? 0)

  const gateRunning = mission.gate?.running
  const gateState = !mission.gate ? 'idle' : gateRunning ? 'running' : mission.gate.ok ? 'pass' : 'fail'
  const gateText = !mission.gate ? (space?.gateCommand ? 'not run' : 'none configured') : gateRunning ? 'running' : mission.gate.ok ? 'passed' : `failed (exit ${mission.gate.exitCode})`
  const verdict = v ? (/VERDICT:\s*(\w+)/.exec(v.report)?.[1] ?? v.status) : null
  const verifierPass = !!v && /VERDICT:\s*PASS/.test(v.report)
  const verifierState = !v ? 'idle' : v.status === 'running' ? 'running' : verifierPass ? 'pass' : 'warn'
  const unmerged = mission.agents.filter((a) => a.role === 'worker' && a.merge !== 'merged')
  const integrated = !!mission.integrated && mission.integrated.integrationCommit === mission.integrationCommit
  const newSince = !!mission.integrated && !integrated
  const conflictState = mission.merged.length === 0 ? 'idle' : mission.integrateError && !integrated ? 'fail' : unmerged.length ? 'warn' : 'pass'
  const conflictText = mission.merged.length === 0 ? 'nothing merged yet' : mission.integrateError && !integrated ? `with the ORC branch: ${mission.integrateError.files.join(', ') || 'see below'}` : unmerged.length ? `${unmerged.length} worker${unmerged.length === 1 ? '' : 's'} not merged` : 'none'

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="merge-screen">
      <div className="flex items-start gap-2 px-4 pt-3 pb-2.5">
        <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft /> Terminal</Button>
        <div className="min-w-0 flex-1 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold">Integrate {mission.name} into the ORC branch</span>
            <Badge variant="outline">integration/{mission.name}</Badge>
            <AheadOfMainNote mission={mission} />
            <Button size="sm" variant="ghost" onClick={() => openIntegrations(mission.id)} data-testid="open-integrations"><GitMerge /> Integrations ({mission.integrations.length})</Button>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <DiffStats diff={diff} />
            <span className="truncate text-sm text-muted-foreground" title={mission.merged.join(', ')}>{mission.merged.length} worker{mission.merged.length === 1 ? '' : 's'} merged: {mission.merged.join(', ') || 'none yet'}</span>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-4">
        {mission.mergedToMain ? (
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-border bg-card p-6 text-center" data-testid="merged-success">
            <CheckCircle2 className="size-10 text-working" />
            <div className="text-lg font-semibold">Merged to {mission.mainBranch}</div>
            <div className="font-mono text-sm text-muted-foreground" title={mission.mergedToMain.commit}>{mission.mergedToMain.commit.slice(0, 8)}</div>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" onClick={() => void window.orc.removeMission(mission.id).then(() => onRemoved?.())} data-testid="merged-remove-mission">Remove mission</Button>
              <Button onClick={() => emitShortcut('newMission')} data-testid="merged-new-mission">New mission</Button>
            </div>
          </div>
        ) : (
          <DiffArea diff={diff} error={diffError} loading={loading} empty="Nothing merged yet." />
        )}

        <aside className="flex w-[260px] shrink-0 flex-col gap-3 overflow-y-auto min-[1440px]:w-[310px]">
          <section className="rounded-lg border border-ring/40 bg-card p-3" data-testid="verdict-panel">
            <ul className="space-y-1.5 text-sm">
              <li className="flex items-center gap-2"><StatusIcon state={gateState} /><span className="w-[68px] shrink-0 text-muted-foreground">Gate</span><span className="min-w-0 truncate" title={gateText}>{gateText}{gateStale ? ' (stale)' : ''}</span></li>
              <li className="flex items-center gap-2"><StatusIcon state={verifierState} /><span className="w-[68px] shrink-0 text-muted-foreground">Verifier</span><span className="min-w-0 truncate" title={v ? (v.status === 'running' ? 'running' : verdict ?? '') : 'not run'}>{v ? (v.status === 'running' ? 'running' : verdict) : 'not run'}{v && stale ? ' (stale)' : ''}</span></li>
              <li className="flex items-center gap-2"><StatusIcon state={conflictState} /><span className="w-[68px] shrink-0 text-muted-foreground">Conflicts</span><span className="min-w-0 truncate" title={conflictText}>{conflictText}</span></li>
            </ul>
            {!mission.mergedToMain && (
              <Button
                className="mt-3 w-full"
                disabled={busy || mission.integrating || mission.merged.length === 0 || integrated}
                onClick={async () => {
                  setBusy(true)
                  setResult(await window.orc.integrate(mission.id))
                  setBusy(false)
                }}
                data-testid="confirm-merge"
              >
                {busy || mission.integrating ? <Loader2 className="animate-spin" /> : <GitMerge />} {mission.integrating ? 'Resolving conflicts…' : integrated ? 'Integrated' : newSince ? 'Integrate new work' : 'Integrate'}
              </Button>
            )}
            <p className="mt-2 text-xs leading-relaxed text-faint">
              Merges this mission into <span className="font-mono">{OrcBranch}</span>, where every mission's work collects. The mission keeps running. Merge to main (under the tree) then brings the ORC branch into {mission.mainBranch}.
            </p>
            {unmerged.length > 0 && (
              <p className="mt-1.5 text-xs leading-relaxed text-needs" data-testid="unmerged-warning">Not merged into the mission yet, so not integrated: {unmerged.map((a) => a.name).join(', ')}.</p>
            )}
            {newSince && !result && (
              <p className="mt-1.5 text-sm text-needs" data-testid="integrate-stale">Work merged since the last integration is not on the ORC branch yet.</p>
            )}
            {(result || integrated || mission.integrateError) && (
              <p className={cn('mt-1.5 text-sm', (result ? !result.ok : !integrated && !!mission.integrateError) ? 'text-destructive' : 'text-working')} data-testid="merge-result">
                {result?.message ?? (integrated ? `On the ORC branch at ${mission.integrated!.commit.slice(0, 8)}.` : mission.integrateError!.message)}
              </p>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-3" data-testid="gate-panel">
            <div className="flex items-center gap-2">
              <StatusIcon state={gateState} />
              <ShieldCheck className="size-3.5 text-faint" />
              <span className="text-base font-medium">Gate</span>
              {mission.gate && (
                <Badge className="ml-auto" variant={gateRunning ? 'idle' : mission.gate.ok ? 'working' : 'exited'} data-testid="gate-result">
                  {gateRunning ? 'running' : mission.gate.ok ? 'passed' : `failed (exit ${mission.gate.exitCode})`}
                </Badge>
              )}
            </div>
            {gateStale && <StaleNote>Older than the latest merge</StaleNote>}
            <div className="mt-2.5 flex gap-1.5">
              <Input placeholder="e.g. pnpm test" title="Runs in the merged result" value={gateCmd} onChange={(e) => setGateCmd(e.target.value)} className="h-8 min-w-0 flex-1 text-ellipsis font-mono text-sm" data-testid="gate-command" />
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => space && void window.orc.setGateCommand(space.root, gateCmd || null)} disabled={!space || gateCmd === (space?.gateCommand ?? '')}>Save</Button>
              <Button size="sm" variant="outline" className="shrink-0" disabled={!space?.gateCommand || mission.merged.length === 0} onClick={() => void window.orc.runGate(mission.id)} data-testid="run-gate"><Play /> Run</Button>
            </div>
            {mission.gate ? (
              <pre tabIndex={0} className="mt-2 max-h-32 overflow-auto rounded-md border border-border bg-panel p-2 font-mono text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">{mission.gate.output || '(no output)'}</pre>
            ) : (
              <div className="mt-2 text-sm text-muted-foreground">{space?.gateCommand ? 'Not run yet.' : 'No gate configured for this space. Merging is still allowed.'}</div>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-3" data-testid="verifier-panel">
            <div className="flex items-center gap-2">
              <StatusIcon state={verifierState} />
              <Bot className="size-3.5 shrink-0 text-faint max-[1439px]:hidden" />
              <span className="min-w-0 truncate text-base font-medium">Verifier</span>
              <div className="ml-auto flex items-center gap-1.5">
                {v && (
                  <Badge variant={v.status === 'running' ? 'idle' : verifierPass ? 'working' : 'needs-you'} data-testid="verifier-status">
                    {v.status === 'running' ? 'running…' : verdict}
                  </Badge>
                )}
                <Button size="sm" variant="outline" disabled={v?.status === 'running' || mission.merged.length === 0} onClick={() => void window.orc.runVerifier(mission.id)} data-testid="run-verifier">
                  <Play /> {v ? 'Run again' : 'Run'}
                </Button>
              </div>
            </div>
            {v ? (
              <>
                {stale && <StaleNote>About an older integration commit</StaleNote>}
                {v.report && <pre tabIndex={0} className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring border border-border bg-panel p-2 text-sm leading-relaxed text-foreground" data-testid="verifier-report">{v.report}</pre>}
                <div className="mt-1.5 flex items-center justify-end gap-2">
                  {findingsSentFor === v.at && <span className="text-sm text-working" role="status">Sent</span>}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={v.status === 'running' || !v.report.trim()}
                    onClick={() => void window.orc.sendVerifierFindings(mission.id, null).then(() => setFindingsSentFor(v.at))}
                    data-testid="send-verifier-findings"
                  >
                    <Send /> Send findings to lead
                  </Button>
                </div>
                <div className="mt-1.5 truncate font-mono text-2xs text-faint" title="sha256 of the pinned template / of the full prompt">template {v.templateHash.slice(0, 12)} · prompt {v.promptHash.slice(0, 12)}</div>
              </>
            ) : (
              <div className="mt-2 text-sm leading-relaxed text-muted-foreground">A one-shot, read-only Claude run that checks the combined diff against the brief and the split. It runs on its own once every team is merged.</div>
            )}
          </section>

        </aside>
      </div>
    </div>
  )
}

/** After Merge to main succeeded and the merged missions were cleared: the result, and the
 *  Push to GitHub button, until dismissed. Push is the human's click only and never forced. */
export function MergedScreen({ repo, branch, message, onDone }: { repo: string; branch: string; message: string; onDone: () => void }): React.JSX.Element {
  const [target, setTarget] = useState<{ branch: string; remote: string | null; ahead: number | null } | null>(null)
  const [pushing, setPushing] = useState(false)
  const [pushed, setPushed] = useState<{ ok: boolean; message: string } | null>(null)
  useEffect(() => { void window.orc.pushTarget(repo).then(setTarget).catch(() => setTarget(null)) }, [repo, pushed])
  const noRemote = !!target && !target.remote
  const upToDate = !!target && target.ahead === 0
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center" data-testid="merged-screen">
      <CheckCircle2 className="size-6 text-working" />
      <div className="text-lg font-semibold">Merged into {branch}</div>
      <p className="max-w-md text-base leading-relaxed text-muted-foreground" data-testid="merged-message">{message}</p>
      <Button
        disabled={pushing || !target || noRemote || upToDate}
        title={noRemote ? 'No git remote configured. Add one with: git remote add origin <url>' : `git push -u ${target?.remote ?? 'origin'} ${target?.branch ?? branch}`}
        onClick={async () => {
          setPushing(true)
          setPushed(null)
          setPushed(await window.orc.pushToRemote(repo))
          setPushing(false)
        }}
        data-testid="merged-push"
      >
        {pushing ? <Loader2 className="animate-spin" /> : <Upload />} {pushing ? 'Pushing…' : 'Push to GitHub'}
        {!!target?.ahead && !pushing && <span className="rounded-sm bg-primary-foreground/20 px-1 font-mono text-xs">{target.ahead}</span>}
      </Button>
      <p className="max-w-md text-xs leading-relaxed text-faint">
        {noRemote ? 'No git remote is configured for this repository.' : upToDate ? `${target?.remote ?? 'The remote'} already has ${branch}.` : `Pushes ${target?.branch ?? branch} to ${target?.remote ?? 'the remote'}. Never forced.`}
      </p>
      {pushed && <p className={cn('max-w-md text-sm', pushed.ok ? 'text-working' : 'text-destructive')} data-testid="merged-push-result">{pushed.message}</p>}
      <Button size="sm" variant="ghost" onClick={onDone} data-testid="merged-dismiss">Done</Button>
    </div>
  )
}

/** Merge to main: everything on the repo's ORC branch, and the missions it holds. */
export function OrcMergeScreen({ repo, missions, onBack, onCleared }: { repo: string; missions: MissionView[]; onBack: () => void; onCleared?: (n: number, message: string) => void }): React.JSX.Element {
  const inRepo = missions.filter((m) => m.repoPath === repo && !m.mergedToMain)
  const ready = inRepo.filter((m) => m.integrated && m.integrated.integrationCommit === m.integrationCommit)
  const pending = inRepo.filter((m) => m.merged.length > 0 && !ready.includes(m))
  const main = ready[0]?.mainBranch ?? inRepo[0]?.mainBranch ?? 'main'
  const { diff, error: diffError, loading } = useDiff(() => window.orc.orcDiff(repo), [repo, ready.map((m) => m.integrated!.commit).join()])
  const [result, setResult] = useState<{ ok: boolean; message: string; files?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [target, setTarget] = useState<{ branch: string; remote: string | null; ahead: number | null } | null>(null)
  const [pushing, setPushing] = useState(false)
  const [pushed, setPushed] = useState<{ ok: boolean; message: string } | null>(null)
  useEffect(() => { void window.orc.pushTarget(repo).then(setTarget).catch(() => setTarget(null)) }, [repo, result])
  const noRemote = !!target && !target.remote
  const nothing = !!diff && diff.files.length === 0 && diff.commits === 0

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="orc-merge-screen">
      <div className="flex items-start gap-2 px-4 pt-3 pb-2.5">
        <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft /> Terminal</Button>
        <div className="min-w-0 flex-1 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold">Merge the ORC branch into {main}</span>
            <Badge variant="outline">{OrcBranch}</Badge>
            {ready.map((m) => <AheadOfMainNote key={m.id} mission={m} />)}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <DiffStats diff={diff} />
            <span className="truncate text-sm text-muted-foreground">{ready.length} mission{ready.length === 1 ? '' : 's'} integrated</span>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-3 px-4 pb-4">
        <DiffArea diff={diff} error={diffError} loading={loading} empty={`Nothing on ${OrcBranch} that isn't in ${main}. Integrate a mission first.`} />

        <aside className="flex w-[260px] shrink-0 flex-col gap-3 overflow-y-auto min-[1440px]:w-[310px]">
          <section className="rounded-lg border border-border bg-card p-3" data-testid="orc-missions">
            <div className="text-base font-medium">On the ORC branch</div>
            {ready.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No mission integrated yet. Open a mission's Integrate screen, or let the queue integrate missions as their Verifier passes.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {ready.map((m) => (
                  <li key={m.id} className="flex items-center gap-2"><StatusIcon state="pass" /><span className="min-w-0 truncate" title={m.name}>{m.name}</span></li>
                ))}
              </ul>
            )}
            {pending.length > 0 && (
              <>
                <div className="mt-3 text-sm text-muted-foreground">Not integrated (stay out of {main}):</div>
                <ul className="mt-1 space-y-1 text-sm">
                  {pending.map((m) => (
                    <li key={m.id} className="flex items-center gap-2" title={m.integrateError?.message}>
                      <StatusIcon state={m.integrateError ? 'fail' : m.integrated ? 'warn' : 'idle'} />
                      <span className="min-w-0 truncate">{m.name}</span>
                      <span className="ml-auto shrink-0 text-faint">{m.integrateError ? 'conflict' : m.integrated ? 'new work' : ''}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="rounded-lg border border-ring/40 bg-card p-3">
            <div className="flex items-center gap-2 text-base font-medium"><GitMerge className="size-4 text-faint" /> Merge to {main}</div>
            <Button
              className="mt-3 w-full"
              disabled={busy || nothing}
              onClick={async () => {
                setBusy(true)
                const r = await window.orc.mergeToMain(repo)
                setResult(r)
                setBusy(false)
                // The merged missions are cleared out of the list.
                if (r.ok) onCleared?.(r.cleared ?? 0, r.message)
              }}
              data-testid="confirm-main-merge"
            >
              {busy ? <Loader2 className="animate-spin" /> : <GitMerge />} Merge to {main}
            </Button>
            <p className="mt-2 text-xs leading-relaxed text-faint">
              Brings {OrcBranch} into your checkout of {main}. If {main} has new commits, they are merged into the ORC branch first. Ends the integrated missions and removes their worktrees.
            </p>
            {result && (
              <p className={cn('mt-1.5 text-sm', result.ok ? 'text-working' : 'text-destructive')} data-testid="main-merge-result">{result.message}</p>
            )}
            {result && !result.ok && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                disabled={updating || busy}
                onClick={async () => {
                  setUpdating(true)
                  const r = await window.orc.updateFromMain(repo)
                  setResult(r)
                  setUpdating(false)
                }}
                data-testid="update-from-main"
              >
                {updating ? <Loader2 className="animate-spin" /> : <GitMerge />} Update {OrcBranch} from {main}
              </Button>
            )}
            <Button
              variant="ghost"
              className="mt-3 w-full"
              disabled={pushing || !target || noRemote}
              title={noRemote ? 'No git remote configured. Add one with: git remote add origin <url>' : `git push -u ${target?.remote ?? 'origin'} ${target?.branch ?? main}`}
              onClick={async () => {
                setPushing(true)
                setPushed(null)
                setPushed(await window.orc.pushToRemote(repo))
                setPushing(false)
              }}
              data-testid="push-to-github"
            >
              {pushing ? <Loader2 className="animate-spin" /> : <Upload />} {pushing ? 'Pushing…' : 'Push to GitHub'}
            </Button>
            <p className="mt-1.5 text-xs leading-relaxed text-faint">
              Pushes {target?.branch ?? main} to {target?.remote ?? 'the remote'}. Never forced. Merge first to include the ORC branch.
            </p>
            {pushed && (
              <p className={cn('mt-1.5 text-sm', pushed.ok ? 'text-working' : 'text-destructive')} data-testid="push-result">{pushed.message}</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
