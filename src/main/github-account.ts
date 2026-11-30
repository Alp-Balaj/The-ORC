import { execFile, spawn, type ChildProcess } from 'node:child_process'
import type { GithubAccountView } from '../shared/types.ts'

// GitHub account via the `gh` CLI. gh keeps the token in its own store (keyring or hosts.yml);
// The ORC never reads, stores or logs it. Pushes use `gh auth git-credential` as the git helper.

const HOST = 'github.com'
const DEVICE_URL = 'https://github.com/login/device'
const CODE_TIMEOUT_MS = 30_000
const SIGN_IN_TIMEOUT_MS = 10 * 60_000
let login: ChildProcess | null = null
let connecting: { code: string | null; url: string } | null = null
let lastError: string | null = null
let timers: ReturnType<typeof setTimeout>[] = []

function gh(args: string[], timeoutMs = 15_000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile('gh', args, { timeout: timeoutMs, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: unknown }) | null
      if (e && e.code === 'ENOENT') return resolve({ code: 127, out: '' })
      resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${stdout}\n${stderr}`.trim() })
    })
  })
}

export async function githubStatus(): Promise<GithubAccountView> {
  const base = { connecting: connecting ? { ...connecting } : null, error: lastError }
  const v = await gh(['--version'])
  if (v.code === 127) return { ...base, state: 'missing', user: null }
  if (connecting) return { ...base, state: 'connecting', user: null }
  const s = await gh(['auth', 'status', '--hostname', HOST])
  if (s.code !== 0) return { ...base, state: 'disconnected', user: null }
  const u = await gh(['api', 'user', '--jq', '.login', '--hostname', HOST])
  const user = u.code === 0 ? u.out.split('\n')[0].trim() || null : /account (\S+)/.exec(s.out)?.[1] ?? null
  return { ...base, state: 'connected', user }
}

function clearTimers(): void {
  for (const t of timers) clearTimeout(t)
  timers = []
}

function later(ms: number, fn: () => void): void {
  const t = setTimeout(fn, ms)
  t.unref()
  timers.push(t)
}

/** Last non-empty line of gh's output: its own error text, or the point it stopped at. */
function lastLine(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1] : null
}

/**
 * The one-time code, in both gh formats: old "First copy your one-time code: ABCD-1234" and
 * new (non-TTY) "! One-time code (ABCD-1234) copied to clipboard". The URL comes from the output
 * when gh prints one, else the device page.
 */
function parseCode(text: string): { code: string; url: string | null } | null {
  for (const line of text.split(/\r?\n/)) {
    if (!/one-time code/i.test(line)) continue
    const m = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(line)
    if (!m) continue
    const u = /https:\/\/github\.com\/[^\s'"<>]*/.exec(text)?.[0].replace(/[.,;)]+$/, '') ?? null
    return { code: m[1], url: u }
  }
  return null
}

/** `gh auth login --web`: gh prints a one-time code, we surface it and open the browser. */
export async function githubConnect(): Promise<GithubAccountView> {
  if (login) return githubStatus()
  lastError = null
  connecting = { code: null, url: DEVICE_URL }
  const child = spawn('gh', ['auth', 'login', '--web', '--hostname', HOST, '--git-protocol', 'https', '--skip-ssh-key'], {
    env: { ...process.env, GH_PROMPT_DISABLED: '', BROWSER: 'true', NO_COLOR: '1' },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  login = child
  child.stdin?.on('error', () => {})
  let buf = ''
  const finish = (err: string | null): void => {
    if (login !== child) return
    clearTimers()
    login = null
    connecting = null
    if (err) lastError = err
  }
  // Report the failure first, so the close event that the kill causes is ignored.
  const stop = (err: string): void => {
    if (login !== child) return
    finish(err)
    child.kill()
  }
  const onData = (d: Buffer): void => {
    buf += d.toString()
    if (!connecting || connecting.code) return
    const found = parseCode(buf)
    if (!found) return
    connecting.code = found.code
    const url = found.url ?? DEVICE_URL
    connecting.url = url
    // Loaded here, not at the top: mission-git.ts imports this file and tests run it under plain node.
    void import('./open-external.ts')
      .then(({ openExternal }) => openExternal(url))
      .catch((e) => console.warn('[github] could not open the browser:', e))
    child.stdin?.write('\n')
  }
  child.stdout?.on('data', onData)
  child.stderr?.on('data', onData)
  child.on('error', (e) => finish(`gh could not be started: ${e.message}`))
  child.on('close', (code, signal) => {
    if (code === 0) return finish(null)
    const tail = lastLine(buf)
    finish(`GitHub sign-in failed${tail ? `: ${tail}` : ` (${signal ?? `exit ${code}`}).`}`)
  })
  later(CODE_TIMEOUT_MS, () => {
    if (connecting?.code) return
    const tail = lastLine(buf)
    stop(`GitHub did not return a one-time code within 30s.${tail ? ` Last output: ${tail}` : ''}`)
  })
  later(SIGN_IN_TIMEOUT_MS, () => stop('GitHub sign-in timed out. Try again.'))
  return githubStatus()
}

export async function githubCancel(): Promise<GithubAccountView> {
  clearTimers()
  login?.kill()
  login = null
  connecting = null
  return githubStatus()
}

export async function githubDisconnect(): Promise<GithubAccountView> {
  const r = await gh(['auth', 'logout', '--hostname', HOST])
  lastError = r.code === 0 ? null : 'Could not disconnect: ' + (r.out.split('\n').pop() ?? 'gh failed')
  return githubStatus()
}

/** git `-c` args making a push use gh's credential; empty when gh isn't signed in (cached 30s). */
let credCache: { at: number; args: string[] } | null = null
export async function githubGitArgs(): Promise<string[]> {
  if (credCache && Date.now() - credCache.at < 30_000) return credCache.args
  const s = await gh(['auth', 'status', '--hostname', HOST])
  const args = s.code === 0 ? ['-c', `credential.https://${HOST}.helper=`, '-c', `credential.https://${HOST}.helper=!gh auth git-credential`] : []
  credCache = { at: Date.now(), args }
  return args
}
