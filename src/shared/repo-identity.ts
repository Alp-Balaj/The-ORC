/** Repo identity: a color and a 2-letter monogram per repo. Derived from the repo path and name,
 *  unless the user set an override (stored on the space). Pure; shared by main (notifications)
 *  and the renderer. The color values per theme live in app.css as `--repo-<id>` / `--repo-<id>-fg`. */

export const RepoColors = ['ember', 'amber', 'lime', 'green', 'teal', 'cyan', 'blue', 'violet', 'orchid', 'rose', 'sand', 'slate'] as const
export type RepoColor = (typeof RepoColors)[number]

export const isRepoColor = (v: unknown): v is RepoColor => typeof v === 'string' && (RepoColors as readonly string[]).includes(v)

/** Saved initials: 1-2 letters or digits, uppercased; anything else is no override. */
export function cleanInitials(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = [...v.toUpperCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join('')
  return s || null
}

export interface RepoIdentity {
  color: RepoColor
  initials: string
  name: string
  /** True when the user changed the color / initials (false: derived). */
  colorSet: boolean
  initialsSet: boolean
}

export interface IdentityInput {
  root: string
  colorOverride?: string | null
  initialsOverride?: string | null
}

export const repoName = (root: string): string => root.split(/[\\/]/).filter(Boolean).pop() ?? root

/** FNV-1a, 32 bit. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (const c of s) {
    h ^= c.codePointAt(0)!
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Initials candidates for a name, best first: "The-ORC" -> TO, TC, TH, TE, TR, T1 ... */
export function initialsCandidates(name: string): string[] {
  const words = (name.match(/\p{Lu}?\p{Ll}+|\p{Lu}+(?!\p{Ll})|\p{N}+/gu) ?? []).map((w) => w.toUpperCase())
  const chars = [...words.join('')]
  const first = chars[0] ?? '?'
  const out: string[] = []
  if (words.length >= 2) {
    out.push(first + words[1][0])
    out.push(first + [...words[words.length - 1]].pop()!)
    out.push(words[0][0] + words[0][1])
  } else if (chars.length >= 2) out.push(first + chars[1])
  for (const c of chars.slice(1)) out.push(first + c)
  for (let d = 1; d <= 9; d++) out.push(first + d)
  out.push(first)
  return [...new Set(out.filter((s) => s.length >= 1))]
}

/** One identity per repo, in list order. Overrides claim their color/initials first; the rest take
 *  the hash-preferred palette slot, probing forward to the next free one (once all are used, slots
 *  repeat). Auto initials take the first unused candidate. Because of the probing, an auto color
 *  can change when an earlier repo is added or removed; an override never does. */
export function computeIdentities(items: IdentityInput[]): Map<string, RepoIdentity> {
  const out = new Map<string, RepoIdentity>()
  const usedColors = new Set<string>()
  const usedInitials = new Set<string>()
  const rows = items.map((it) => ({ it, name: repoName(it.root), color: isRepoColor(it.colorOverride) ? it.colorOverride : null, initials: cleanInitials(it.initialsOverride) }))
  for (const r of rows) {
    if (r.color) usedColors.add(r.color)
    if (r.initials) usedInitials.add(r.initials)
  }
  for (const r of rows) {
    const colorSet = r.color !== null
    const initialsSet = r.initials !== null
    let color = r.color
    if (!color) {
      const start = hash(r.it.root) % RepoColors.length
      let i = 0
      while (i < RepoColors.length && usedColors.has(RepoColors[(start + i) % RepoColors.length])) i++
      color = RepoColors[(start + (i === RepoColors.length ? 0 : i)) % RepoColors.length]
      usedColors.add(color)
    }
    let initials = r.initials
    if (!initials) {
      const cands = initialsCandidates(r.name)
      initials = cands.find((c) => !usedInitials.has(c)) ?? cands[0]
      usedInitials.add(initials)
    }
    out.set(r.it.root, { color, initials, name: r.name, colorSet, initialsSet })
  }
  return out
}
