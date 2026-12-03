import type { MissionView } from '../../../shared/types'

/** A mission is ready to integrate (into the ORC branch) when its coordinator is idle, every worker has
 *  landed (merged or had nothing to merge) or is stopped, no session is mid-turn, the gate and Verifier
 *  are not mid-run, no review is pending, nothing is on hold, and its latest commit is not integrated
 *  yet. Nothing merged into main yet. */
export function missionReady(m: MissionView): boolean {
  if (m.readyHold) return false
  if (m.mergedToMain || m.state !== 'running') return false
  if (!m.integrationCommit) return false
  if (m.integrated && m.integrated.integrationCommit === m.integrationCommit) return false
  const coord = m.agents.find((a) => a.role === 'coordinator')
  if (!coord || coord.status !== 'idle' || coord.inTurn) return false
  const workers = m.agents.filter((a) => a.role !== 'coordinator' && a.status !== 'exited' && !a.dismissed)
  if (workers.some((a) => a.role === 'merger' || (a.role !== 'qa' && (a.merge !== 'merged' && a.merge !== 'nothing')))) return false
  if (m.agents.some((a) => a.inTurn && a.status !== 'exited')) return false
  if (m.gate?.running || m.verifier?.status === 'running') return false
  if (m.review?.status === 'pending') return false
  return true
}

/** Honest summary of the gate and Verifier for the ready band. */
export function readyChecks(m: MissionView): { text: string; allPass: boolean } {
  const gateOk = !!m.gate && m.gate.ok
  const gateFail = !!m.gate && !m.gate.ok
  const v = m.verifier
  const verdict = v && v.status !== 'running' ? (/VERDICT:\s*(\w+)/.exec(v.report)?.[1] ?? null) : null
  const parts: string[] = []
  if (gateOk) parts.push('Gate passed')
  else if (gateFail) parts.push('Gate failed')
  else parts.push('Gate not run')
  if (verdict) parts.push(`Verifier ${verdict.toUpperCase()}`)
  else if (v) parts.push('Verifier has no verdict')
  else parts.push('Verifier not run')
  return { text: parts.join(' · '), allPass: gateOk && verdict === 'PASS' }
}

const key = 'orc.readyBandSeen'
function seen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as string[]
  } catch {
    return []
  }
}
export function readyBandSeen(id: string): boolean {
  return seen().includes(id)
}
export function markReadyBandSeen(id: string): void {
  if (readyBandSeen(id)) return
  try {
    localStorage.setItem(key, JSON.stringify([...seen(), id].slice(-200)))
  } catch {
    /* storage unavailable: the band just may show again */
  }
}
