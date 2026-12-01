// Free: worker effort, screenshots to workers and the Verifier, CONCERNS not auto-integrating,
// hooks.jsonl rotation. Fake sessions, REAL git in
// orc-sandbox/.orc/quality-tests. node --no-warnings tests/mission-quality.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeArgs, defaultEffort } from '../src/main/claude-launch.ts'
import { HooksLog } from '../src/main/hooks-log.ts'
import { Missions } from '../src/main/missions.ts'
import type { TerminalHost } from '../src/main/terminals.ts'
import { buildPrompt, type VerifierInput } from '../src/main/verifier.ts'

let failed = 0
const ok = (what: string, cond: boolean, d = ''): void => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${d ? ` — ${d}` : ''}`) }
const root = join(homedir(), 'Documents/Projects/orc-sandbox/.orc/quality-tests')
rmSync(root, { recursive: true, force: true })
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
function repo(name: string): string {
  const r = join(root, name)
  mkdirSync(r, { recursive: true })
  g(r, 'init', '-q', '-b', 'main'); g(r, 'config', 'user.name', 'Test'); g(r, 'config', 'user.email', 't@localhost')
  writeFileSync(join(r, 'shared.txt'), 'one\n'); g(r, 'add', '.'); g(r, 'commit', '-qm', 'base')
  return r
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hook = (m: Missions, t: string, e: Record<string, unknown>) => m.hookEvent(t, e as never)
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a60000000049454e44ae426082', 'hex')

// Effort by role ---------------------------------------------------------------------------
{
  ok('workers get medium effort', defaultEffort('m/a', 'worker') === 'medium')
  ok('coordinators get medium effort', defaultEffort('m/coordinator', 'coordinator') === 'medium')
  ok('merge agents and the main session stay low', defaultEffort('m/merge-a', 'merger') === 'low' && defaultEffort('orc-main-x', 'main') === 'low')
  const args = claudeArgs({ sessionName: 'm/a', sessionId: 's', token: 't', controlPort: 1, permissionMode: 'acceptEdits', systemPrompt: 'x', agentRole: 'worker' })
  ok('a worker launches with --effort medium', args[args.indexOf('--effort') + 1] === 'medium', args[args.indexOf('--effort') + 1])
}

// Verifier prompt carries the screenshots ----------------------------------------------------
{
  const base: VerifierInput = { cwd: '/x', model: null, brief: 'b', split: null, diffStat: '', patch: '' }
  const p = buildPrompt({ ...base, images: ['/r/.orc/images/m/a.png'], afterImages: ['/r/.orc/images/m/after/b.png'] })
  ok('the Verifier prompt lists the human\'s and the workers\' screenshots', p.includes('/r/.orc/images/m/a.png') && p.includes('/r/.orc/images/m/after/b.png'))
  ok('…and says when nobody checked visually', buildPrompt(base).includes('nobody checked the change visually'))
}

// Screenshots reach the worker; CONCERNS goes back to the coordinator ---------------------------
{
  const r = repo('quality')
  const launched: { id: string; args: string[] }[] = []
  const typed: { id: string; data: string }[] = []
  const host = { start: (o: { id: string; args: string[] }) => { launched.push(o) }, kill: () => {}, killAll: () => {}, pid: () => null, isRunning: () => true, write: (id: string, data: string) => typed.push({ id, data }) } as unknown as TerminalHost
  const m = new Missions(host, () => {})
  let verifierInput: VerifierInput | null = null
  m.verify = async (i) => { verifierInput = i; return { ok: true, report: 'VERDICT: CONCERNS\nMATCHES THE BRIEF: mostly\nPROBLEMS:\n- unverified', promptHash: 'h' } }
  // Left behind by an earlier mission of the same name.
  mkdirSync(join(r, '.orc', 'images', 'q', 'after'), { recursive: true })
  writeFileSync(join(r, '.orc', 'images', 'q', 'after', 'old.png'), PNG)
  const id = await m.startMission({ repoPath: r, name: 'q', permissionMode: 'acceptEdits', queueItemId: 'q-1' })
  ok('a new mission does not inherit an old same-named mission\'s screenshots', !existsSync(join(r, '.orc', 'images', 'q', 'after', 'old.png')))
  const c = `${id}:coordinator`
  // The coordinator's transcript, as Claude Code writes a pasted screenshot into it.
  const transcript = join(root, 'sess-1.jsonl')
  const pasted = Buffer.concat([PNG, Buffer.from([1])])
  writeFileSync(transcript, JSON.stringify({ type: 'user', imagePasteIds: [1], message: { role: 'user', content: [{ type: 'text', text: '[Image #1] fix this' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pasted.toString('base64') } }] } }) + '\n')
  hook(m, c, { hook_event_name: 'SessionStart', transcript_path: transcript })
  hook(m, c, { hook_event_name: 'UserPromptSubmit', prompt: '[Image #1] fix this', transcript_path: transcript })
  const shot = join(root, 'pasted.png')
  writeFileSync(shot, PNG)
  const gone = '/tmp/claude-1000/x/sess-1/images/1.png'
  const otherSession = '/tmp/claude-1000/x/sess-2/images/1.png'
  const reply = await m.spawnAgent(c, 'fix', 'Fix the thing. Done means: it is fixed.', ['#1', gone, otherSession, shot, join(root, 'missing.png'), '/etc/passwd', '#7'])
  ok('spawn_agent says how many screenshots the worker got and which were skipped', /got 2 screenshot/.test(reply) && /missing\.png \(no such file\)/.test(reply) && /passwd \(not a png/.test(reply) && /#7 \(no pasted image #7/.test(reply) && /sess-2\/images\/1\.png \(no such file\)/.test(reply), reply)
  const imgDir = join(r, '.orc', 'images', 'q')
  const copies = readdirSync(imgDir).filter((f) => f.endsWith('.png'))
  ok('"#1" and its gone temp path resolve to one copy from the transcript, plus the file', copies.length === 2 && copies.some((f) => readFileSync(join(imgDir, f)).equals(pasted)), copies.join())
  const worker = launched.find((l) => l.id === `${id}:fix`)!
  ok('the worker\'s first prompt points at the copies', copies.every((f) => worker.args[0].includes(join(imgDir, f))), worker.args[0].slice(-200))
  const settings = worker.args[worker.args.indexOf('--settings') + 1]
  ok('…and the worker may Read the mission images folder', settings.includes('/.orc/images/q/**'))
  ok('the worker launches with --effort medium', worker.args[worker.args.indexOf('--effort') + 1] === 'medium')
  const wt = m.views()[0].agents.find((a) => a.name === 'fix')!.cwd

  // Worker does its work, takes an after-screenshot, reports.
  const w = `${id}:fix`
  hook(m, w, { hook_event_name: 'SessionStart' })
  writeFileSync(join(wt, 'fixed.txt'), 'fixed\n')
  const after = join(root, 'after.png')
  writeFileSync(after, Buffer.concat([PNG, Buffer.from([0])]))
  const note = await m.saveScreenshots(w, [after])
  ok('report_done screenshots are saved without complaint', note === '', note)
  m.reportDone(w, 'fixed it')
  await m.gitWork
  ok('the worker commit holds its work, not the screenshots', g(wt, 'show', '--name-only', '--format=', 'HEAD') === 'fixed.txt', g(wt, 'show', '--name-only', '--format=', 'HEAD'))

  hook(m, c, { hook_event_name: 'Stop' })
  const first = await m.integrateMission(c, [])
  ok('the first integrate starts the Verifier', /Verifier is checking/.test(first), first)
  await m.runVerifier(id)
  const vi = verifierInput as VerifierInput | null
  ok('the Verifier gets the human\'s screenshots', vi?.images?.length === 2, JSON.stringify(vi?.images))
  ok('…and the worker\'s after-screenshot', vi?.afterImages?.length === 1 && vi.afterImages[0].includes('/after/'), JSON.stringify(vi?.afterImages))
  await sleep(1500)
  ok('a queued mission with CONCERNS is not integrated automatically', !m.views()[0].integrated, JSON.stringify(m.views()[0].integrated))
  const toCoord = typed.filter((t) => t.id === c).map((t) => t.data).join('')
  ok('…the coordinator is told to fix what is real first', toCoord.includes('verdict CONCERNS') && toCoord.includes('Not integrated yet'), toCoord.slice(0, 200))
  const second = await m.integrateMission(c, [])
  ok('the coordinator\'s next integrate_mission does integrate', !!m.views()[0].integrated, second)
  m.stopMission(id)
}

// hooks.jsonl rotation ---------------------------------------------------------------------
{
  mkdirSync(root, { recursive: true })
  const file = join(root, 'hooks.jsonl')
  const log = new HooksLog(file, 1000, 5)
  for (let i = 0; i < 40; i++) log.append({ i, pad: 'x'.repeat(100) })
  ok('hooks log rotates past its cap', existsSync(`${file}.1`))
  ok('…and the live file stays near the cap', readFileSync(file, 'utf8').length < 1000 + 5 * 130, String(readFileSync(file, 'utf8').length))
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `FAIL ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
