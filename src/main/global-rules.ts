import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const MAX_BYTES = 16 * 1024
let warned = false

function warnOnce(msg: string): void {
  if (warned) return
  warned = true
  console.warn(`[global-rules] ${msg}`)
}

function real(p: string): string | null {
  try {
    return fs.realpathSync(p)
  } catch {
    return null
  }
}

/** The owner's ~/.claude/CLAUDE.md, for sessions whose config dir is not the default one.
 *  Null when there is nothing to add (Default account, same file already loaded, missing file). */
export function globalRulesFor(configDir: string | null): string | null {
  if (!configDir) return null // Default account loads ~/.claude/CLAUDE.md itself
  const src = path.join(os.homedir(), '.claude', 'CLAUDE.md')
  const srcReal = real(src)
  if (!srcReal) {
    warnOnce(`${src} not found; not injecting`)
    return null
  }
  if (real(path.join(configDir, 'CLAUDE.md')) === srcReal) return null // Claude Code loads it there
  try {
    const buf = fs.readFileSync(srcReal)
    if (!buf.length) return null
    const truncated = buf.length > MAX_BYTES
    const text = buf.subarray(0, MAX_BYTES).toString('utf8') + (truncated ? `\n\n[truncated at ${MAX_BYTES / 1024} KB]` : '')
    return `# Owner's global rules (from ~/.claude/CLAUDE.md)\n\n${text}`
  } catch (e) {
    warnOnce(`cannot read ${src}: ${String(e)}`)
    return null
  }
}

/** `systemPrompt` with the owner's global rules appended when the account needs them. */
export function withGlobalRules(systemPrompt: string, configDir: string | null): string {
  const rules = globalRulesFor(configDir)
  return rules ? `${systemPrompt}\n\n${rules}` : systemPrompt
}
