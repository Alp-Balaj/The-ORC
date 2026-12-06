import { useEffect, useRef, useState } from 'react'
import { GitMerge, Square, Upload } from 'lucide-react'
import type { MainConfirmRequest } from '../../../shared/types'
import { dialogPanel } from './ui/dialog'
import { Button } from './ui/button'
import { blockingOf, OverrideReasonField, VerifierBlockSummary } from './OverrideVerifierDialog'

/** Asks the human before the main session's merge_to_main or push tool runs. Shown whenever a request is pending. */
export function MainConfirmDialog(): React.JSX.Element | null {
  const [req, setReq] = useState<MainConfirmRequest | null>(null)
  const [reason, setReason] = useState('')
  const answering = useRef(false)
  useEffect(() => window.orc.onMainConfirm((r) => { answering.current = false; setReason(''); setReq(r) }), [])
  const blocks = blockingOf(req?.verifierBlocks)

  const answer = (ok: boolean): void => {
    if (!req || answering.current) return
    if (ok && blocks.length && !reason.trim()) return
    answering.current = true
    const override = ok && blocks.length ? { override: true as const, reason: reason.trim() } : undefined
    void window.orc.answerMainConfirm(req.id, ok, override).finally(() => { setReq(null) })
  }

  useEffect(() => {
    if (!req) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        answer(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req])

  if (!req) return null
  const merge = req.tool === 'merge_to_main'
  const stop = req.tool === 'stop_mission'
  const Icon = merge ? GitMerge : stop ? Square : Upload

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={req.title} data-testid="main-confirm-dialog" className={dialogPanel('sm')}>
        <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-2">
          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-[14px] font-semibold">{req.title}</h2>
        </div>
        {req.detail.length > 0 && (
          <ul className="min-h-0 flex-1 overflow-y-auto border-t px-4 py-3 text-[12.5px] text-muted-foreground">
            {req.detail.map((line, i) => (
              <li key={i} className="break-words py-0.5">{line}</li>
            ))}
          </ul>
        )}
        {blocks.length > 0 && (
          <div className="min-h-0 shrink space-y-3 overflow-y-auto border-t px-4 py-3">
            <VerifierBlockSummary blocks={blocks} />
            <p className="text-[12.5px] text-muted-foreground">Confirming overrides the Verifier's FAIL verdict. Your reason is recorded in the mission record.</p>
            <OverrideReasonField value={reason} onChange={setReason} autoFocus />
          </div>
        )}
        <div className="flex items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button variant="outline" size="sm" data-testid="main-confirm-cancel" onClick={() => answer(false)}>Cancel</Button>
          {blocks.length > 0 ? (
            <Button variant="destructive" size="sm" data-testid="override-confirm" disabled={!reason.trim()} onClick={() => answer(true)}>Override Verifier and merge</Button>
          ) : (
            <Button size="sm" data-testid="main-confirm-ok" autoFocus onClick={() => answer(true)}>{merge ? 'Merge to main' : stop ? 'Stop mission' : 'Push'}</Button>
          )}
        </div>
      </div>
    </div>
  )
}
