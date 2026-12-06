import type { ITheme, Terminal } from '@xterm/xterm'
import { isMainSessionTerminal } from '../../../shared/types'
import { onBackgroundChange, terminalBackground } from './background'
import { getResolvedTheme } from './theme'

/** Two profiles: 'main' = the main session and mission coordinators, 'other' = every other session
 *  (workers, mergers, QA, the run-app terminal). The rule lives in profileFor(). */
export type TermProfileId = 'main' | 'other'
export type CursorStyle = 'block' | 'bar' | 'underline'

/** 16 ANSI colours, in order: black red green yellow blue magenta cyan white, then the bright row. */
export interface TermColors {
  background: string
  foreground: string
  cursor: string
  selection: string
  ansi: string[]
}
export interface TermProfile {
  fontFamily: string // user's choice; the fallback stack is always appended
  fontSize: number
  lineHeight: number
  cursorStyle: CursorStyle
  cursorBlink: boolean
  /** 'app' follows the app's light/dark theme; a preset id; or 'custom' (uses `custom`). */
  preset: string
  custom: TermColors
}

export const FONT_FALLBACK = "'JetBrainsMono Nerd Font', 'JetBrains Mono', 'FiraCode Nerd Font', 'Fira Code', 'Cascadia Code', 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace"
export const FONT_SUGGESTIONS = ['JetBrainsMono Nerd Font', 'JetBrains Mono', 'FiraCode Nerd Font', 'Fira Code', 'Cascadia Code', 'Hack Nerd Font', 'MesloLGS NF', 'SF Mono', 'Menlo', 'Consolas', 'DejaVu Sans Mono', 'Ubuntu Mono']
export const ANSI_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'bright black', 'bright red', 'bright green', 'bright yellow', 'bright blue', 'bright magenta', 'bright cyan', 'bright white']

const a = (s: string): string[] => s.split(' ')
export interface TermPreset { id: string; label: string; mode: 'dark' | 'light'; colors: TermColors }
const P = (id: string, label: string, mode: 'dark' | 'light', background: string, foreground: string, cursor: string, selection: string, ansi: string): TermPreset => ({ id, label, mode, colors: { background, foreground, cursor, selection, ansi: a(ansi) } })

/** The app's own palettes (what the terminal always used). 'app' resolves to one of these by the app theme. */
const APP_DARK = P('app-dark', 'App dark', 'dark', '#0b0b0d', '#d8dadf', '#e6e7ea', '#6a6df0', '#1c1d21 #eb5757 #4cc38a #f5a524 #6ea8fe #b18cf7 #4cc9d8 #c9ccd3 #5f626a #ff7b7b #6fdca6 #ffc053 #93bfff #c9acff #7adfe9 #f0f1f3')
const APP_LIGHT = P('app-light', 'App light', 'light', '#ffffff', '#24262b', '#1b1c1f', '#5b5ee6', '#24262b #cf3a3a #1a8f52 #a86a00 #2f6fde #8a4fd8 #13849a #8a8d94 #6b6e76 #e05252 #23a862 #b87500 #4b86ea #9f6be3 #1c9bb3 #b4b6bb')
export const PRESETS: TermPreset[] = [
  P('dracula', 'Dracula', 'dark', '#282a36', '#f8f8f2', '#f8f8f2', '#44475a', '#21222c #ff5555 #50fa7b #f1fa8c #bd93f9 #ff79c6 #8be9fd #f8f8f2 #6272a4 #ff6e6e #69ff94 #ffffa5 #d6acff #ff92df #a4ffff #ffffff'),
  P('tokyo-night', 'Tokyo Night', 'dark', '#1a1b26', '#c0caf5', '#c0caf5', '#33467c', '#15161e #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #a9b1d6 #414868 #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #c0caf5'),
  P('one-dark', 'One Dark', 'dark', '#282c34', '#abb2bf', '#528bff', '#3e4451', '#282c34 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #abb2bf #5c6370 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #ffffff'),
  P('gruvbox-dark', 'Gruvbox Dark', 'dark', '#282828', '#ebdbb2', '#ebdbb2', '#504945', '#282828 #cc241d #98971a #d79921 #458588 #b16286 #689d6a #a89984 #928374 #fb4934 #b8bb26 #fabd2f #83a598 #d3869b #8ec07c #ebdbb2'),
  P('catppuccin-mocha', 'Catppuccin Mocha', 'dark', '#1e1e2e', '#cdd6f4', '#f5e0dc', '#585b70', '#45475a #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #bac2de #585b70 #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #a6adc8'),
  P('solarized-dark', 'Solarized Dark', 'dark', '#002b36', '#839496', '#93a1a1', '#073642', '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #eee8d5 #002b36 #cb4b16 #586e75 #657b83 #839496 #6c71c4 #93a1a1 #fdf6e3'),
  P('github-light', 'GitHub Light', 'light', '#ffffff', '#24292f', '#0969da', '#b6d6f7', '#24292f #cf222e #116329 #4d2d00 #0969da #8250df #1b7c83 #6e7781 #57606a #a40e26 #1a7f37 #633c01 #218bff #a475f9 #3192aa #8c959f'),
  P('one-light', 'One Light', 'light', '#fafafa', '#383a42', '#526fff', '#c8c8d0', '#383a42 #e45649 #50a14f #c18401 #4078f2 #a626a4 #0184bc #a0a1a7 #4f525e #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #ffffff'),
  P('catppuccin-latte', 'Catppuccin Latte', 'light', '#eff1f5', '#4c4f69', '#dc8a78', '#acb0be', '#5c5f77 #d20f39 #40a02b #df8e1d #1e66f5 #ea76cb #179299 #acb0be #6c6f85 #d20f39 #40a02b #df8e1d #1e66f5 #ea76cb #179299 #bcc0cc'),
  P('solarized-light', 'Solarized Light', 'light', '#fdf6e3', '#657b83', '#586e75', '#eee8d5', '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #eee8d5 #002b36 #cb4b16 #586e75 #657b83 #839496 #6c71c4 #93a1a1 #fdf6e3')
]

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
/** '#abc' / '#aabbcc' (with or without the #) → '#aabbcc', or null when it is not a colour. */
export function normalizeHex(v: string): string | null {
  const s = v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`
  if (!HEX.test(s)) return null
  return (s.length === 4 ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s).toLowerCase()
}

export const DEFAULT_PROFILE: TermProfile = {
  fontFamily: '',
  fontSize: 13,
  lineHeight: 1,
  cursorStyle: 'block',
  cursorBlink: true,
  preset: 'app',
  custom: APP_DARK.colors
}
const clone = (p: TermProfile): TermProfile => ({ ...p, custom: { ...p.custom, ansi: [...p.custom.ansi] } })

const KEY = 'orc-terminal-appearance'
type Stored = Record<TermProfileId, TermProfile>
const listeners = new Set<() => void>()

function validColors(c: unknown): TermColors | null {
  if (!c || typeof c !== 'object') return null
  const o = c as Record<string, unknown>
  const f = (v: unknown): string | null => (typeof v === 'string' ? normalizeHex(v) : null)
  const background = f(o.background), foreground = f(o.foreground), cursor = f(o.cursor), selection = f(o.selection)
  if (!background || !foreground || !cursor || !selection || !Array.isArray(o.ansi) || o.ansi.length !== 16) return null
  const ansi = o.ansi.map(f)
  return ansi.every(Boolean) ? { background, foreground, cursor, selection, ansi: ansi as string[] } : null
}
/** Sanitises a stored profile: any bad field falls back to the default, so a hand-edited value never breaks a terminal. */
function sanitize(raw: unknown): TermProfile {
  const d = clone(DEFAULT_PROFILE)
  if (!raw || typeof raw !== 'object') return d
  const o = raw as Record<string, unknown>
  const num = (v: unknown, min: number, max: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt)
  const preset = typeof o.preset === 'string' && (o.preset === 'app' || o.preset === 'custom' || PRESETS.some((p) => p.id === o.preset)) ? o.preset : 'app'
  return {
    fontFamily: typeof o.fontFamily === 'string' ? cleanFont(o.fontFamily) : '',
    fontSize: num(o.fontSize, 8, 32, d.fontSize),
    lineHeight: num(o.lineHeight, 1, 2, d.lineHeight),
    cursorStyle: o.cursorStyle === 'bar' || o.cursorStyle === 'underline' ? o.cursorStyle : 'block',
    cursorBlink: typeof o.cursorBlink === 'boolean' ? o.cursorBlink : true,
    preset,
    custom: validColors(o.custom) ?? d.custom
  }
}

let cache: Stored | null = null
function load(): Stored {
  if (cache) return cache
  let raw: Record<string, unknown> = {}
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    // storage unavailable or corrupt: defaults
  }
  cache = { main: sanitize(raw.main), other: sanitize(raw.other) }
  return cache
}

export function getProfile(id: TermProfileId): TermProfile {
  return clone(load()[id])
}
export function setProfile(id: TermProfileId, patch: Partial<TermProfile>): void {
  const s = load()
  s[id] = sanitize({ ...s[id], ...patch })
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // storage unavailable: applies for this run only
  }
  for (const cb of listeners) cb()
}
export function resetProfile(id: TermProfileId): void {
  setProfile(id, clone(DEFAULT_PROFILE))
}
export function onAppearanceChange(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Main = the main session's terminal and a mission coordinator (terminal id `<mission>:coordinator`);
 *  everything else (workers, merger, QA, run-app) is Other. */
export function profileFor(terminalId: string): TermProfileId {
  return isMainSessionTerminal(terminalId) || terminalId.endsWith(':coordinator') ? 'main' : 'other'
}

/** Strips characters that could break out of a CSS font-family list; quotes bare names with spaces. */
export function cleanFont(v: string): string {
  return v
    .replace(/[;{}()<>\\]/g, '')
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => (/^['"].*['"]$/.test(f) || !/[^a-z0-9_-]/i.test(f) ? f : `'${f.replace(/['"]/g, '')}'`))
    .join(', ')
}
export function fontStack(p: TermProfile): string {
  return p.fontFamily ? `${p.fontFamily}, ${FONT_FALLBACK}` : FONT_FALLBACK
}

let probe: CanvasRenderingContext2D | null = null
/** True when the first font in the user's list renders differently from the generic fallbacks, i.e. it is installed. */
export function fontInstalled(family: string): boolean {
  const first = cleanFont(family).split(',')[0]?.trim()
  if (!first) return true
  probe ??= document.createElement('canvas').getContext('2d')
  if (!probe) return true
  const width = (f: string): number => {
    probe!.font = `32px ${f}`
    return probe!.measureText('mwMWiIl10@#').width
  }
  return ['monospace', 'serif', 'sans-serif'].some((g) => width(`${first}, ${g}`) !== width(g))
}

/** The colours a profile paints with. 'app' follows the app's theme, on the surface it sits on. */
export function resolveColors(p: TermProfile, terminalBg?: string): TermColors {
  if (p.preset === 'custom') return p.custom
  const hit = PRESETS.find((x) => x.id === p.preset)
  if (hit) return hit.colors
  const base = (getResolvedTheme() === 'light' ? APP_LIGHT : APP_DARK).colors
  return terminalBg ? { ...base, background: terminalBg } : base
}
export const APP_PRESETS = { dark: APP_DARK, light: APP_LIGHT }

export function toXtermTheme(c: TermColors, light: boolean): ITheme {
  const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = c.ansi
  return {
    background: c.background,
    foreground: c.foreground,
    cursor: c.cursor,
    cursorAccent: c.background,
    selectionBackground: `${c.selection}${light ? '55' : '77'}`,
    selectionInactiveBackground: `${c.selection}33`,
    scrollbarSliderBackground: `${c.foreground}33`,
    scrollbarSliderHoverBackground: `${c.foreground}55`,
    scrollbarSliderActiveBackground: `${c.foreground}55`,
    black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite
  }
}

/** Everything a Terminal takes from the appearance settings, for terminal `id`. */
export function terminalOptions(id: string): { fontFamily: string; fontSize: number; lineHeight: number; cursorStyle: CursorStyle; cursorBlink: boolean; theme: ITheme } {
  const p = load()[profileFor(id)]
  const colors = resolveColors(p, p.preset === 'app' ? terminalBackground() : undefined)
  const light = p.preset === 'app' || p.preset === 'custom' ? getResolvedTheme() === 'light' : PRESETS.find((x) => x.id === p.preset)?.mode === 'light'
  return { fontFamily: fontStack(p), fontSize: p.fontSize, lineHeight: p.lineHeight, cursorStyle: p.cursorStyle, cursorBlink: p.cursorBlink, theme: toXtermTheme(colors, light) }
}

/** Keeps `term` in step with its profile and the app theme/background; returns the unsubscribe.
 *  `onApplied` runs after each update (the caller refits: a new font size changes the cell grid). */
export function watchTerminalAppearance(term: Terminal, id: string, onApplied?: () => void): () => void {
  const apply = (): void => {
    const o = terminalOptions(id)
    term.options.fontFamily = o.fontFamily
    term.options.fontSize = o.fontSize
    term.options.lineHeight = o.lineHeight
    term.options.cursorStyle = o.cursorStyle
    term.options.cursorBlink = o.cursorBlink
    term.options.theme = o.theme
    onApplied?.()
  }
  const offs = [onAppearanceChange(apply), onBackgroundChange(apply)]
  return () => offs.forEach((off) => off())
}
