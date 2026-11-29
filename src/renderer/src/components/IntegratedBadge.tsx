import { createContext, useContext } from 'react'
import { GitMerge } from 'lucide-react'
import type { MissionView } from '../../../shared/types'
import { cn } from '../lib/utils'

/** A mission's place on the ORC branch: its integrated sha, and whether it changed since. */
export interface IntegratedState { sha: string; changed: boolean }

/** null = not integrated (or already merged to main: such a mission is cleared from the list). */
export function integratedState(m: Pick<MissionView, 'integrated' | 'integrationCommit' | 'mergedToMain'>): IntegratedState | null {
  if (!m.integrated || m.mergedToMain) return null
  return { sha: m.integrated.commit.slice(0, 7), changed: m.integrated.integrationCommit !== m.integrationCommit }
}

/** Tree nodes are keyed by agent name; the coordinator node of an integrated mission has an entry. */
export const IntegratedByCoordinator = createContext<Record<string, IntegratedState>>({})
export const useIntegratedFor = (agentName: string): IntegratedState | null => useContext(IntegratedByCoordinator)[agentName] ?? null

/** One small glyph for both the sidebar and the tree: solid = on the ORC branch, dimmed with a dot = changed since. */
export function IntegratedBadge({ state, className }: { state: IntegratedState; className?: string }): React.JSX.Element {
  const title = state.changed ? `Integrated at ${state.sha}; changed since` : `Integrated into the ORC branch at ${state.sha}`
  return (
    <span
      className={cn('relative inline-flex shrink-0', state.changed ? 'text-muted-foreground' : 'text-primary', className)}
      title={title}
      aria-label={title}
      role="img"
      data-testid="integrated-badge"
      data-integrated={state.changed ? 'changed' : 'yes'}
    >
      <GitMerge className={cn('size-3', state.changed && 'opacity-60')} />
      {state.changed && <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-waiting ring-1 ring-card" />}
    </span>
  )
}
