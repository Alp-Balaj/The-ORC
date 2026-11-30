import { useEffect, useId, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

export interface HeaderOverflowItem {
  testId: string
  label: string
  icon?: React.ReactNode
  title?: string
  disabled?: boolean
  destructive?: boolean
  active?: boolean
  onSelect: () => void
}

/** A ghost `…` button that opens a popover of secondary header actions. Closes after an item is chosen. */
export function HeaderOverflowMenu({ items, label = 'More mission actions', testId = 'mission-menu' }: { items: HeaderOverflowItem[]; label?: string; testId?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault() // keeps App's Escape-leaves-screen handler from also firing
      e.stopPropagation()
      setOpen(false)
      root.current?.querySelector<HTMLElement>(`[data-testid=${testId}]`)?.focus()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, testId])

  return (
    <div ref={root} className="relative shrink-0">
      <Button
        size="icon-sm"
        variant="ghost"
        className={cn('text-muted-foreground', open && 'bg-selected text-foreground')}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal />
      </Button>
      {open && (
        <div id={id} role="menu" aria-label={label} className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-lg border bg-card py-1 text-card-foreground shadow-lg">
          {items.map((item) => (
            <div key={item.testId} className="px-1">
              <Button
                variant={item.destructive ? 'ghost-destructive' : 'ghost'}
                size="sm"
                role="menuitem"
                className={cn('w-full justify-start text-sm', item.active && 'bg-selected text-foreground', !item.destructive && 'text-muted-foreground')}
                disabled={item.disabled}
                title={item.title}
                data-testid={item.testId}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
              >
                {item.icon}
                {item.label}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
