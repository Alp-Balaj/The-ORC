import type { AgentView, MissionView } from './types.ts'

/** The one status the owner reads: waiting on you / running / done (+ why). Pure; shared by views. */
export type HumanState = 'waiting' | 'running' | 'done' | 'stopped'
export interface HumanStatus {
  state: HumanState
  /** Short reason, e.g. "question", "approval", "diff review", "merge conflict", "stuck: idle 12 min without reporting". */
  reason: string | null
  /** Label to show: "Waiting on you · question". */
  label: string
}

const mk = (state: HumanState, reason: string | null): HumanStatus => ({
  state,
  reason,
  label: state === 'waiting' ? `Waiting on you${reason ? ` · ${reason}` : ''}` : state === 'running' ? `Running${reason ? ` · ${reason}` : ''}` : state === 'done' ? `Done${reason ? ` · ${reason}` : ''}` : 'Stopped'
})

export function agentHumanStatus(a: AgentView): HumanStatus {
  if (a.status === 'exited') return mk(a.exitKind === 'crashed' ? 'waiting' : 'stopped', a.exitKind === 'crashed' ? 'crashed' : null)
  if (a.status === 'needs-you') return mk('waiting', a.question ? 'question' : 'approval')
  if (a.merge === 'conflict') return mk('running', 'resolving merge conflict')
  if (a.stuck) return mk('waiting', `stuck: ${a.stuck.reason}`)
  if (a.status === 'done') return mk('done', a.report?.needsFromHuman ? null : null)
  if (a.status === 'idle') return mk('running', 'idle')
  return mk('running', null)
}

export function missionHumanStatus(m: MissionView): HumanStatus {
  if (m.state === 'stopped') return mk('stopped', null)
  if (m.mergedToMain) return mk('done', 'merged to main')
  const list = m.agents.filter((a) => !a.dismissed)
  const waiting = list.map((a) => ({ a, s: agentHumanStatus(a) })).find((x) => x.s.state === 'waiting')
  if (waiting) return mk('waiting', `${waiting.a.name}: ${waiting.s.reason}`)
  if (m.review?.status === 'pending') return mk('waiting', 'diff review')
  if (m.integrateError) return mk('waiting', 'integration conflict')
  if (m.split?.status === 'pending') return mk('waiting', 'split approval')
  if (m.verifier?.status === 'done' && !m.integrated && !m.mergedToMain && list.length > 0 && list.every((a) => a.status === 'done' || a.status === 'exited')) return mk('waiting', 'review and integrate')
  if (m.integrated) return mk('waiting', 'merge to main')
  if (list.length > 0 && list.every((a) => a.role === 'coordinator' || a.status === 'done' || a.status === 'exited') && list.some((a) => a.role === 'worker')) return mk('done', 'all workers reported')
  return mk('running', null)
}

/** Everything that waits on the owner, across missions: for the top bar and "since you were away". */
export function waitingItems(missions: MissionView[]): { missionId: string; missionName: string; agent: string; terminalId: string; reason: string }[] {
  const out: { missionId: string; missionName: string; agent: string; terminalId: string; reason: string }[] = []
  for (const m of missions) {
    if (m.state !== 'running') continue
    for (const a of m.agents) {
      const s = agentHumanStatus(a)
      if (s.state === 'waiting' && !a.dismissed) out.push({ missionId: m.id, missionName: m.name, agent: a.name, terminalId: a.terminalId, reason: s.reason ?? '' })
    }
  }
  return out
}

/** Summary since `since` (epoch ms): finished (done/merge feed entries), still running, waiting. */
export function sinceAway(missions: MissionView[], since: number): { finished: string[]; running: number; waiting: ReturnType<typeof waitingItems> } {
  const finished: string[] = []
  let running = 0
  for (const m of missions) {
    for (const f of m.feed) if (f.at > since && (f.kind === 'done' || (f.kind === 'main' && f.status === 'ok'))) finished.push(`${m.name}: ${f.kind === 'done' ? `${f.from} reported done` : f.text}`)
    if (m.state === 'running') for (const a of m.agents) if (a.role !== 'merger' && agentHumanStatus(a).state === 'running') running++
  }
  return { finished, running, waiting: waitingItems(missions) }
}
