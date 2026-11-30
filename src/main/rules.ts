import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RuleSuggestionView, RulesView } from '../shared/types.ts'
import { renameOver } from './rename-over.ts'

/** The global rules file: one line per rule, read by every Claude session through CLAUDE.md
 *  imports. Claude coordinators only suggest changes; a human accepts them here. */

export const RuleMax = 10
export const RuleTextMax = 200
const RuleSeed = "Always tell me what you're waiting on and whether you're done."
const Header = [
  '# The ORC global rules',
  '',
  'These rules apply to every Claude Code session The ORC starts. The brief you were given overrides these rules.',
  ''
]

export type ConfigLink = RulesView['configLinks'][number]
export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string }

/** A suggestion as stored. `missionId` stays internal: the view shows the mission's name. */
export interface Pending {
  id: string
  op: 'add' | 'replace' | 'drop'
  line?: number
  text?: string
  why?: string
  mission?: string
  missionId?: string
  createdAt: number
}

export interface SuggestInput {
  op: unknown
  line?: unknown
  text?: unknown
  why?: unknown
  mission?: string
  missionId?: string
}

/** Outcome of a decision, for the coordinator that made the suggestion. */
export type Decided = (outcome: 'accepted' | 'dismissed', summary: string, missionId: string | undefined) => void

const RuleLine = /^- (.*)$/

/** One line of text, trimmed, no bullet marker. Empty or over-long text is refused, not cut. */
export function cleanText(raw: unknown): Result<{ text: string }> {
  if (typeof raw !== 'string') return { ok: false, error: 'the rule text is missing' }
  const text = raw.replace(/\s+/g, ' ').replace(/^-\s+/, '').trim()
  if (!text) return { ok: false, error: 'the rule text is empty' }
  if (text.length > RuleTextMax) return { ok: false, error: `the rule is ${text.length} characters; the limit is ${RuleTextMax}. Shorten it to one line.` }
  return { ok: true, text }
}

function checkLine(rules: string[], line: unknown): Result<{ line: number }> {
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > rules.length) {
    return { ok: false, error: `line ${String(line)} does not exist (the file has ${rules.length} rule${rules.length === 1 ? '' : 's'})` }
  }
  return { ok: true, line }
}

const fullError = `the rules file is full (${RuleMax}/${RuleMax}). Do not add a rule: propose a replace that merges it into an existing line, or a drop of a line that is no longer needed.`

/** Applies one suggestion to a copy of the rules. Re-checks everything: the file may have changed since the suggestion. */
function applyOp(rules: string[], p: Pending): Result<{ rules: string[] }> {
  if (p.op === 'add') {
    if (rules.length >= RuleMax) return { ok: false, error: fullError }
    const t = cleanText(p.text)
    return t.ok ? { ok: true, rules: [...rules, t.text] } : t
  }
  const l = checkLine(rules, p.line)
  if (!l.ok) return { ok: false, error: `${l.error}; the file changed since this was suggested. Dismiss it or suggest again.` }
  if (p.op === 'drop') return { ok: true, rules: rules.filter((_, i) => i !== l.line - 1) }
  const t = cleanText(p.text)
  if (!t.ok) return t
  const next = [...rules]
  next[l.line - 1] = t.text
  return { ok: true, rules: next }
}

/** Short human description of a suggestion, quoting the line it changes. */
function summarize(p: Pending, rules: string[]): string {
  if (p.op === 'add') return `add "${p.text}"`
  const old = rules[(p.line ?? 0) - 1] ?? '?'
  return p.op === 'drop' ? `drop line ${p.line} ("${old}")` : `replace line ${p.line} ("${old}") with "${p.text}"`
}

function writeAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, content)
  renameOver(tmp, file)
}

/** Rule lines from the file: the `- ` bullets. The header and anything else is not a rule. */
export function parseRules(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = RuleLine.exec(line)
    if (m?.[1]?.trim()) out.push(m[1].trim())
  }
  return out
}

export function rulesFileText(rules: string[]): string {
  return [...Header, ...rules.map((r) => `- ${r}`)].join('\n') + '\n'
}

export class RuleStore {
  readonly file: string
  private readonly pendingFile: string
  private rules: string[] = []
  private pending: Pending[] = []
  /** Set when the file could not be read: writes are refused so the user's text is not overwritten. */
  private broken: string | null = null
  onChange: () => void = () => {}
  onDecided: Decided = () => {}

  /** `file` is the rules.md path; the pending suggestions live next to it in rules-pending.json. */
  constructor(file: string) {
    this.file = file
    this.pendingFile = path.join(path.dirname(file), 'rules-pending.json')
  }

  init(): void {
    let text: string | null = null
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.broken = `could not read ${this.file}`
        console.error('rules: could not read the rules file; it stays unchanged:', err)
      }
    }
    if (this.broken) return
    if (text === null) {
      this.rules = [RuleSeed]
      this.saveRules()
    } else {
      this.rules = parseRules(text)
      if (this.rules.length > RuleMax) {
        console.warn(`rules: ${this.file} has ${this.rules.length} rules; keeping the first ${RuleMax}`)
        this.rules = this.rules.slice(0, RuleMax)
      }
    }
    try {
      const p: unknown = JSON.parse(fs.readFileSync(this.pendingFile, 'utf8'))
      this.pending = Array.isArray(p) ? (p as Pending[]).filter((x) => x && typeof x.id === 'string' && typeof x.op === 'string') : []
    } catch {
      this.pending = []
    }
  }

  view(): Omit<RulesView, 'configLinks'> {
    return {
      path: this.file,
      max: RuleMax,
      rules: [...this.rules],
      pending: this.pending.map((p) => this.viewOf(p))
    }
  }

  private viewOf(p: Pending): RuleSuggestionView {
    const v: RuleSuggestionView = { id: p.id, op: p.op, createdAt: p.createdAt }
    if (p.line !== undefined) v.line = p.line
    if (p.op !== 'add' && p.line !== undefined) v.currentText = this.rules[p.line - 1]
    if (p.text !== undefined) v.text = p.text
    if (p.why) v.why = p.why
    if (p.mission) v.mission = p.mission
    return v
  }

  /** Records a suggestion. Nothing is written to rules.md until accept(). */
  suggest(input: SuggestInput): Result<{ id: string }> {
    if (this.broken) return { ok: false, error: this.broken }
    const op = input.op
    if (op !== 'add' && op !== 'replace' && op !== 'drop') return { ok: false, error: 'op must be add, replace or drop' }
    if (op === 'add' && this.rules.length >= RuleMax) return { ok: false, error: fullError }
    let text: string | undefined
    if (op !== 'drop') {
      const t = cleanText(input.text)
      if (!t.ok) return t
      text = t.text
    }
    let line: number | undefined
    if (op !== 'add') {
      const l = checkLine(this.rules, input.line)
      if (!l.ok) return l
      line = l.line
    }
    const why = typeof input.why === 'string' ? input.why.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
    const p: Pending = { id: randomUUID(), op, line, text, why: why || undefined, mission: input.mission, missionId: input.missionId, createdAt: Date.now() }
    this.pending.push(p)
    this.savePending()
    this.onChange()
    return { ok: true, id: p.id }
  }

  accept(id: string): Result {
    const p = this.pending.find((x) => x.id === id)
    if (!p) return { ok: false, error: 'this suggestion is no longer pending' }
    if (this.broken) return { ok: false, error: this.broken }
    const summary = summarize(p, this.rules)
    const next = applyOp(this.rules, p)
    if (!next.ok) return next
    if (!this.commit(next.rules)) return { ok: false, error: `could not write ${this.file}` }
    this.pending = this.pending.filter((x) => x.id !== id)
    this.savePending()
    this.onChange()
    this.onDecided('accepted', summary, p.missionId)
    return { ok: true }
  }

  dismiss(id: string): void {
    const p = this.pending.find((x) => x.id === id)
    if (!p) return
    this.pending = this.pending.filter((x) => x.id !== id)
    this.savePending()
    this.onChange()
    this.onDecided('dismissed', summarize(p, this.rules), p.missionId)
  }

  editLine(line: number, text: string): Result {
    const l = checkLine(this.rules, line)
    if (!l.ok) return l
    const t = cleanText(text)
    if (!t.ok) return t
    const next = [...this.rules]
    next[l.line - 1] = t.text
    return this.commitOrError(next)
  }

  deleteLine(line: number): Result {
    const l = checkLine(this.rules, line)
    if (!l.ok) return l
    return this.commitOrError(this.rules.filter((_, i) => i !== l.line - 1))
  }

  private commitOrError(next: string[]): Result {
    if (this.broken) return { ok: false, error: this.broken }
    if (next.length > RuleMax) return { ok: false, error: fullError }
    if (!this.commit(next)) return { ok: false, error: `could not write ${this.file}` }
    this.onChange()
    return { ok: true }
  }

  /** Writes the rules file, then keeps the new list. False when the disk write failed. */
  private commit(next: string[]): boolean {
    const capped = next.slice(0, RuleMax)
    try {
      writeAtomic(this.file, rulesFileText(capped))
    } catch (err) {
      console.error('rules: write failed:', err)
      return false
    }
    this.rules = capped
    return true
  }

  private saveRules(): void {
    try {
      writeAtomic(this.file, rulesFileText(this.rules))
    } catch (err) {
      console.error('rules: could not create the rules file:', err)
    }
  }

  private savePending(): void {
    try {
      writeAtomic(this.pendingFile, JSON.stringify(this.pending, null, 2))
    } catch (err) {
      console.error('rules: could not save pending suggestions:', err)
    }
  }
}

/** The CLAUDE.md files that should import the rules file: one per Claude account. */
export function configLinks(file: string, accounts: { name: string; configDir: string | null }[]): ConfigLink[] {
  const home = path.join(os.homedir(), '.claude')
  return accounts.map((a) => ({ label: a.name, configDir: a.configDir ?? home, importLine: `@${file}` }))
}

export function rememberPrompt(text: string, rules: string[]): string {
  return [
    `[The ORC] The human asks you to remember this as a global rule: "${text}".`,
    'Turn it into ONE concise line and propose it with mcp__orc__suggest_rule (op add).',
    rulesList(rules),
    `The rules file holds at most ${RuleMax} lines: when it is full, propose a replace that merges this into an existing line, or a drop.`,
    'The human accepts or dismisses the suggestion; you get a [The ORC] message then. Never assume it is saved until then.'
  ].join(' ')
}

export function proposeEditsPrompt(rules: string[], records: string[], n: number): string {
  const read = records.length
    ? `Read the last ${records.length} mission record${records.length === 1 ? '' : 's'} (newest first; the records folder is readable): ${records.map((r) => `"${r}"`).join(', ')}. Start with each record's "## Corrections" section (what the human corrected, curated by the coordinator): repeated corrections are the best rule candidates.`
    : `There are no earlier mission records yet (asked for the last ${n}).`
  return [
    '[The ORC] The human asks you to review recent mission records and propose global rule edits.',
    read,
    'Propose only edits that would clearly help every future session, with mcp__orc__suggest_rule (add, replace or drop), at most three, and skip anything the current rules already cover.',
    rulesList(rules),
    `The rules file holds at most ${RuleMax} lines: when it is full, propose merges or drops.`,
    'The human curates, so do not spam. Never assume a rule is saved until The ORC messages you the decision.'
  ].join(' ')
}

function rulesList(rules: string[]): string {
  return rules.length
    ? `Current rules, by line number: ${rules.map((r, i) => `${i + 1}. ${r}`).join(' ')}.`
    : 'The rules file is currently empty.'
}
