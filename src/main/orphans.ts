import { execFile } from 'node:child_process'
import { readlinkSync } from 'node:fs'
import { basename } from 'node:path'

/** A running `claude` process that The ORC did not start. Reported only, never killed. */
export interface OrphanSession {
  pid: number
  name: string | null
  cwd: string | null
  command: string
}

interface Proc {
  pid: number
  ppid: number
  args: string
}

/** Parses `ps -eo pid=,ppid=,args=` output. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] })
  }
  return procs
}

function isClaude(args: string): boolean {
  const parts = args.split(/\s+/)
  const exe = basename(parts[0] ?? '')
  if (exe === 'claude') return true
  return /^(node|bun)$/.test(exe) && /(^|\/)claude(\.js|\/cli\.js)?$|@anthropic-ai\/claude-code/.test(parts[1] ?? '')
}

/** Claude processes that are neither a tracked ORC session nor a descendant of one (or of the app itself). */
export function findOrphans(procs: Proc[], tracked: Set<number>, selfPid: number, cwdOf: (pid: number) => string | null = () => null): OrphanSession[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  const ours = (p: Proc): boolean => {
    for (let cur: Proc | undefined = p, i = 0; cur && i < 64; cur = byPid.get(cur.ppid), i++) {
      if (tracked.has(cur.pid) || cur.pid === selfPid) return true
    }
    return false
  }
  return procs
    .filter((p) => isClaude(p.args) && !ours(p))
    // Subprocess of another claude (its own helpers): report only the outermost one.
    .filter((p) => { const parent = byPid.get(p.ppid); return !(parent && isClaude(parent.args)) })
    .map((p) => {
      const name = /(?:--name|-n)[ =]([^\s]+)/.exec(p.args)?.[1] ?? null
      return { pid: p.pid, name, cwd: cwdOf(p.pid), command: p.args.length > 160 ? `${p.args.slice(0, 159)}…` : p.args }
    })
}

/** Lists orphan claude sessions (empty on failure or on Windows). Read-only. */
export function listOrphans(tracked: Set<number>): Promise<OrphanSession[]> {
  if (process.platform === 'win32') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile('ps', ['-eo', 'pid=,ppid=,args='], { maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([])
      resolve(findOrphans(parsePs(stdout), tracked, process.pid, (pid) => { try { return readlinkSync(`/proc/${pid}/cwd`) } catch { return null } }))
    })
  })
}

export function orphansText(orphans: OrphanSession[]): string {
  if (!orphans.length) return 'Unknown claude sessions (not started by The ORC): none.'
  return [
    `Unknown claude sessions NOT started by The ORC (${orphans.length}): reported only; The ORC never stops them. Tell the human, who can close them.`,
    ...orphans.map((o) => `- pid ${o.pid}${o.name ? ` | name ${o.name}` : ''} | cwd ${o.cwd ?? 'unknown'} | ${o.command}`)
  ].join('\n')
}
