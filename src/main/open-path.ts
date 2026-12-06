import { execFile } from 'node:child_process'
import { shell } from 'electron'

/** Opens a file in VS Code at line:col (`code --goto`); without VS Code on PATH, or when it fails,
 *  falls back to the system default app. `path` must already be a resolved, existing path. */
export function openPathInEditor(path: string, line?: number, col?: number): void {
  const target = line ? `${path}:${line}${col ? `:${col}` : ''}` : path
  const fallback = (): void => void shell.openPath(path).then((err) => err && console.warn('[open-path]', err))
  // code is code.cmd on Windows, which needs a shell; quote the path (it must not contain a quote).
  const win = process.platform === 'win32'
  if (win && /["&|<>^%]/.test(target)) return fallback()
  execFile('code', ['--goto', win ? `"${target}"` : target], { shell: win, windowsHide: true, timeout: 15000 }, (err) => {
    if (err) fallback()
  })
}
