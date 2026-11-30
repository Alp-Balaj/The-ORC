import { shell, type BrowserWindow } from 'electron'
import { spawn } from 'node:child_process'

const ALLOWED = new Set(['http:', 'https:', 'mailto:'])

/** The one place links leave the app: http/https/mailto only, via shell.openExternal, xdg-open as Linux fallback. */
export function openExternal(raw: string): void {
  let url: URL
  try { url = new URL(String(raw)) } catch { console.warn('[open-external] dropped invalid url'); return }
  if (!ALLOWED.has(url.protocol)) { console.warn(`[open-external] dropped ${url.protocol} url`); return }
  const viaElectron = (): void => {
    shell.openExternal(url.href).catch((err) => console.warn('[open-external] openExternal failed:', err))
  }
  if (process.platform !== 'linux') { viaElectron(); return }
  // On Linux shell.openExternal can resolve without opening anything, so call xdg-open directly first.
  try {
    const child = spawn('xdg-open', [url.href], { detached: true, stdio: 'ignore' })
    child.on('error', (err) => { console.warn('[open-external] xdg-open failed:', err); viaElectron() })
    child.unref()
  } catch { viaElectron() }
}

/** Keep every link click from navigating or spawning windows; send it to the system browser. */
export function guardWindow(win: BrowserWindow): void {
  const wc = win.webContents
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' } })
  const own = (url: string): boolean => {
    const dev = process.env.ELECTRON_RENDERER_URL
    return dev ? url === dev || url.startsWith(dev.replace(/\/?$/, '/')) : url.startsWith('file://')
  }
  const guard = (e: { preventDefault(): void }, url: string): void => {
    if (own(url)) return
    e.preventDefault()
    openExternal(url)
  }
  wc.on('will-navigate', guard)
  wc.on('will-redirect', guard)
}
