import { useEffect, useRef } from 'react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { getResolvedTheme } from './lib/theme'
import { onBackgroundChange, terminalBackground } from './lib/background'
import { matchShortcut } from './lib/shortcuts'

// The mounted terminal, for focusActiveTerminal. pendingFocus carries a focus request across a
// re-mount (switching agent): the next terminal to mount takes it.
let activeTerm: Terminal | null = null
let pendingFocus = false

export function focusActiveTerminal(): void {
  pendingFocus = true
  requestAnimationFrame(() => {
    if (!activeTerm) return
    activeTerm.focus()
    pendingFocus = false
  })
}

const DARK: ITheme = {
  background: '#0b0b0d',
  foreground: '#d8dadf',
  cursor: '#e6e7ea',
  cursorAccent: '#0b0b0d',
  selectionBackground: '#6a6df055',
  selectionInactiveBackground: '#6a6df030',
  scrollbarSliderBackground: '#2a2c3180',
  scrollbarSliderHoverBackground: '#3a3c42',
  scrollbarSliderActiveBackground: '#3a3c42',
  black: '#1c1d21',
  red: '#eb5757',
  green: '#4cc38a',
  yellow: '#f5a524',
  blue: '#6ea8fe',
  magenta: '#b18cf7',
  cyan: '#4cc9d8',
  white: '#c9ccd3',
  brightBlack: '#5f626a',
  brightRed: '#ff7b7b',
  brightGreen: '#6fdca6',
  brightYellow: '#ffc053',
  brightBlue: '#93bfff',
  brightMagenta: '#c9acff',
  brightCyan: '#7adfe9',
  brightWhite: '#f0f1f3'
}

// Light: the terminal sits in <main className="bg-panel">, so its background is the panel white.
const LIGHT: ITheme = {
  background: '#ffffff',
  foreground: '#24262b',
  cursor: '#1b1c1f',
  cursorAccent: '#ffffff',
  selectionBackground: '#5b5ee633',
  selectionInactiveBackground: '#5b5ee61f',
  scrollbarSliderBackground: '#d4d4d880',
  scrollbarSliderHoverBackground: '#b4b4bb',
  scrollbarSliderActiveBackground: '#b4b4bb',
  black: '#24262b',
  red: '#cf3a3a',
  green: '#1a8f52',
  yellow: '#a86a00',
  blue: '#2f6fde',
  magenta: '#8a4fd8',
  cyan: '#13849a',
  white: '#8a8d94',
  brightBlack: '#6b6e76',
  brightRed: '#e05252',
  brightGreen: '#23a862',
  brightYellow: '#b87500',
  brightBlue: '#4b86ea',
  brightMagenta: '#9f6be3',
  brightCyan: '#1c9bb3',
  brightWhite: '#b4b6bb'
}

/** Base palette for the resolved mode, painted on the chosen background palette's surface. */
function termTheme(): ITheme {
  const bg = terminalBackground()
  const base = getResolvedTheme() === 'light' ? LIGHT : DARK
  return bg ? { ...base, background: bg, cursorAccent: bg } : base
}

/** Shows one host terminal. Re-mounting with another id replays that
 *  terminal's buffered output, so switching between agents is lossless.
 *  Copy: select with the mouse, then Ctrl+C (Ctrl+C with nothing selected still interrupts),
 *  Ctrl+Shift+C, or right-click. */
export function TerminalView({ id }: { id: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const term = new Terminal({
      fontFamily: 'JetBrainsMono Nerd Font, monospace',
      fontSize: 13,
      cursorBlink: true,
      // OSC 8 links: bypass xterm's confirm()+window.open (denied in main); main allowlists the scheme.
      linkHandler: { activate: (_e, uri) => void window.orc.openExternal(uri) },
      theme: termTheme()
    })
    const offTheme = onBackgroundChange(() => {
      term.options.theme = termTheme()
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_e, uri) => void window.orc.openExternal(uri)))
    const el = ref.current!
    term.open(el)
    // The replay selects text through this to test copying.
    Object.assign(el, { orcTerm: term })
    fit.fit()
    activeTerm = term
    if (pendingFocus) {
      pendingFocus = false
      requestAnimationFrame(() => term.focus())
    }

    let disposed = false
    void window.orc.replay(id).then((buffered) => {
      if (!disposed) term.write(buffered)
    })
    const offData = window.orc.onData((tid, data) => {
      if (tid === id) term.write(data)
    })
    const input = term.onData((data) => window.orc.write(id, data))
    const copySelection = (): boolean => {
      if (!term.hasSelection()) return false
      window.orc.copyText(term.getSelection())
      term.clearSelection()
      return true
    }
    term.attachCustomKeyEventHandler((e) => {
      // App shortcuts never reach the session; the window capture listener already handled them.
      if (matchShortcut(e, 'terminal')) return false
      if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'c') return true
      // Ctrl+Shift+C never reaches the session; Ctrl+C does only when nothing is selected.
      if (copySelection() || e.shiftKey) {
        e.preventDefault()
        return false
      }
      return true
    })
    const onContextMenu = (e: MouseEvent): void => {
      if (copySelection()) e.preventDefault()
    }
    el.addEventListener('contextmenu', onContextMenu)
    // Tell the pty only when the grid changed: a drag resizes the panel on every frame.
    let sent = ''
    const sync = (): void => {
      fit.fit()
      if (`${term.cols}x${term.rows}` === sent) return
      sent = `${term.cols}x${term.rows}`
      window.orc.resize(id, term.cols, term.rows)
    }
    // Fit on the next frame, not inside the observer callback: fitting resizes the observed
    // element, and doing it synchronously trips "ResizeObserver loop completed…" (seen on
    // Windows, where scrollbars take layout width).
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(sync)
    })
    observer.observe(el)
    sync()

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      offData()
      offTheme()
      input.dispose()
      el.removeEventListener('contextmenu', onContextMenu)
      observer.disconnect()
      if (activeTerm === term) activeTerm = null
      term.dispose()
    }
  }, [id])

  return <div className="min-h-0 flex-1 p-1.5" data-testid="terminal" ref={ref} />
}
