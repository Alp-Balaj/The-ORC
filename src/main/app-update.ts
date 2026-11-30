import { app, type IpcMain } from 'electron'
import { quitWithDeadline } from './quit-deadline.ts'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

let running: Promise<string> | null = null
let beforeForcedExit: () => void = () => {}
/** index.ts registers the idempotent save-and-stop-sessions routine. */
export function setBeforeForcedExit(fn: () => void): void {
  beforeForcedExit = fn
}

/** Graceful app.quit(), then a bounded force-exit: a hung shutdown must not keep the old app alive. */
function quitNow(): void {
  quitWithDeadline({
    quit: () => app.quit(),
    cleanup: () => beforeForcedExit(),
    exit: (c) => app.exit(c),
    setTimer: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return { cancel: () => clearTimeout(t) } }
  })
}

/** True when this process runs from the stable copy that scripts/orc-app.sh builds (not dev, not a worktree's Run app copy). */
function isStableCopy(): boolean {
  const stable = resolve(process.env.ORC_APP_DIR ?? join(homedir(), '.local', 'share', 'the-orc', 'app'))
  return resolve(app.getAppPath()) === stable && !process.env.ORC_SMOKE_OUT
}

/** Starts the freshly built stable copy once this process has exited (it holds the single-instance lock until then). */
function relaunchAfterExit(appDir: string): void {
  const script = join(appDir, 'scripts', 'orc-relaunch.sh')
  const args = [script, String(process.pid), appDir]
  // On Linux desktops (uwsm/systemd) the app lives in a transient scope that systemd may tear down with the app:
  // run the relauncher in its own scope so it survives. macOS keeps the plain detached spawn.
  const useScope = process.platform === 'linux' && existsSync('/usr/bin/systemd-run')
  const [cmd, cmdArgs] = useScope ? ['systemd-run', ['--user', '--scope', '--quiet', '--collect', '--unit', `orc-relaunch-${process.pid}`, 'bash', ...args]] : ['bash', args]
  const child = spawn(cmd, cmdArgs, { cwd: appDir, detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()
}

/** Runs `scripts/orc-app.sh rebuild`: moves the stable copy to the latest main and rebuilds it.
 *  If this app is the stable copy, it then quits (the normal quit path saves and resumes missions) and a detached shell starts the new build. */
export function updateApp(script = join(app.getAppPath(), 'scripts', 'orc-app.sh')): Promise<string> {
  running ??= new Promise<string>((resolveRun, reject) => {
    execFile('bash', [script, 'rebuild'], { maxBuffer: 16 * 1024 * 1024, timeout: 20 * 60_000 }, (err, stdout, stderr) => {
      running = null
      if (!err) {
        if (!isStableCopy()) return resolveRun('Updated')
        relaunchAfterExit(app.getAppPath())
        setTimeout(quitNow, 300)
        return resolveRun('Restarting')
      }
      const tail = `${stderr}\n${stdout}`.trim().split('\n').slice(-6).join('\n')
      reject(new Error(`Update failed: ${tail || err.message}`))
    })
  })
  return running
}

/** Channel: app-update:run */
export function registerAppUpdateIpc(ipcMain: IpcMain): void {
  ipcMain.handle('app-update:run', () => updateApp())
  ipcMain.handle('app-update:can-restart', () => isStableCopy())
}
