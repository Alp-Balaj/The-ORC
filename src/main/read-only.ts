import path from 'node:path'
import { normalizeReportPath } from '../shared/read-only.ts'

/** Static permissions.deny for every session of a read-only mission. Deny beats allow, so Edit/Write
 *  can NOT be listed here (the report folder must stay writable): the PreToolUse hook enforces those
 *  (see checkReadOnlyTool). These patterns cover the clearly dangerous shell writes. */
export const ReadOnlyDenyRules = [
  'Bash(rm *)',
  'Bash(rmdir *)',
  'Bash(mv *)',
  'Bash(cp *)',
  'Bash(sed -i*)',
  'Bash(sed * -i*)',
  'Bash(perl -i*)',
  'Bash(perl -pi*)',
  'Bash(truncate *)',
  'Bash(patch *)',
  'Bash(chmod *)',
  'Bash(git apply*)',
  'Bash(git stash*)',
  'Bash(git add*)',
  'Bash(dotnet ef migrations*)',
  'Bash(dotnet ef database*)',
  'Bash(dotnet ef*)',
  'Bash(npx prisma migrate*)',
  'Bash(prisma migrate*)',
  'Bash(alembic*)',
  'PowerShell(Remove-Item*)',
  'PowerShell(Move-Item*)',
  'PowerShell(Copy-Item*)',
  'PowerShell(Set-Content*)',
  'PowerShell(Add-Content*)',
  'PowerShell(Out-File*)',
  'PowerShell(New-Item*)',
  'PowerShell(Rename-Item*)'
]

const FileTools = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** True when `target` (absolute, or relative to `cwd`) is inside `<cwd>/<reportPath>`. */
export function insideReportPath(target: string, cwd: string, reportPath: string): boolean {
  if (!target || /^(\/dev\/null|nul|\$null)$/i.test(target)) return true
  const root = path.resolve(cwd, normalizeReportPath(reportPath))
  const rel = path.relative(root, path.resolve(cwd, target.replace(/^["']|["']$/g, '')))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** Shell write patterns not covered by the static rules: redirects and tee, which the report folder may use. */
function shellTargets(cmd: string): string[] {
  const out: string[] = []
  for (const m of cmd.matchAll(/(?:^|[^<>&\d])(?:\d)?>>?\s*(?!&)("[^"]+"|'[^']+'|[^\s;|&)]+)/g)) out.push(m[1])
  for (const m of cmd.matchAll(/\btee\b((?:\s+-[a-z]+)*)\s+("[^"]+"|'[^']+'|[^\s;|&)]+)/g)) out.push(m[2])
  return out
}

/** Destructive shell commands the hook refuses outright (belt and braces for compound commands). */
const ShellWriters = /(?:^|[;&|(`\n]\s*|&&\s*|\|\|\s*|\$\(\s*)(?:rm|rmdir|mv|cp|touch|mkdir|ln|truncate|patch|dd|install|chmod|chown|sed\s+-[a-z]*i|perl\s+-[a-z]*i|git\s+(?:apply|am|stash|add|rm|mv)|dotnet\s+ef|Remove-Item|Move-Item|Copy-Item|Set-Content|Add-Content|Out-File|New-Item|Rename-Item)\b/

/** Hook decision for one tool call in a read-only mission: a denial reason, or null to allow. */
export function checkReadOnlyTool(tool: string | undefined, input: Record<string, unknown> | undefined, cwd: string, reportPath: string): string | null {
  if (!tool) return null
  const report = normalizeReportPath(reportPath)
  const why = (what: string): string => `This mission is READ-ONLY (set by the human): ${what}. Only files under "${report}" may be written (your report goes there). Do not try to work around this; if the task needs code changes, tell the human (ask_human). Only the human can switch the mission to implementation.`
  if (FileTools.has(tool)) {
    const file = [input?.file_path, input?.notebook_path, input?.path].find((v): v is string => typeof v === 'string')
    if (!file) return why(`${tool} without a file path`)
    return insideReportPath(file, cwd, report) ? null : why(`${tool} on ${file} is outside the report folder`)
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = typeof input?.command === 'string' ? input.command : ''
    if (ShellWriters.test(cmd)) return why('that shell command writes or deletes files')
    const bad = shellTargets(cmd).find((t) => !insideReportPath(t, cwd, report))
    if (bad) return why(`shell output to ${bad} is outside the report folder`)
  }
  return null
}

/** PreToolUse reply that denies the call (exit 0 + JSON, which the app's hook command prints). */
export function denyReply(reason: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })
}
