import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type { MainConfirmRequest, MainToolSettings, MissionView } from '../shared/types.ts'
import type { VerifierOverride } from '../shared/read-only.ts'
import { renameOver } from './rename-over.ts'

/** Confirmations the main session's tools (merge_to_main, push) wait on. The oldest pending request
 *  is what the renderer shows; answer(id, ok) resolves the tool call that asked. */
export class MainConfirms {
  private queue: { req: MainConfirmRequest; resolve: (r: { ok: boolean; override?: VerifierOverride }) => void }[] = []
  private readonly emit: (r: MainConfirmRequest | null) => void

  constructor(emit: (r: MainConfirmRequest | null) => void) {
    this.emit = emit
  }

  requestConfirm(req: Omit<MainConfirmRequest, 'id'>): Promise<boolean> {
    return this.requestOverridable(req).then((r) => r.ok)
  }

  /** Like requestConfirm, plus the human's FAIL-verdict override (reason) when the request carried a blocking verifier block. */
  requestOverridable(req: Omit<MainConfirmRequest, 'id'>): Promise<{ ok: boolean; override?: VerifierOverride }> {
    return new Promise((resolve) => {
      this.queue.push({ req: { ...req, id: randomUUID() }, resolve })
      this.publish()
    })
  }

  answer(id: string, ok: boolean, override?: VerifierOverride): void {
    const i = this.queue.findIndex((p) => p.req.id === id)
    if (i < 0) return
    const [done] = this.queue.splice(i, 1)
    done.resolve({ ok, override })
    this.publish()
  }

  private publish(): void {
    this.emit(this.queue[0]?.req ?? null)
  }
}

const DefaultMainToolSettings: MainToolSettings = { skipMergeConfirm: false, skipPushConfirm: false }

/** Both opt-outs default to off (always confirm). A missing or unreadable file means the defaults. */
export function readMainToolSettings(file: string): MainToolSettings {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<MainToolSettings> | null
    return {
      skipMergeConfirm: parsed?.skipMergeConfirm === true,
      skipPushConfirm: parsed?.skipPushConfirm === true
    }
  } catch {
    return { ...DefaultMainToolSettings }
  }
}

export function writeMainToolSettings(file: string, s: MainToolSettings): MainToolSettings {
  const clean: MainToolSettings = { skipMergeConfirm: s.skipMergeConfirm === true, skipPushConfirm: s.skipPushConfirm === true }
  writeFileSync(`${file}.tmp`, JSON.stringify(clean))
  renameOver(`${file}.tmp`, file)
  return clean
}

/** Cross-mission status for the main sessions: what waits on the human, what runs, what is done.
 *  Self-contained on purpose: the swap point for the future communication package. */
export function missionsSummary(views: MissionView[]): string {
  const waiting: string[] = []
  const running: string[] = []
  const done: string[] = []
  for (const m of views) {
    const where = `${m.name} (${m.repoPath})`
    if (m.integrateError) waiting.push(`${where}: integration into the ORC branch failed: ${m.integrateError.message}`)
    if (m.split?.status === 'pending') waiting.push(`${where}: the split waits for the human's approval`)
    if (m.integrated && !m.mergedToMain) { const l = m.integrations[m.integrations.length - 1]; waiting.push(`${where}: on the ORC branch (${m.integrations.length} integration${m.integrations.length === 1 ? '' : 's'}, latest #${l?.n ?? 1} ${(l?.commit ?? m.integrated.commit).slice(0, 8)}), waiting for Merge to main; its sessions are idle but still open (stop_mission closes them)`) }
    if (m.mergedToMain) done.push(`${where}: merged to main`)
    else if (m.readyHold) running.push(`${where}: held (${m.readyHold.reason ?? 'more requests expected'})`)
    if (m.state === 'stopped' && !m.mergedToMain) done.push(`${where}: stopped`)
    for (const a of m.agents) {
      if (a.dismissed) continue
      const line = `${a.sessionName} (${where}): ${a.question ? `asks "${a.question}"` : a.activity || a.status}`
      if (a.status === 'needs-you' || a.question) waiting.push(line)
      else if (a.exitKind === 'crashed') waiting.push(`${a.sessionName} (${where}): crashed${a.exitCode != null ? ` (exit ${a.exitCode})` : ''}`)
      else if (a.merge === 'conflict') waiting.push(`${a.sessionName} (${where}): conflicts with merged work`)
      else if (a.status === 'working' || a.status === 'starting') running.push(line)
      else if (a.status === 'exited') continue
      else if (a.role === 'coordinator' || !a.doneSummary) running.push(line)
      else done.push(line)
    }
  }
  const section = (title: string, lines: string[]): string => [title, ...(lines.length ? lines.map((l) => `- ${l}`) : ['- (none)'])].join('\n')
  if (!views.length) return 'No missions yet.'
  return [section('WAITING ON YOU', waiting), section('RUNNING', running), section('DONE', done)].join('\n\n')
}

/** One plain word for where a mission is in its life. */
export function lifecycleOf(m: MissionView): string {
  if (m.mergedToMain) return m.state === 'stopped' ? 'finished: merged to main, sessions closed' : 'finished: merged to main (sessions closing)'
  if (m.state === 'stopped') return 'stopped: sessions closed, not resumed on launch'
  if (m.integrated) return 'integrated into the ORC branch, waiting for Merge to main: its sessions are idle but still open until then; stop_mission closes them without merging'
  return 'running'
}
