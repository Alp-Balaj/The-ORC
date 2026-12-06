import { useEffect, useState } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import type { VerifierBlockView } from '../../../shared/types'
import type { VerifierOverride } from '../../../shared/read-only'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { dialogPanel } from './ui/dialog'

/** The blocking (FAIL) entries among any mix of single blocks and lists, one per mission. */
export function blockingOf(...sources: (VerifierBlockView | (VerifierBlockView | null | undefined)[] | null | undefined)[]): VerifierBlockView[] {
  const out: VerifierBlockView[] = []
  for (const b of sources.flat()) if (b?.blocking && !out.some((o) => o.missionId === b.missionId)) out.push(b)
  return out
}

/** "Blocked by Verifier: FAIL" with each mission's name and PROBLEMS. */
export function VerifierBlockSummary({ blocks, className }: { blocks: VerifierBlockView[]; className?: string }): React.JSX.Element {
  return (
    <div className={cn('space-y-1.5 text-xs', className)} data-testid="verifier-block">
      {blocks.map((b) => (
        <div key={b.missionId}>
          <div className="flex items-start gap-1.5 font-medium text-destructive"><ShieldAlert className="mt-px size-3.5 shrink-0" /><span className="min-w-0 break-words">Blocked by Verifier: {b.verdict} · {b.mission}</span></div>
          {b.problems.length > 0 && (
            <ul className="mt-0.5 list-disc space-y-0.5 pl-8 text-muted-foreground">
              {b.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}

/** The blocked state plus the human-only Override Verifier button. */
export function VerifierBlockNote({ blocks, onOverride, className }: { blocks: VerifierBlockView[]; onOverride: () => void; className?: string }): React.JSX.Element | null {
  if (!blocks.length) return null
  return (
    <div className={cn('flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2', className)}>
      <VerifierBlockSummary blocks={blocks} />
      <Button size="sm" variant="destructive" data-testid="override-verifier" onClick={onOverride}><ShieldAlert /> Override Verifier</Button>
    </div>
  )
}

/** The required reason for an override. */
export function OverrideReasonField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }): React.JSX.Element {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium text-foreground">Reason (required)</span>
      <textarea
        rows={3}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Why is it safe to proceed despite the FAIL?"
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="override-reason"
      />
    </label>
  )
}

/** Confirms an override of a FAIL verdict with a required reason, then runs the action with it. */
export function OverrideVerifierDialog({ blocks, action, onCancel, onConfirm }: { blocks: VerifierBlockView[]; action: string; onCancel: () => void; onConfirm: (o: VerifierOverride) => Promise<void> | void }): React.JSX.Element {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])
  const confirm = async (): Promise<void> => {
    if (!reason.trim() || busy) return
    setBusy(true)
    try { await onConfirm({ override: true, reason: reason.trim() }) } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div role="alertdialog" aria-modal="true" aria-label="Override Verifier" data-testid="override-dialog" className={dialogPanel('sm')}>
        <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-2">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <h2 className="text-[14px] font-semibold">Override Verifier and {action}?</h2>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto border-t px-4 py-3">
          <VerifierBlockSummary blocks={blocks} />
          <p className="text-[12.5px] text-muted-foreground">This overrides the Verifier's FAIL verdict. Your reason is recorded in the mission record.</p>
          <OverrideReasonField value={reason} onChange={setReason} autoFocus />
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button variant="outline" size="sm" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button variant="destructive" size="sm" disabled={!reason.trim() || busy} data-testid="override-confirm" onClick={() => void confirm()}>
            {busy && <Loader2 className="animate-spin" />} Override and {action}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** State for one Override Verifier dialog: request(blocks, action, run) opens it; render `dialog`. */
export function useOverrideVerifier(): { request: (blocks: VerifierBlockView[], action: string, run: (o: VerifierOverride) => Promise<void> | void) => void; dialog: React.JSX.Element | null } {
  const [pending, setPending] = useState<{ blocks: VerifierBlockView[]; action: string; run: (o: VerifierOverride) => Promise<void> | void } | null>(null)
  const request = (blocks: VerifierBlockView[], action: string, run: (o: VerifierOverride) => Promise<void> | void): void => setPending({ blocks, action, run })
  const dialog = pending ? (
    <OverrideVerifierDialog
      blocks={pending.blocks}
      action={pending.action}
      onCancel={() => setPending(null)}
      onConfirm={async (o) => { await pending.run(o); setPending(null) }}
    />
  ) : null
  return { request, dialog }
}
