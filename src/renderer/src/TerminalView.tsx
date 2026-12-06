import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { terminalOptions, watchTerminalAppearance } from './lib/terminal-appearance'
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

/** Shows one host terminal. Re-mounting with another id replays that
 *  terminal's buffered output, so switching between agents is lossless.
 *  Copy: select with the mouse, then Ctrl+C (Ctrl+C with nothing selected still interrupts),
 *  Ctrl+Shift+C, or right-click. */
export function TerminalView({ id }: { id: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const term = new Terminal({
      ...terminalOptions(id),
      // OSC 8 links: bypass xterm's confirm()+window.open (denied in main); main allowlists the scheme.
      linkHandler: { activate: (_e, uri) => void window.orc.openExternal(uri) },
    })
    // Live: profile edits (font, cursor, colours) and the app theme/background; refit after a size change.
    const offTheme = watchTerminalAppearance(term, id, () => fit.fit())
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
