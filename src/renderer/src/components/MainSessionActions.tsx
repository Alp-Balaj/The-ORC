import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, GitMerge, Loader2, MonitorPlay, Square } from 'lucide-react'
import type { AppRunView, MissionView, VerifierBlockView } from '../../../shared/types'
import type { VerifierOverride } from '../../../shared/read-only'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { dialogPanel } from './ui/dialog'
import { OrcBranch } from './MissionScreens'
import { useQaSkipConfirm } from './QaControls'
import { blockingOf, useOverrideVerifier, VerifierBlockNote } from './OverrideVerifierDialog'

type Result = { ok: boolean; message: string; files?: string[]; verifierBlock?: VerifierBlockView; verifierBlocks?: VerifierBlockView[] }

/** Ready to integrate: gate passed, Verifier done, and not yet on the ORC branch at its current commit. */
export function readyToIntegrate(m: MissionView): boolean {
  if (m.mergedToMain || !m.integrationCommit || m.integrating) return false
  if (m.integrated && m.integrated.integrationCommit === m.integrationCommit) return false
  return !!m.gate && m.gate.ok && !m.gate.running && m.verifier?.status === 'done'
}

/** Integrate + Merge to main for the main session header. Uses the existing integrate / mergeToMain IPC. */
export function MainSessionActions({ repo, missions, appRun, hasRunCommand, onMerged }: { repo: string; missions: MissionView[]; appRun: AppRunView | null; hasRunCommand: boolean; onMerged: (n: number, message: string, branch: string) => void }): React.JSX.Element {
  const inRepo = useMemo(() => missions.filter((m) => m.repoPath === repo), [missions, repo])
  const ready = inRepo.filter(readyToIntegrate)
  const integrating = inRepo.filter((m) => m.integrating)
  const conflicted = inRepo.filter((m) => m.integrateError && !m.mergedToMain && !m.integrating)
  const mainBranch = inRepo[0]?.mainBranch ?? 'main'
  const sig = inRepo.map((m) => m.integrated?.commit ?? '').join()
  const [ahead, setAhead] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [merging, setMerging] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [orcExists, setOrcExists] = useState(false)
  const [appBusy, setAppBusy] = useState(false)
  const [appError, setAppError] = useState<string | null>(null)
  const orcRunning = appRun?.status === 'running' && appRun.missionId === `orc:${repo}`
  const [result, setResult] = useState<(Result & { kind: 'integrate' | 'merge' }) | null>(null)
  const qaSkip = useQaSkipConfirm(repo)
  const override = useOverrideVerifier()
  const clear = ready.filter((m) => !m.verifierBlock?.blocking)
  const mergeBlocks = blockingOf(inRepo.filter((m) => !m.mergedToMain && m.integrated?.integrationCommit === m.integrationCommit).map((m) => m.verifierBlock))
  const resultBlocks = result && !result.ok ? blockingOf(result.verifierBlock, result.verifierBlocks) : []

  useEffect(() => {
    let live = true
    void window.orc.orcDiff(repo).then((d) => live && setAhead(d ? d.commits || d.files.length : 0)).catch(() => live && setAhead(0))
    return () => { live = false }
  }, [repo, sig, merging])

  useEffect(() => {
    let live = true
    void window.orc.orcBranchExists(repo).then((e) => live && setOrcExists(e)).catch(() => live && setOrcExists(false))
    return () => { live = false }
  }, [repo, sig, merging, ahead])
  const runOrc = (): void => {
    setAppBusy(true)
    setAppError(null)
    window.orc.runOrcApp(repo)
      .catch((err: unknown) => setAppError(String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
      .finally(() => setAppBusy(false))
  }
  const runTitle = !orcExists ? `No ${OrcBranch} branch yet: integrate a mission first.` : !hasRunCommand ? 'No run command set. Open Space settings (the gear beside this repo in the sidebar) and enter one under Run command.' : `Runs the app from ${OrcBranch} in a separate copy with its own data folder`
  const integrate = async (list: MissionView[], o?: VerifierOverride): Promise<void> => {
    setBusy(list.length === 1 ? list[0].id : 'all')
    setResult(null)
    for (const m of list) {
      const r = await window.orc.integrate(m.id, list.length === 1 ? o : undefined)
      if (!r.ok) { setResult({ ...r, kind: 'integrate', message: `${m.name}: ${r.message}` }); break }
      setResult({ ...r, kind: 'integrate', message: `Integrated ${list.length === 1 ? m.name : `${list.indexOf(m) + 1} of ${list.length}`} into ${OrcBranch}.` })
    }
    setBusy(null)
  }
  const merge = async (o?: VerifierOverride): Promise<void> => {
    setConfirm(false)
    setMerging(true)
    setResult(null)
    const r = await window.orc.mergeToMain(repo, o)
    setMerging(false)
    if (r.ok) onMerged(r.cleared ?? 0, r.message, mainBranch)
    else setResult({ ...r, kind: 'merge' })
  }
  const working = !!busy || integrating.length > 0
  const noneReason = inRepo.length === 0 ? 'No missions in this space yet.' : 'No mission is ready: each needs a passed gate and a finished Verifier, and new work not yet on the ORC branch.'

  return (
    <div className="relative flex min-w-0 flex-wrap items-center gap-1.5" data-testid="main-actions">
      <div className="relative">
        <Button size="sm" variant="outline" className="text-xs" disabled={merging} data-testid="main-integrate" aria-expanded={open} onClick={() => setOpen((v) => !v)}
          title={working ? 'An integration is running' : ready.length ? `${ready.length} ready to integrate into ${OrcBranch}` : noneReason}>
          {working ? <Loader2 className="animate-spin" /> : <GitMerge />} {working ? 'Integrating…' : 'Integrate'}
          {ready.length > 0 && !working && <span className="rounded-sm bg-primary/20 px-1 font-mono">{ready.length}</span>}
          <ChevronDown className="opacity-60" />
        </Button>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onMouseDown={() => setOpen(false)} />
            <div className="absolute right-0 z-50 mt-1 w-[320px] rounded-lg border bg-card p-2 text-sm shadow-xl" data-testid="integrate-picker">
              <div className="px-1.5 pb-1.5 text-xs text-muted-foreground">Ready to integrate into <span className="font-mono">{OrcBranch}</span></div>
              {ready.length === 0 ? (
                <p className="px-1.5 py-2 text-xs leading-relaxed text-muted-foreground" data-testid="integrate-empty">{noneReason}</p>
              ) : (
                <ul className="space-y-0.5">
                  {ready.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent">
                      <span className="min-w-0 flex-1 truncate" title={m.name}>{m.name}</span>
                      {m.verifierBlock?.blocking ? (
                        <Button size="xs" variant="destructive" disabled={working} data-testid="override-verifier" title={`Blocked by Verifier: ${m.verifierBlock.verdict}${m.verifierBlock.problems.length ? `\n${m.verifierBlock.problems.join('\n')}` : ''}`}
                          onClick={() => { setOpen(false); override.request([m.verifierBlock!], 'integrate', (o) => integrate([m], o)) }}>Override Verifier</Button>
                      ) : (
                        <Button size="xs" variant="outline" disabled={working} data-testid="integrate-one" onClick={() => { setOpen(false); void integrate([m]) }}>Integrate</Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {clear.length > 1 && (
                <Button size="sm" className="mt-2 w-full" disabled={working} data-testid="integrate-all" onClick={() => { setOpen(false); void integrate(clear) }}>Integrate all ({clear.length})</Button>
              )}
              {conflicted.length > 0 && (
                <p className="mt-2 border-t px-1.5 pt-2 text-xs text-destructive" title={conflicted.map((m) => m.integrateError!.message).join('\n')}>
                  Conflict on the ORC branch: {conflicted.map((m) => m.name).join(', ')}. Open the mission's Integrate screen.
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <Button size="sm" variant="outline" className="text-xs" disabled={merging || working || !ahead} data-testid="main-merge" onClick={() => setConfirm(true)}
        title={ahead ? `Merge ${OrcBranch} into ${mainBranch}` : `${OrcBranch} has nothing that ${mainBranch} doesn't`}>
        {merging ? <Loader2 className="animate-spin" /> : <GitMerge />} {merging ? 'Merging…' : `Merge to ${mainBranch}`}
      </Button>
      {orcRunning ? (
        <Button size="sm" variant="outline" className="text-xs" disabled={appBusy} data-testid="main-stop-app" title="End the app and everything it started" onClick={() => { setAppBusy(true); void window.orc.stopApp().finally(() => setAppBusy(false)) }}>
          <Square /> {appBusy ? 'Stopping…' : 'Stop app'}
        </Button>
      ) : (
        <Button size="sm" variant="outline" className="text-xs" disabled={appBusy || !orcExists || !hasRunCommand} data-testid="main-run-app" title={runTitle} onClick={runOrc}>
          {appBusy ? <Loader2 className="animate-spin" /> : <MonitorPlay />} {appBusy ? 'Starting…' : 'Run app'}
        </Button>
      )}
      {appError && !working && !result && (
        <div className="absolute top-full right-0 z-30 mt-1 flex w-[340px] max-w-[80vw] flex-col gap-1.5 rounded-lg border border-destructive/50 bg-card p-2.5 text-xs shadow-xl" role="status" data-testid="main-app-error">
          <span className="flex items-start gap-2 break-words text-destructive"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />Couldn't start the app: {appError}</span>
          <Button size="xs" variant="ghost" className="self-end" onClick={() => setAppError(null)}>Dismiss</Button>
        </div>
      )}
      {(working || result) && (
        <div className={cn('absolute top-full right-0 z-30 mt-1 flex w-[340px] max-w-[80vw] flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-xs shadow-xl', result && !result.ok && 'border-destructive/50')} role="status" data-testid="main-action-result">
          {working ? (
            <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{integrating.length ? `Integrating ${integrating.map((m) => m.name).join(', ')}. A merge agent resolves conflicts if there are any.` : 'Integrating…'}</span>
          ) : result && (
            <>
              <span className={cn('flex items-start gap-2 break-words', result.ok ? 'text-working' : 'text-destructive')}>{!result.ok && <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}{result.message}</span>
              {!!result.files?.length && <span className="font-mono break-all text-muted-foreground">{result.files.join(', ')}</span>}
              {resultBlocks.length > 0 && (
                <VerifierBlockNote blocks={resultBlocks} onOverride={() => {
                  const blocks = resultBlocks
                  const m = result.kind === 'integrate' ? inRepo.find((x) => x.id === blocks[0].missionId) : undefined
                  setResult(null)
                  if (m) override.request(blocks, 'integrate', (o) => integrate([m], o))
                  else qaSkip.guard(() => override.request(blocks, `merge to ${mainBranch}`, merge))
                }} />
              )}
              {!result.ok && result.kind === 'merge' && resultBlocks.length === 0 && (
                <Button size="xs" variant="outline" disabled={updating} data-testid="main-update-from-main" onClick={async () => { setUpdating(true); const r = await window.orc.updateFromMain(repo); setUpdating(false); setResult({ ...r, kind: 'merge' }) }}>
                  {updating ? <Loader2 className="animate-spin" /> : <GitMerge />} Update {OrcBranch} from {mainBranch}
                </Button>
              )}
              <Button size="xs" variant="ghost" className="self-end" onClick={() => setResult(null)}>Dismiss</Button>
            </>
          )}
        </div>
      )}
      {confirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && setConfirm(false)}>
          <div role="alertdialog" aria-modal="true" aria-label={`Merge to ${mainBranch}`} data-testid="main-merge-confirm" className={dialogPanel('sm')}>
            <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-2"><GitMerge className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><h2 className="text-[14px] font-semibold">Merge {OrcBranch} into {mainBranch}?</h2></div>
            <p className="border-t px-4 py-3 text-[12.5px] text-muted-foreground">Brings the ORC branch into your checkout of {mainBranch}. Ends the integrated missions and removes their worktrees.</p>
            {mergeBlocks.length > 0 && (
              <div className="min-h-0 overflow-y-auto border-t px-4 py-3">
                <VerifierBlockNote blocks={mergeBlocks} onOverride={() => { setConfirm(false); qaSkip.guard(() => override.request(mergeBlocks, `merge to ${mainBranch}`, merge)) }} />
              </div>
            )}
            <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
              <Button variant="outline" size="sm" onClick={() => setConfirm(false)}>Cancel</Button>
              <Button size="sm" autoFocus={mergeBlocks.length === 0} disabled={mergeBlocks.length > 0} data-testid="main-merge-confirm-ok" onClick={() => { setConfirm(false); qaSkip.guard(() => void merge()) }}>Merge to {mainBranch}</Button>
            </div>
          </div>
        </div>
      )}
      {qaSkip.dialog}
      {override.dialog}
    </div>
  )
}
