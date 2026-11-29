import { useEffect, useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { shortcutHint } from '../lib/shortcuts'
import { getThemePref, onThemeChange, setThemePref, type ThemePref } from '../lib/theme'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { ButtonGroup } from './ui/button-group'

const options: { pref: ThemePref; label: string; Icon: typeof Sun }[] = [
  { pref: 'light', label: 'Light theme', Icon: Sun },
  { pref: 'dark', label: 'Dark theme', Icon: Moon },
  { pref: 'system', label: 'Match system', Icon: Monitor },
]

export function ThemeToggle({ className }: { className?: string }): React.JSX.Element {
  const [pref, setPref] = useState<ThemePref>(getThemePref)
  useEffect(() => onThemeChange((_resolved, p) => setPref(p)), [])

  const choose = (p: ThemePref): void => {
    setThemePref(p)
    setPref(p)
  }

  // Radio group: arrows (and Home/End) move and select; only the selected option is in the tab order.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const i = options.findIndex((o) => o.pref === pref)
    let next: number | null = null
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % options.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + options.length) % options.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    if (next === null) return
    e.preventDefault()
    choose(options[next].pref)
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <ButtonGroup role="radiogroup" aria-label="Theme" className={className} data-testid="theme-toggle" onKeyDown={onKeyDown}>
      {options.map(({ pref: p, label, Icon }) => {
        const selected = pref === p
        return (
          <Button
            key={p}
            role="radio"
            variant="ghost"
            size="icon-sm"
            className={cn('cursor-pointer', selected && 'bg-selected text-foreground')}
            title={`${label} (cycle: ${shortcutHint('toggleTheme')})`}
            aria-label={label}
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => choose(p)}
          >
            <Icon aria-hidden />
          </Button>
        )
      })}
    </ButtonGroup>
  )
}
