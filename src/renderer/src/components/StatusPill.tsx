import type { HumanStatus } from '../../../shared/comms'
import { cn } from '../lib/utils'

const tone: Record<HumanStatus['state'], string> = {
  waiting: 'border-needs/40 bg-needs/10 text-needs',
  running: 'border-working/40 bg-working/10 text-working',
  done: 'border-done/40 bg-done/10 text-done',
  stopped: 'border-border bg-muted text-muted-foreground'
}

const short: Record<HumanStatus['state'], string> = {
  waiting: 'Waiting on you',
  running: 'Running',
  done: 'Done',
  stopped: 'Stopped'
}

/** One compact status pill: the owner's view of an agent or mission. `short` drops the reason (for dense rows). */
export function StatusPill({ status, short: compact = false, tree = false, className }: { status: HumanStatus; short?: boolean; tree?: boolean; className?: string }): React.JSX.Element {
  return (
    <span
      title={status.label}
      data-testid="status-pill"
      data-state={status.state}
      className={cn('inline-flex min-w-0 max-w-full items-center rounded-full border px-1.5 font-medium', tree ? 'h-[14px] text-[10px] leading-[12px]' : 'py-px text-[10.5px] leading-4', tone[status.state], className)}
    >
      <span className="min-w-0 truncate">{compact ? short[status.state] : status.label}</span>
    </span>
  )
}
