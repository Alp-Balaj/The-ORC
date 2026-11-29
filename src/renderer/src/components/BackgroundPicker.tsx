import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { BACKGROUNDS, getBackground, onBackgroundChange, setBackground } from '../lib/background'
import { getResolvedTheme } from '../lib/theme'
import { cn } from '../lib/utils'

/** Palettes for the current light/dark mode, as two-tone swatches (page background over raised surface). */
export function BackgroundPicker({ className }: { className?: string }): React.JSX.Element {
  const [, bump] = useState(0)
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  useEffect(() => onBackgroundChange(() => bump((n) => n + 1)), [])
  const mode = getResolvedTheme()
  const current = getBackground(mode)
  const light = mode === 'light'
  const options = BACKGROUNDS.filter((b) => b.mode === mode)

  // Radio group: arrows (and Home/End) move and select; only the selected swatch is in the tab order.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const i = options.findIndex((o) => o.id === current)
    let next: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % options.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + options.length) % options.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    if (next === null) return
    e.preventDefault()
    const id = options[next].id
    setBackground(id)
    refs.current[id]?.focus()
  }

  return (
    <div role="radiogroup" aria-label="Background" className={cn('flex items-center gap-1.5', className)} data-testid="background-picker" onKeyDown={onKeyDown}>
      {options.map(({ id, label, bg, card }) => {
        const selected = current === id
        return (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el
            }}
            type="button"
            role="radio"
            title={`${label} background`}
            aria-label={`${label} background`}
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-testid={`background-${id}`}
            onClick={() => setBackground(id)}
            className={cn(
              'relative size-5 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border-strong outline-none transition-shadow',
              'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ring',
              selected ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : 'hover:ring-2 hover:ring-foreground/30 hover:ring-offset-2 hover:ring-offset-card'
            )}
            style={{ backgroundColor: bg }}
          >
            <span className="absolute inset-x-0.5 bottom-0.5 h-2 rounded-sm" style={{ backgroundColor: card }} />
            {selected && <Check className={cn('absolute inset-0 m-auto size-2.5', light ? 'text-black/70' : 'text-white/90')} strokeWidth={3.5} aria-hidden />}
          </button>
        )
      })}
    </div>
  )
}
