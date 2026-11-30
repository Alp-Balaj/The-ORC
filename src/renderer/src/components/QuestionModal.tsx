import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, MessagesSquare, X } from 'lucide-react'
import type { MissionView } from '../../../shared/types'
import { dialogPanel } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'

type Q = { key: string; missionId: string; missionName: string; agent: string; session: string; question: string; options: string[] }

/** A pause in typing (ms) before the modal may open, so a question never lands mid-keystroke. */
const TYPING_PAUSE = 1500

/** Every unanswered ask_human question across running missions. */
function pendingQuestions(missions: MissionView[]): Q[] {
  const out: Q[] = []
  for (const m of missions) {
    if (m.state !== 'running') continue
    for (const a of m.agents) {
      if (a.status !== 'needs-you' || !a.question || a.dismissed) continue
      out.push({ key: `${a.terminalId}\n${a.question}`, missionId: m.id, missionName: m.name, agent: a.name, session: a.sessionName, question: a.question, options: a.questionOptions ?? [] })
    }
  }
  return out
}

/** Modal over the app for pending ask_human questions. Snoozing keeps the question in the
 *  header chip and the question banner; clicking either reopens the modal. */
export function QuestionModal({ missions }: { missions: MissionView[] }): React.JSX.Element | null {
  const all = useMemo(() => pendingQuestions(missions), [missions])
  const [snoozed, setSnoozed] = useState<Set<string>>(new Set())
  const [shown, setShown] = useState(false) // opened (after the typing pause)
  const [idx, setIdx] = useState(0)
  const [text, setText] = useState('')
  const lastKey = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  // Forget snoozes of questions that are gone, so a repeated question opens the modal again.
  useEffect(() => {
    setSnoozed((s) => {
      const keys = new Set(all.map((q) => q.key))
      const next = new Set([...s].filter((k) => keys.has(k)))
      return next.size === s.size ? s : next
    })
  }, [all])

  const queue = useMemo(() => all.filter((q) => !snoozed.has(q.key)), [all, snoozed])
  const cur = queue[Math.min(idx, Math.max(queue.length - 1, 0))] as Q | undefined
  // The hidden replay switches the modal off (localStorage) so its other checks can click through.
  const off = (() => { try { return localStorage.getItem('orc.questionModal') === 'off' } catch { return false } })()
  const want = queue.length > 0 && !off

  // Track typing anywhere (terminal included).
  useEffect(() => {
    const onKey = (): void => { lastKey.current = Date.now() }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Open once the owner has paused typing; close when nothing is left to show.
  useEffect(() => {
    if (!want) { setShown(false); return }
    if (shown) return
    let t: ReturnType<typeof setTimeout>
    // Reschedule for the remaining time while the owner is still typing, so no other state change is needed.
    const arm = (): void => {
      const wait = lastKey.current + TYPING_PAUSE - Date.now()
      if (wait <= 0) { setShown(true); return }
      t = setTimeout(arm, wait + 20)
    }
    arm()
    return () => clearTimeout(t)
  }, [want, shown, all])

  // On open remember what had focus (e.g. the terminal) and take focus onto the dialog itself
  // (never an input); on any close path give focus back if that element is still in the DOM.
  useEffect(() => {
    if (!shown) return
    const prev = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => { if (prev && prev.isConnected && prev !== document.body) prev.focus() }
  }, [shown])
  useEffect(() => { setText('') }, [cur?.key])

  const snooze = useCallback((keys: string[]) => {
    setSnoozed((s) => new Set([...s, ...keys]))
  }, [])

  // Reopen from the existing header chip / question banner without editing them.
  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      const el = e.target as Element | null
      if (!el?.closest?.('[data-testid=waiting-chip], [data-testid=question-banner]')) return
      if (all.length === 0) return
      setSnoozed(new Set()) // reopening un-snoozes everything
      setIdx(0)
      setShown(true)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [all.length])

  if (!shown || !cur || off) return null
  const n = queue.length
  const i = Math.min(idx, n - 1)
  const answer = (a: string): void => {
    if (!a.trim()) return
    const key = cur.key
    // Hide only once the send succeeded; a failed send leaves the question visible.
    window.orc.answerQuestion(cur.missionId, cur.agent, a).then(() => snooze([key]), () => {})
  }
  const go = (d: number): void => setIdx((x) => (Math.min(x, n - 1) + d + n) % n)

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" data-testid="question-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && snooze([cur.key])}>
      <div
        ref={panel}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-label={`${cur.session} is asking you a question`}
        data-testid="question-modal"
        className={dialogPanel('md', 'border-needs/50 outline-none')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); snooze([cur.key]) }
          else if (n > 1 && e.target === e.currentTarget && e.key === 'ArrowRight') go(1)
          else if (n > 1 && e.target === e.currentTarget && e.key === 'ArrowLeft') go(-1)
        }}
      >
        <div className="flex items-center gap-2 border-b border-needs/35 bg-needs/10 px-4 py-2.5">
          <MessagesSquare className="size-4 shrink-0 text-needs" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold" data-testid="question-modal-from">Question from {cur.session}</div>
            <div className="truncate text-xs text-muted-foreground">{cur.missionName}</div>
          </div>
          {n > 1 && (
            <div className="flex shrink-0 items-center gap-0.5" data-testid="question-modal-pager">
              <Button variant="ghost" size="icon" onClick={() => go(-1)} title="Previous question" aria-label="Previous question"><ChevronLeft /></Button>
              <span className="px-1 text-xs tabular-nums text-muted-foreground">{i + 1} of {n}</span>
              <Button variant="ghost" size="icon" onClick={() => go(1)} title="Next question" aria-label="Next question"><ChevronRight /></Button>
            </div>
          )}
          <Button variant="ghost" size="icon" onClick={() => snooze([cur.key])} title="Snooze (Esc). It stays in the “waiting on you” chip" aria-label="Snooze"><X /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap px-4 py-3 text-sm" data-testid="question-modal-text">{cur.question}</div>
        <div className="flex flex-col gap-2 border-t px-4 py-3">
          {cur.options.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {cur.options.map((o) => (
                <Button key={o} size="sm" variant="outline" className="h-auto min-h-8 w-full justify-start whitespace-normal py-1.5 text-left" data-testid="question-modal-option" onClick={() => answer(o)}>{o}</Button>
              ))}
            </div>
          )}
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); answer(text) }}>
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your own answer" aria-label="Your answer" data-testid="question-modal-input" />
            <Button type="submit" size="sm" disabled={!text.trim()} data-testid="question-modal-send">Send</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => snooze([cur.key])} data-testid="question-modal-snooze">Answer later</Button>
          </form>
          {n > 1 && (
            <button type="button" className="self-end text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" data-testid="question-modal-snooze-all" onClick={() => snooze(queue.map((q) => q.key))}>Snooze all ({n})</button>
          )}
        </div>
      </div>
    </div>
  )
}
