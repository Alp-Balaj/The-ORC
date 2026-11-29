import { useCallback, useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, CircleDashed, ExternalLink, LoaderCircle, Plus, Trash2, X } from 'lucide-react'
import type { ClaudeAccountView } from '../../../shared/claude-accounts-types'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Input } from './ui/input'

/** The preload methods this section needs (wired by the AccountsScreen lead). */
interface Api {
  listClaudeAccounts(): Promise<ClaudeAccountView[]>
  addClaudeAccount(name: string): Promise<string>
  loginClaudeAccount(id: string): Promise<void>
  cancelClaudeLogin(id: string): Promise<void>
  submitClaudeLoginCode(id: string, code: string): Promise<void>
  setActiveClaudeAccount(id: string): Promise<void>
  renameClaudeAccount(id: string, name: string): Promise<void>
  removeClaudeAccount(id: string): Promise<void>
}
const api = (): Api => window.orc as unknown as Api
const errText = (err: unknown): string => String(err).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, '')

function StateIcon({ state }: { state: ClaudeAccountView['state'] }): React.JSX.Element {
  if (state === 'logging-in') return <LoaderCircle className="size-3.5 shrink-0 animate-spin text-working" aria-label="logging in" />
  if (state === 'logged-in') return <CircleCheck className="size-3.5 shrink-0 text-done" aria-label="logged in" />
  if (state === 'logged-out') return <CircleDashed className="size-3.5 shrink-0 text-faint" aria-label="logged out" />
  return <CircleAlert className="size-3.5 shrink-0 text-needs" aria-label={state} />
}

function stateText(a: ClaudeAccountView): string {
  if (a.state === 'logging-in') return 'Waiting for sign-in in your browser…'
  if (a.state === 'logged-in') return [a.email, a.plan].filter(Boolean).join(' · ') || 'Logged in'
  if (a.state === 'expired') return `Login expired${a.email ? ` · ${a.email}` : ''}. Sign in again.`
  if (a.state === 'error') return a.error ?? 'Could not check this account.'
  return a.error ?? 'Not logged in'
}

function Row({ a, busy, onAct }: { a: ClaudeAccountView; busy: boolean; onAct: (fn: () => Promise<unknown>) => void }): React.JSX.Element {
  const [code, setCode] = useState('')
  const needsLogin = a.state === 'logged-out' || a.state === 'expired' || a.state === 'error'
  return (
    <li className="px-3 py-2.5" data-testid={`claude-account-${a.id}`}>
      <div className="flex items-center gap-2.5">
        <StateIcon state={a.state} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-base">
            <span className="truncate font-medium" title={a.name}>{a.name}</span>
            {a.active && <span className="rounded-sm bg-primary/15 px-1.5 py-px text-2xs font-medium uppercase tracking-wider text-primary">Active</span>}
          </div>
          <div className={cn('truncate text-xs', a.state === 'expired' || a.state === 'error' ? 'text-needs' : 'text-muted-foreground')} title={stateText(a)}>{stateText(a)}</div>
        </div>
        {a.state === 'logging-in' && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onAct(() => api().cancelClaudeLogin(a.id))}>Cancel</Button>
        )}
        {needsLogin && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onAct(() => api().loginClaudeAccount(a.id))}>
            {a.state === 'expired' ? 'Sign in again' : 'Sign in'}
          </Button>
        )}
        {a.state === 'logged-in' && !a.active && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onAct(() => api().setActiveClaudeAccount(a.id))}>Make active</Button>
        )}
        {!a.isDefault && (
          <Button variant="ghost" size="icon" aria-label={`Remove ${a.name}`} title="Remove account" disabled={busy} onClick={() => onAct(() => api().removeClaudeAccount(a.id))}>
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </div>
      {a.state === 'logging-in' && (
        <div className="mt-2 space-y-1.5 pl-6 text-xs text-muted-foreground">
          {a.loginUrl && (
            <a className="inline-flex max-w-full items-center gap-1 truncate text-accent hover:underline" href={a.loginUrl} title={a.loginUrl} target="_blank" rel="noreferrer">
              <ExternalLink className="size-3 shrink-0" />
              <span className="truncate">Open the sign-in page</span>
            </a>
          )}
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              if (!code.trim()) return
              onAct(() => api().submitClaudeLoginCode(a.id, code))
              setCode('')
            }}
          >
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code if the browser shows one" aria-label="Sign-in code" className="h-7 flex-1 text-sm" />
            <Button type="submit" variant="outline" size="sm" disabled={!code.trim()}>Submit</Button>
          </form>
        </div>
      )}
    </li>
  )
}

/** Claude Code logins: add several, choose the active one, new missions start with it. */
export function ClaudeAccountsSection(): React.JSX.Element {
  const [accounts, setAccounts] = useState<ClaudeAccountView[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const trimmed = name.trim()
  const duplicate = accounts?.some((a) => a.name.toLowerCase() === trimmed.toLowerCase()) ?? false
  const nameError = trimmed && duplicate ? 'You already have an account with this name.' : null

  const refresh = useCallback(async () => {
    try {
      setAccounts(await api().listClaudeAccounts())
    } catch (err) {
      setError(errText(err))
    }
  }, [])
  const loggingIn = accounts?.some((a) => a.state === 'logging-in') ?? false

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (!loggingIn) return
    const t = setInterval(() => void refresh(), 1500)
    return () => clearInterval(t)
  }, [loggingIn, refresh])

  const act = (fn: () => Promise<unknown>): void => {
    setBusy(true)
    setError(null)
    fn().catch((err) => setError(errText(err))).finally(() => {
      setBusy(false)
      void refresh()
    })
  }

  return (
    <section className="space-y-2" data-testid="claude-accounts">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-medium">Claude accounts</h2>
          <p className="text-xs text-muted-foreground">New missions use the active account. A running mission keeps the one it started with.</p>
        </div>
        {!adding && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> Add account
          </Button>
        )}
      </div>
      {adding && (
        <form
          className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (!trimmed || nameError) return
            act(() => api().addClaudeAccount(trimmed))
            setName('')
            setAdding(false)
          }}
        >
          <label htmlFor="claude-account-name" className="block text-sm font-medium">Account name</label>
          <div className="flex items-center gap-1.5">
            <Input id="claude-account-name" autoFocus value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); setName('') } }} placeholder="e.g. Work or Personal" aria-invalid={!!nameError} aria-describedby="claude-account-name-help" className="h-8 flex-1 text-sm" />
            <Button type="submit" size="sm" disabled={busy || !trimmed || !!nameError}>Add &amp; sign in</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setAdding(false); setName('') }}>Cancel</Button>
          </div>
          <p id="claude-account-name-help" role={nameError ? 'alert' : undefined} className={cn('text-xs leading-snug', nameError ? 'text-destructive' : 'text-muted-foreground')}>
            {nameError ?? 'Just a label for you. Next, your browser opens so you can sign in to Claude.'}
          </p>
        </form>
      )}
      {error && <div role="alert" className="rounded-md border border-needs/40 bg-needs/10 px-3 py-1.5 text-sm text-needs">{error}</div>}
      {accounts === null ? (
        error ? (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-sm text-muted-foreground" data-testid="claude-accounts-load-error">
            <span>Couldn&apos;t load your Claude logins.</span>
            <Button variant="outline" size="sm" onClick={() => { setError(null); void refresh() }}>Retry</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" /> Checking your Claude logins…</div>
        )
      ) : accounts.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground" data-testid="claude-accounts-empty">No Claude accounts yet. Add one, or sign in to the default account.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {accounts.map((a) => <Row key={a.id} a={a} busy={busy} onAct={act} />)}
        </ul>
      )}
      {accounts?.length === 1 && accounts[0].state === 'logged-out' && (
        <p className="text-xs text-muted-foreground">No Claude login found yet. Sign in to the default account, or use Add account for another one.</p>
      )}
    </section>
  )
}
