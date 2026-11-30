import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Copy, Pencil, Trash2, X } from 'lucide-react'
import type { MissionView, RuleSuggestionView, RulesView } from '../../../shared/types'
import { cn } from '../lib/utils'
import { dialogPanel } from './ui/dialog'
import { Button } from './ui/button'
import { Input, NativeSelect } from './ui/input'
import { Field, FormSection } from './ui/field'

const MAX_RULES = 10

type MissionRef = Pick<MissionView, 'id' | 'name' | 'state'>

type Act = { ok?: boolean; error?: string } | void

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** The global rules: numbered list, suggested changes, "Remember this", and the link lines for each account. */
export function RulesPanel({ open, onClose, missions, currentMissionId }: { open: boolean; onClose: () => void; missions: MissionRef[]; currentMissionId: string | null }): React.JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return <RulesBody onClose={onClose} missions={missions} currentMissionId={currentMissionId} />
}

function RulesBody({ onClose, missions, currentMissionId }: { onClose: () => void; missions: MissionRef[]; currentMissionId: string | null }): React.JSX.Element {
  const [view, setView] = useState<RulesView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [suggestionErrors, setSuggestionErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ line: number; text: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  const [pick, setPick] = useState('')
  const [remember, setRemember] = useState('')
  const [copied, setCopied] = useState<string | null>(null)

  const running = useMemo(() => missions.filter((m) => m.state === 'running'), [missions])
  const targetId = running.some((m) => m.id === pick)
    ? pick
    : running.find((m) => m.id === currentMissionId)?.id ?? running[0]?.id ?? ''
  const nameOf = (id: string | undefined): string | null => (id ? missions.find((m) => m.id === id)?.name ?? id : null)

  const load = useCallback(() => {
    window.orc.rulesGet().then(
      (v) => {
        setView(v)
        setLoadError(null)
      },
      (e: unknown) => setLoadError(errText(e))
    )
  }, [])

  useEffect(() => {
    load()
    return window.orc.onRules((v) => setView(v))
  }, [load])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 2500)
    return () => clearTimeout(t)
  }, [notice])

  /** Runs one backend call: shows its error inline (or in `onErr`), flashes `okMsg` on success. */
  const act = async (key: string, fn: () => Promise<Act>, okMsg?: string, onErr?: (msg: string) => void): Promise<boolean> => {
    setBusy(key)
    setActionError(null)
    try {
      const r = await fn()
      if (r && r.ok === false) {
        const msg = r.error ?? 'That did not work. Try again.'
        if (onErr) onErr(msg)
        else setActionError(msg)
        return false
      }
      if (okMsg) setNotice(okMsg)
      return true
    } catch (e) {
      if (onErr) onErr(errText(e))
      else setActionError(errText(e))
      return false
    } finally {
      setBusy(null)
    }
  }

  const copy = (key: string, text: string): void => {
    const done = (): void => {
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500)
    }
    const fallback = (): void => {
      window.orc.copyText(text)
      done()
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, fallback)
    else fallback()
  }

  const rules = view?.rules ?? []
  const pending = view?.pending ?? []
  const noMission = running.length === 0
  const missionHint = noMission ? 'No mission is running. Start one, then this becomes available.' : null
  const full = rules.length >= MAX_RULES

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Rules" data-testid="rules-panel" className={dialogPanel('lg')}>
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <h2 className="text-[14px] font-semibold">Rules</h2>
          <Button variant="ghost" size="icon" onClick={onClose} title="Close (Esc)" aria-label="Close">
            <X />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto border-t px-4 py-4">
          <div aria-live="polite" className="min-h-0">
            {notice && <p role="status" className="text-xs text-done">{notice}</p>}
            {actionError && <p role="alert" className="text-xs leading-snug text-destructive">{actionError}</p>}
          </div>

          {loadError ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">Could not load rules: {loadError}</p>
              <Button variant="outline" size="sm" onClick={load}>Try again</Button>
            </div>
          ) : !view ? (
            <p className="text-sm text-muted-foreground">Loading rules…</p>
          ) : (
            <>
              <FormSection
                title={`Rules ${rules.length}/${MAX_RULES}`}
                description="Short lines every Claude session in your accounts reads. Keep the list to ten or fewer."
              >
                {rules.length === 0 ? (
                  <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
                    No rules yet. Use “Remember this” below to add the first one, or propose edits from a running mission.
                  </p>
                ) : (
                  <ol className="space-y-0.5" data-testid="rules-list">
                    {rules.map((text, i) => {
                      const line = i + 1
                      if (editing?.line === line) {
                        return (
                          <li key={line} className="flex items-center gap-2 py-1">
                            <span className="w-5 shrink-0 text-right text-xs tabular-nums text-faint">{line}</span>
                            <form
                              className="flex min-w-0 flex-1 items-center gap-1.5"
                              onSubmit={(e) => {
                                e.preventDefault()
                                const t = editing.text.trim()
                                if (!t) return
                                void act('edit', () => window.orc.rulesEdit(line, t), 'Rule saved').then((ok) => ok && setEditing(null))
                              }}
                            >
                              <Input autoFocus aria-label={`Edit rule ${line}`} value={editing.text} onChange={(e) => setEditing({ line, text: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), setEditing(null))} />
                              <Button type="submit" size="sm" disabled={!editing.text.trim() || busy === 'edit'}>Save</Button>
                              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                            </form>
                          </li>
                        )
                      }
                      return (
                        <li key={line} className="group flex items-start gap-2 rounded-md px-1 py-1.5 hover:bg-accent">
                          <span className="w-5 shrink-0 pt-px text-right text-xs tabular-nums text-faint">{line}</span>
                          <span className="min-w-0 flex-1 break-words text-sm leading-snug">{text}</span>
                          {confirmDelete === line ? (
                            <span className="flex shrink-0 items-center gap-1">
                              <Button variant="destructive" size="xs" disabled={busy === `del:${line}`} onClick={() => { setConfirmDelete(null); void act(`del:${line}`, () => window.orc.rulesDelete(line), 'Rule deleted') }}>Delete rule {line}</Button>
                              <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(null)}>Keep</Button>
                            </span>
                          ) : (
                            <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                              <Button variant="ghost" size="icon-sm" title={`Edit rule ${line}`} aria-label={`Edit rule ${line}`} onClick={() => setEditing({ line, text })}>
                                <Pencil />
                              </Button>
                              <Button variant="ghost-destructive" size="icon-sm" title={`Delete rule ${line}`} aria-label={`Delete rule ${line}`} onClick={() => setConfirmDelete(line)}>
                                <Trash2 />
                              </Button>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                )}
                {full && (
                  <p className="text-xs leading-snug text-muted-foreground" data-testid="rules-full">
                    All {MAX_RULES} slots are used. To add a rule, merge or drop one first.
                  </p>
                )}
              </FormSection>

              {pending.length > 0 && (
                <FormSection title="Suggested changes" description="Proposed from your missions. Nothing changes until you accept.">
                  <ul className="space-y-2" data-testid="rules-pending">
                    {pending.map((s) => (
                      <SuggestionCard
                        key={s.id}
                        s={s}
                        fromName={nameOf(s.mission)}
                        busy={busy === `acc:${s.id}`}
                        error={suggestionErrors[s.id] ?? null}
                        onAccept={() =>
                          void act(
                            `acc:${s.id}`,
                            () => window.orc.rulesAccept(s.id),
                            'Change applied',
                            (msg) => setSuggestionErrors((prev) => ({ ...prev, [s.id]: msg }))
                          )
                        }
                        onDismiss={() => {
                          void act(`dis:${s.id}`, () => window.orc.rulesDismiss(s.id), 'Suggestion dismissed')
                        }}
                      />
                    ))}
                  </ul>
                </FormSection>
              )}

              <FormSection title="Add to rules" description="Write a rule in your own words, or ask a running mission to look at the rules and propose changes.">
                <Field id="rules-remember" label="Remember this" hint={missionHint ?? (full ? 'The list is full. Accepting a new rule will fail until one is merged or dropped.' : 'Saved as a suggestion for the mission you pick, so you can review it first.')}>
                  <div className="flex gap-1.5">
                    <Input
                      id="rules-remember"
                      placeholder="e.g. Use pnpm, not npm"
                      value={remember}
                      disabled={noMission}
                      onChange={(e) => setRemember(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && remember.trim() && !noMission && busy !== 'remember') {
                          e.preventDefault()
                          void act('remember', () => window.orc.rulesRemember(targetId, remember.trim()), 'Sent as a suggestion', undefined).then((ok) => ok && setRemember(''))
                        }
                      }}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={noMission || !remember.trim() || busy === 'remember'}
                      onClick={() => void act('remember', () => window.orc.rulesRemember(targetId, remember.trim()), 'Sent as a suggestion').then((ok) => ok && setRemember(''))}
                    >
                      Remember this
                    </Button>
                  </div>
                </Field>

                <div className="space-y-1.5">
                  <label htmlFor="rules-mission" className="block text-sm font-medium text-foreground">Mission</label>
                  <div className="flex gap-1.5">
                    <NativeSelect id="rules-mission" value={targetId} disabled={noMission} onChange={(e) => setPick(e.target.value)} className="h-8">
                      {running.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                      {noMission && <option value="">No running mission</option>}
                    </NativeSelect>
                    <Button variant="outline" size="sm" className="shrink-0" disabled={noMission || busy === 'propose'} title={missionHint ?? 'Ask the coordinator of this mission to propose rule edits'} onClick={() => void act('propose', () => window.orc.rulesProposeEdits(targetId), 'Asked the mission to propose edits')}>
                      Propose rule edits
                    </Button>
                  </div>
                  {missionHint && <p className="text-xs leading-snug text-muted-foreground">{missionHint}</p>}
                </div>
              </FormSection>

              <FormSection title="Link to Claude" description="Claude reads the rules through an import line in each account's CLAUDE.md. Paste it there yourself; The ORC never edits that file.">
                {view.configLinks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No Claude accounts to link.</p>
                ) : (
                  <ul className="space-y-3">
                    {view.configLinks.map((link) => {
                      const key = `link:${link.configDir}`
                      return (
                        <li key={key} className="space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-sm font-medium">{link.label}</span>
                            <span className="min-w-0 truncate text-xs text-faint" title={link.configDir}>{link.configDir}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs select-all">{link.importLine}</code>
                            <Button variant="outline" size="sm" className="shrink-0" onClick={() => copy(key, link.importLine)} aria-label={`Copy import line for ${link.label}`}>
                              {copied === key ? <Check /> : <Copy />} {copied === key ? 'Copied' : 'Copy'}
                            </Button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <p className="text-xs leading-snug text-muted-foreground">
                  An account that sets CLAUDE_CONFIG_DIR loads its own CLAUDE.md from that folder, so each such account needs this line too.
                </p>
              </FormSection>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function SuggestionCard({ s, fromName, busy, error, onAccept, onDismiss }: { s: RuleSuggestionView; fromName: string | null; busy: boolean; error: string | null; onAccept: () => void; onDismiss: () => void }): React.JSX.Element {
  const title = s.op === 'add' ? 'Add a rule' : s.op === 'replace' ? `Replace rule ${s.line ?? ''}` : `Drop rule ${s.line ?? ''}`
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        {fromName && <span className="min-w-0 truncate text-xs text-faint">from {fromName}</span>}
      </div>
      <div className="space-y-1">
        {s.currentText != null && (
          <p className={cn('rounded-md px-2 py-1 text-sm leading-snug break-words', 'bg-destructive/10 text-muted-foreground line-through')}>
            <span className="mr-1.5 text-destructive no-underline">−</span>{s.currentText}
          </p>
        )}
        {s.text && (
          <p className="rounded-md bg-working/10 px-2 py-1 text-sm leading-snug break-words">
            <span className="mr-1.5 text-working">+</span>{s.text}
          </p>
        )}
      </div>
      {s.why && <p className="text-xs leading-snug text-muted-foreground">{s.why}</p>}
      {error && <p role="alert" className="text-xs leading-snug text-destructive">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" disabled={busy} onClick={onDismiss}>Dismiss</Button>
        <Button size="sm" disabled={busy} onClick={onAccept}>{busy ? 'Applying…' : 'Accept'}</Button>
      </div>
    </li>
  )
}
