// Free: transcript token counts, queued notes to the coordinator, and mission name/stop rules,
// with fake sessions and fake git. node --no-warnings tests/feed-tokens.test.ts
import { fileURLToPath } from 'node:url'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'
import { TranscriptTally } from '../src/main/tokens.ts'

let failed = 0
const ok = (what: string, cond: boolean, detail = ''): void => {
  if (!cond) failed++
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? ` — ${detail}` : ''}`)
}

// Tokens -------------------------------------------------------------------
const tally = new TranscriptTally(fileURLToPath(new URL('fixtures/transcript-worker.jsonl', import.meta.url)))
const c = await tally.update()
ok('transcript tokens = input + cache writes + output, deduped by message id', c.tokens === 8 + 26032 + 923, String(c.tokens))
ok('context = latest message input + cache', c.contextTokens > 26000 && c.contextTokens < 60000, String(c.contextTokens))
const again = await tally.update()
ok('re-reading an unchanged file changes nothing', again.tokens === c.tokens)

// A fake world --------------------------------------------------------------
function world() {
  const host = { start: () => {}, kill: () => {}, killAll: () => {}, pid: () => null, isRunning: () => true, write: () => {} } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  const branches = new Set<string>()
  m.git = {
    ...m.git,
    repoRoot: async (p: string) => p,
    currentBranch: async () => 'main',
    ensureOrcBranch: async () => '',
    branchesUnder: async (_r: string, prefix: string) => [...branches].filter((b) => b.startsWith(prefix)),
    branchExists: async (_r: string, b: string) => branches.has(b),
    ensureMissionWorktree: async () => '',
    cleanupMission: async () => {}
  }
  return { m, branches }
}

// Notes queued for the coordinator ride its next hook -------------------------
{
  const { m } = world()
  const id = await m.startMission({ repoPath: '/repo', name: 'smoke-notes', permissionMode: 'acceptEdits', gating: 'none' })
  const t = `${id}:coordinator`
  m.hookEvent(t, { hook_event_name: 'SessionStart' })
  m.hookEvent(t, { hook_event_name: 'UserPromptSubmit', prompt: 'Build the post API.' })
  ok('the first prompt is the brief, not a steer', m.views()[0].agents[0].lastInstructionBy === 'you')
  ok('a message to the coordinator mid-turn is accepted', m.messageCoordinator(id, 'use snake_case for the routes'))
  const stop = m.hookEvent(t, { hook_event_name: 'Stop' })
  ok('Stop never carries notes', stop === null)
  const out = m.hookEvent(t, { hook_event_name: 'PreToolUse', tool_name: 'Read' })
  const ctx = out ? JSON.parse(out).hookSpecificOutput : null
  ok('the next PreToolUse carries the queued note', ctx?.hookEventName === 'PreToolUse' && /snake_case/.test(ctx?.additionalContext ?? ''), out ?? 'null')
  ok('…once', m.hookEvent(t, { hook_event_name: 'PreToolUse', tool_name: 'Read' }) === null)

  // Names and stopping
  let threw = ''
  try { await m.startMission({ repoPath: '/other-repo', name: 'Smoke Notes', permissionMode: 'acceptEdits' }) } catch (e) { threw = String(e) }
  ok('a mission name is unique across spaces', /already exists/.test(threw), threw)
  m.stopMission(id)
  const s = m.views()[0]
  ok('stop: mission stopped, its coordinator exited', s.state === 'stopped' && s.agents.every((a) => a.status === 'exited'))
  ok('stop: no coordinator left to type a message into', m.messageCoordinator(id, 'late') === false)
}
{
  const { m, branches } = world()
  branches.add('orc/smoke-old-run/x')
  let threw = ''
  try { await m.startMission({ repoPath: '/repo', name: 'smoke-old-run', permissionMode: 'acceptEdits' }) } catch (e) { threw = String(e) }
  ok('a name whose branches exist from an earlier run is refused', /ran in this repository before/.test(threw), threw)
}

console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
