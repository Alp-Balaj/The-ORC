/** Read-only missions and Verifier-verdict helpers. Pure (no node:fs / electron), so main AND the
 *  renderer can import it. Path checks use node:path in main only (see src/main/read-only.ts). */

export const DefaultReportPath = 'docs/audit/'

/** Obvious "do not change code" phrases in a brief. */
const ReadOnlyPhrases: RegExp[] = [
  /\banalysis[- ]only\b/i,
  /\bonly (?:an? )?(?:analy[sz]e|analysis|audit|review|investigat\w+)\b/i,
  /\baudit[- ]only\b/i,
  /\bresearch[- ]only\b/i,
  /\bread[- ]only\b/i,
  /\bno (?:code |source |file |repo(?:sitory)? )?(?:changes|edits|modifications)\b/i,
  /\bwithout (?:making |any )?(?:code )?(?:changes|edits|modifications)\b/i,
  /\b(?:do not|don'?t|must not|never) (?:change|modify|edit|touch|write|alter) (?:any |the )?(?:code|files?|source|repo(?:sitory)?)\b/i,
  /\bdo not implement\b/i,
  /\bdon'?t implement\b/i,
  /\bno implementation\b/i,
  /\bnot? (?:to )?(?:implement|write) (?:any )?code\b/i,
  /\bno migrations?\b/i
]

/** The matched phrase when `brief` obviously asks for analysis only, else null. */
export function detectReadOnlyBrief(brief: string | null | undefined): string | null {
  const text = brief ?? ''
  for (const re of ReadOnlyPhrases) {
    const m = re.exec(text)
    if (m) return m[0]
  }
  return null
}

/** Report folder normalised: forward slashes, no leading ./ or /, one trailing slash. */
export function normalizeReportPath(p: string | null | undefined): string {
  const t = (p ?? '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '').replace(/\/+/g, '/')
  if (!t || t === '.' || t.split('/').includes('..')) return DefaultReportPath
  return t.endsWith('/') ? t : `${t}/`
}

/** Best-effort: a worker task that asks for code to be written/changed (refused in read-only missions). */
export function taskImpliesWriting(task: string): string | null {
  const m = /\b(implement|refactor|migrat(?:e|ion)s?|add (?:a |an |the )?(?:feature|endpoint|column|table|field|migration)|fix (?:the )?bug|modify (?:the )?(?:code|source)|change (?:the )?code|delete (?:the )?files?|create (?:a |the )?(?:migration|endpoint|component|class)|dotnet ef (?:migrations|database))\b/i.exec(task)
  return m ? m[0] : null
}

/** Verdict word from a Verifier report ("VERDICT: FAIL" → "FAIL"), or null. */
export function verdictOf(report: string | null | undefined): string | null {
  return /VERDICT:\s*(\w+)/.exec(report ?? '')?.[1]?.toUpperCase() ?? null
}

/** Bullets of the report's "PROBLEMS:" block (up to "OUTSIDE THE BRIEF:" or the end); [] for "none". */
export function parseProblems(report: string | null | undefined): string[] {
  const m = /PROBLEMS:\s*([\s\S]*?)(?=\n\s*OUTSIDE THE BRIEF:|\n\s*[A-Z][A-Z ]{5,}:|$)/.exec(report ?? '')
  if (!m) return []
  const body = m[1].trim()
  if (!body || /^none\.?$/i.test(body)) return []
  const lines = body.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean)
  return lines.length === 1 && /^none\.?$/i.test(lines[0]) ? [] : lines
}

/** What the human gives to override a FAIL verdict: a non-empty reason is mandatory. */
export interface VerifierOverride {
  override: true
  reason: string
}

export function validOverride(o: unknown): o is VerifierOverride {
  return !!o && typeof o === 'object' && (o as VerifierOverride).override === true && typeof (o as VerifierOverride).reason === 'string' && (o as VerifierOverride).reason.trim().length > 0
}
