import { useEffect, useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import {
  ANSI_NAMES, APP_PRESETS, FONT_SUGGESTIONS, PRESETS, cleanFont, fontInstalled, fontStack, getProfile, normalizeHex, onAppearanceChange,
  resetProfile, resolveColors, setProfile, type CursorStyle, type TermColors, type TermProfile, type TermProfileId
} from '../lib/terminal-appearance'
import { getResolvedTheme } from '../lib/theme'
import { terminalBackground } from '../lib/background'
import { cn } from '../lib/utils'
import { dialogPanel } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'

const PROFILES: { id: TermProfileId; label: string; hint: string }[] = [
  { id: 'main', label: 'Main sessions', hint: 'The main session and mission coordinators.' },
  { id: 'other', label: 'Other sessions', hint: 'Workers, mergers, QA and the run-app terminal.' }
]

function useProfile(id: TermProfileId): TermProfile {
  const [p, setP] = useState(() => getProfile(id))
  useEffect(() => {
    setP(getProfile(id))
    return onAppearanceChange(() => setP(getProfile(id)))
  }, [id])
  return p
}

/** A hex field: edits are held as text until valid, so a half-typed colour never reaches the terminal. */
function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const bad = normalizeHex(draft) === null
  const commit = (v: string): void => {
    const hex = normalizeHex(v)
    if (hex) onChange(hex)
  }
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title={label}>
      <input type="color" aria-label={`${label} picker`} value={value} onChange={(e) => onChange(e.target.value)} className="size-6 shrink-0 cursor-pointer rounded border border-border-strong bg-transparent p-0" />
      <Input aria-label={label} aria-invalid={bad} value={draft} spellCheck={false} maxLength={7} className="h-6 w-[4.6rem] px-1.5 font-mono text-xs"
        onChange={(e) => { setDraft(e.target.value); commit(e.target.value) }}
        onBlur={() => setDraft(value)} />
    </label>
  )
}

function Preview({ p, colors }: { p: TermProfile; colors: TermColors }): React.JSX.Element {
  const c = colors.ansi
  const cursor = p.cursorStyle === 'block'
    ? { background: colors.cursor, color: colors.background }
    : p.cursorStyle === 'bar' ? { boxShadow: `inset 2px 0 0 ${colors.cursor}` } : { boxShadow: `inset 0 -2px 0 ${colors.cursor}` }
  return (
    <div data-testid="term-preview" className="overflow-hidden rounded-md border border-border-strong px-3 py-2.5 whitespace-pre" style={{ background: colors.background, color: colors.foreground, fontFamily: fontStack(p), fontSize: p.fontSize, lineHeight: p.lineHeight }}>
      <div><span style={{ color: c[2] }}>~/project</span> <span style={{ color: c[4] }}>main</span> <span style={{ color: c[5] }}>❯</span> claude</div>
      <div><span style={{ color: c[3] }}>●</span> Edited <span style={{ color: c[6] }}>src/app.ts</span> <span style={{ color: c[2] }}>+12</span> <span style={{ color: c[1] }}>-3</span></div>
      <div><span style={{ color: c[8] }}># dim comment</span> <span style={{ background: `${colors.selection}77` }}>selected text</span></div>
      <div className="mt-1 flex items-center gap-1">{c.map((x, i) => <span key={i} className="inline-block h-2.5 w-4 rounded-[2px]" style={{ background: x }} />)}</div>
      <div><span style={{ color: c[5] }}>❯</span> echo hello<span className={cn('ml-px inline-block', p.cursorBlink && 'animate-pulse')} style={{ ...cursor, width: '1ch' }}>&nbsp;</span></div>
    </div>
  )
}

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-border-strong">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={cn('h-7 cursor-pointer px-2.5 text-xs transition-colors', value === o.id ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-selected/60')}>{o.label}</button>
      ))}
    </div>
  )
}

function NumberField({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }): React.JSX.Element {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const n = Number(draft)
  const bad = draft.trim() === '' || !Number.isFinite(n) || n < min || n > max
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input type="number" aria-invalid={bad} title={bad ? `Enter ${min} to ${max}` : undefined} value={draft} min={min} max={max} step={step} className="h-7 w-20 text-sm"
        onChange={(e) => { setDraft(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onChange(v) }}
        onBlur={() => setDraft(String(value))} />
    </label>
  )
}

function Editor({ id }: { id: TermProfileId }): React.JSX.Element {
  const p = useProfile(id)
  const [fontDraft, setFontDraft] = useState(p.fontFamily)
  useEffect(() => setFontDraft(p.fontFamily), [p.fontFamily, id])
  const colors = resolveColors(p, p.preset === 'app' ? terminalBackground() : undefined)
  const missing = fontDraft.trim() !== '' && !fontInstalled(fontDraft)
  const edit = (patch: Partial<TermColors>): void => setProfile(id, { preset: 'custom', custom: { ...colors, ...patch } })
  const light = getResolvedTheme() === 'light'
  const appPreset = light ? APP_PRESETS.light : APP_PRESETS.dark
  const swatches = [{ id: 'app', label: 'Follow app theme', colors: appPreset.colors }, ...PRESETS]

  return (
    <div className="space-y-4">
      <Preview p={p} colors={colors} />
      <section aria-label="Font" className="space-y-2">
        <div className="section-title">Font</div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted-foreground">
            Family
            <Input list="term-font-suggestions" aria-label="Font family" aria-invalid={missing} value={fontDraft} placeholder="Default: JetBrainsMono Nerd Font, then system monospace" spellCheck={false} className="h-7 text-sm"
              onChange={(e) => { setFontDraft(e.target.value); setProfile(id, { fontFamily: cleanFont(e.target.value) }) }} />
            <datalist id="term-font-suggestions">{FONT_SUGGESTIONS.map((f) => <option key={f} value={f} />)}</datalist>
          </label>
          <NumberField label="Size (px)" value={p.fontSize} min={8} max={32} step={1} onChange={(n) => setProfile(id, { fontSize: n })} />
          <NumberField label="Line height" value={p.lineHeight} min={1} max={2} step={0.05} onChange={(n) => setProfile(id, { lineHeight: n })} />
        </div>
        {missing && <p className="text-xs text-destructive" role="status">“{fontDraft.split(',')[0].trim()}” isn’t installed here; the terminal uses the next font in the fallback list.</p>}
      </section>
      <section aria-label="Cursor" className="flex flex-wrap items-center gap-3">
        <div className="section-title">Cursor</div>
        <Seg<CursorStyle> label="Cursor style" value={p.cursorStyle} onChange={(v) => setProfile(id, { cursorStyle: v })} options={[{ id: 'block', label: 'Block' }, { id: 'bar', label: 'Bar' }, { id: 'underline', label: 'Underline' }]} />
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" className="accent-primary" checked={p.cursorBlink} onChange={(e) => setProfile(id, { cursorBlink: e.target.checked })} /> Blink
        </label>
      </section>
      <section aria-label="Color theme" className="space-y-2">
        <div className="section-title">Color theme</div>
        <div role="radiogroup" aria-label="Color theme" className="grid grid-cols-3 gap-2">
          {swatches.map((s) => {
            const sel = p.preset === s.id
            return (
              <button key={s.id} type="button" role="radio" aria-checked={sel} data-testid={`term-preset-${s.id}`} onClick={() => setProfile(id, { preset: s.id })}
                className={cn('cursor-pointer rounded-md border p-1.5 text-left text-xs transition-shadow', sel ? 'border-ring ring-2 ring-ring/30' : 'border-border-strong hover:border-scrollbar-hover')}>
                <span className="flex h-7 items-center gap-0.5 rounded-sm px-1.5 font-mono" style={{ background: s.colors.background, color: s.colors.foreground }}>
                  Aa{[1, 2, 3, 4, 5].map((i) => <span key={i} className="ml-0.5 size-2 rounded-full" style={{ background: s.colors.ansi[i] }} />)}
                </span>
                <span className="mt-1 block truncate">{s.label}</span>
              </button>
            )
          })}
          <button type="button" role="radio" aria-checked={p.preset === 'custom'} data-testid="term-preset-custom" onClick={() => setProfile(id, { preset: 'custom', custom: colors })}
            className={cn('cursor-pointer rounded-md border p-1.5 text-left text-xs', p.preset === 'custom' ? 'border-ring ring-2 ring-ring/30' : 'border-border-strong hover:border-scrollbar-hover')}>
            <span className="flex h-7 items-center rounded-sm border border-dashed border-border-strong px-1.5 text-muted-foreground">Edit below</span>
            <span className="mt-1 block">Custom</span>
          </button>
        </div>
      </section>
      <section aria-label="Custom colors" className="space-y-2">
        <div className="section-title">Colors <span className="font-normal normal-case text-faint">· editing switches to Custom</span></div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          <ColorField label="Background" value={colors.background} onChange={(v) => edit({ background: v })} />
          <ColorField label="Foreground" value={colors.foreground} onChange={(v) => edit({ foreground: v })} />
          <ColorField label="Cursor" value={colors.cursor} onChange={(v) => edit({ cursor: v })} />
          <ColorField label="Selection" value={colors.selection} onChange={(v) => edit({ selection: v })} />
        </div>
        <div className="grid grid-cols-4 gap-x-3 gap-y-1.5">
          {colors.ansi.map((c, i) => (
            <ColorField key={i} label={`ANSI ${i} ${ANSI_NAMES[i]}`} value={c} onChange={(v) => edit({ ansi: colors.ansi.map((x, j) => (j === i ? v : x)) })} />
          ))}
        </div>
      </section>
    </div>
  )
}

/** Font, cursor and colours for the terminals, as two profiles. Edits apply to open terminals at once. */
export function TerminalAppearanceDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element | null {
  const [tab, setTab] = useState<TermProfileId>('main')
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
  const cur = PROFILES.find((x) => x.id === tab)!
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Terminal appearance" data-testid="terminal-appearance-dialog" className={dialogPanel('lg')}>
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <h2 className="text-[14px] font-semibold">Terminal appearance</h2>
          <Button variant="ghost" size="icon" onClick={onClose} title="Close (Esc)" aria-label="Close"><X /></Button>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 pb-3">
          <div role="tablist" aria-label="Profile" className="inline-flex overflow-hidden rounded-md border border-border-strong">
            {PROFILES.map((x) => (
              <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} data-testid={`term-tab-${x.id}`} onClick={() => setTab(x.id)}
                className={cn('h-7 cursor-pointer px-3 text-sm transition-colors', tab === x.id ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-selected/60')}>{x.label}</button>
            ))}
          </div>
          <Button variant="outline" size="sm" data-testid="term-reset" title={`Reset ${cur.label} to the defaults`} onClick={() => resetProfile(tab)}><RotateCcw /> Reset</Button>
        </div>
        <p className="px-4 pb-3 text-xs text-muted-foreground">{cur.hint} Changes apply to open terminals immediately.</p>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4"><Editor id={tab} /></div>
      </div>
    </div>
  )
}
