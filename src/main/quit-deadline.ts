/** Graceful quit, then a bounded force-exit. Pure (injected deps) so it is unit-testable without Electron. */
export interface QuitDeps {
  quit: () => void
  /** Saves state and stops sessions; must be idempotent. */
  cleanup: () => void
  exit: (code: number) => void
  setTimer: (fn: () => void, ms: number) => { cancel: () => void }
}

export function quitWithDeadline(deps: QuitDeps, graceMs = 6000): void {
  deps.cleanup() // save first, so state is safe even if quit hangs
  deps.quit()
  deps.setTimer(() => {
    try { deps.cleanup() } catch (err) { console.error('forced-exit cleanup failed', err) }
    deps.exit(0)
  }, graceMs)
}
