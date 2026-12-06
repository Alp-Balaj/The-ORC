import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties } from 'react'
import { computeIdentities, repoName, RepoColors, type RepoColor, type RepoIdentity } from '../../../shared/repo-identity'
import type { SpaceView } from '../../../shared/types'
import { cn } from '../lib/utils'

/** Identities of every repo on screen: spaces first (same order as the main process, so the
 *  colors agree with notifications), then repos that only have missions. */
export function useIdentities(spaces: SpaceView[], extraRoots: string[]): Map<string, RepoIdentity> {
  return useMemo(() => {
    const known = new Set(spaces.map((s) => s.root))
    const items = [...spaces, ...extraRoots.filter((r) => !known.has(r)).map((root) => ({ root, colorOverride: null, initialsOverride: null }))]
    return computeIdentities(items)
  }, [spaces, extraRoots.join('\n')]) // eslint-disable-line react-hooks/exhaustive-deps
}

const Ctx = createContext<Map<string, RepoIdentity>>(new Map())
export const IdentityProvider = Ctx.Provider
export const useIdentity = (root: string | null | undefined): RepoIdentity | null => useContext(Ctx).get(root ?? '') ?? null

/** CSS variables `--repo` / `--repo-fg` for a repo's color; children use `bg-[var(--repo)]` etc. */
export const repoVars = (color: RepoColor): CSSProperties => ({ ['--repo']: `var(--repo-${color})`, ['--repo-fg']: `var(--repo-${color}-fg)` }) as CSSProperties

/** Two-letter monogram on the repo color. */
export function RepoMonogram({ identity, className }: { identity: RepoIdentity; className?: string }): React.JSX.Element {
  return (
    <span
      style={repoVars(identity.color)}
      className={cn('grid size-5 shrink-0 place-items-center rounded-[5px] bg-[var(--repo)] text-[10px] font-bold leading-none tracking-tight text-[var(--repo-fg)]', className)}
      aria-hidden
      data-testid="repo-monogram"
      data-color={identity.color}
    >
      {identity.initials}
    </span>
  )
}

/** Small dot in the repo color, for session rows. */
export function RepoDot({ root, className }: { root: string; className?: string }): React.JSX.Element | null {
  const id = useIdentity(root)
  if (!id) return null
  return <span style={repoVars(id.color)} className={cn('size-1.5 shrink-0 rounded-full bg-[var(--repo)]', className)} title={id.name} data-testid="repo-dot" data-color={id.color} />
}

/** Repo name pill for the terminal header. Truncates; the full name is the tooltip. */
export function RepoBadge({ identity }: { identity: RepoIdentity }): React.JSX.Element {
  return (
    <span
      style={repoVars(identity.color)}
      title={identity.name}
      data-testid="repo-badge"
      data-color={identity.color}
      className="inline-flex h-[18px] max-w-[9rem] shrink-0 items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--repo)_45%,transparent)] bg-[color-mix(in_srgb,var(--repo)_14%,transparent)] px-1.5 text-[11px] font-medium leading-none text-foreground"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-[var(--repo)]" />
      <span className="min-w-0 truncate">{identity.name}</span>
    </span>
  )
}

/** Palette swatches; the chosen one is ringed. `value` null: automatic (the derived color is ringed dashed). */
export function RepoColorPicker({ value, auto, onChange }: { value: RepoColor | null; auto: RepoColor; onChange: (c: RepoColor) => void }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Repo color" data-testid="repo-color-picker">
      {RepoColors.map((c) => {
        const on = (value ?? auto) === c
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c + (value === null && auto === c ? ' (automatic)' : '')}
            title={c + (value === null && auto === c ? ' (automatic)' : '')}
            data-testid={`repo-color-${c}`}
            onClick={() => onChange(c)}
            style={repoVars(c)}
            className={cn(
              'size-6 cursor-pointer rounded-full bg-[var(--repo)] outline-offset-2 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-ring',
              on && 'outline outline-2 outline-foreground',
              on && value === null && 'outline-dashed'
            )}
          />
        )
      })}
    </div>
  )
}

export { repoName }
