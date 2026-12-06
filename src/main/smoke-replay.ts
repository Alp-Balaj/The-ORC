import { clipboard, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MissionView, QaRunView } from '../shared/types.ts'
import type { Missions } from './missions.ts'
import { bashPath } from './mission-git.ts'

/** What the replay needs from the smoke harness. */
export interface ReplayCtx {
  js: <T>(code: string) => Promise<T>
  shot: (label: string) => Promise<void>
  check: (name: string, ok: boolean, detail?: string) => void
  log: (event: string) => void
  sleep: (ms: number) => Promise<void>
  win: BrowserWindow
  missions: Missions
  sandbox: string
  transcriptFixture: string
}

/** ORC_SMOKE_SCENARIO=replay — free. Every session is a fake (`bash` printing a line), and
 *  status comes from hook events fed straight into Missions. Builds two spaces, three
 *  missions, a coordinator in each and every status, then clicks through the UI and asserts. */
/** A fake `claude`: prints its session name (and whether it was resumed), then sleeps. */
export function fakeLauncher(args: string[]): { command: string; args: string[] } {
  const name = args[args.indexOf('--name') + 1]
  const how = args.includes('--resume') ? 'resumed' : 'started'
  return { command: bashPath(), args: ['-c', `printf '\\033[1mfake session\\033[0m %s (${how})\\r\\n(ORC replay: no Claude here)\\r\\n' "${name}"; exec sleep 3600`] }
}

export async function runReplay(c: ReplayCtx): Promise<void> {
  const { js, shot, check, log, sleep, missions } = c
  // The header's overflow menu holds pause/resume, open-app, stop-app and stop-mission; those items exist only while it is open.
  // The action bar under the tree holds open-merge, open-main-merge and run-app (stop-app while the app runs).
  const toggleMenu = (): Promise<void> => js(`document.querySelector('[data-testid=mission-menu]')?.click()`)
  const hasItem = (testid: string): Promise<boolean> => js<boolean>(`!!document.querySelector('[data-testid=${testid}]')`)
  const viaMenu = async (testid: string): Promise<void> => {
    if (!(await hasItem(testid))) { await toggleMenu(); await sleep(150) }
    await js(`document.querySelector('[data-testid=${testid}]')?.click()`)
    await sleep(150)
  }
  const viaBar = async (testid: string): Promise<void> => { await js(`document.querySelector('[data-testid=${testid}]')?.click()`); await sleep(150) }
  missions.launcher = fakeLauncher
  await sleep(1500)
  await c.shot('polish-select-a-mission-empty')
  await c.shot('header-no-mission')

  // A second space: a throwaway repo inside the sandbox's own excluded .orc folder.
  const spaceB = join(c.sandbox, '.orc', 'space-b')
  if (!existsSync(join(spaceB, '.git'))) {
    mkdirSync(spaceB, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main', spaceB])
    execFileSync('git', ['-C', spaceB, '-c', 'user.name=orc', '-c', 'user.email=orc@localhost', 'commit', '-q', '--allow-empty', '-m', 'space b'])
  }
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '')
  const start = (repoPath: string, name: string, gating = 'plan'): Promise<string> =>
    js<string>(`window.orc.startMission(${JSON.stringify({ repoPath, name, permissionMode: 'acceptEdits', gating })})`)
  missions.verify = async () => ({ ok: true, report: 'VERDICT: PASS\nMATCHES THE BRIEF: the doc was added.\nPROBLEMS: none\nOUTSIDE THE BRIEF: none', promptHash: 'f'.repeat(64) })
  const m1 = await start(c.sandbox, `smoke-r-ui-${stamp}`)
  const m2 = await start(c.sandbox, `smoke-r-feed-${stamp}`)
  const m3 = await start(spaceB, `smoke-r-b-${stamp}`, 'none')
  log('three missions started in two spaces')

  const view = (id: string): MissionView => missions.views().find((m) => m.id === id)!
  const t = (mid: string, agent: string): string => `${mid}:${agent}`
  const hook = (mid: string, agent: string, e: Record<string, unknown>): void => {
    missions.hookEvent(t(mid, agent), { transcript_path: c.transcriptFixture, ...e } as never)
  }
  // Selects a mission and opens its cards. Clicking the row of the mission already open closes it.
  const missionRow = (id: string): string => `document.querySelector('[data-testid=mission][data-mission=${JSON.stringify(view(id).name)}] button')`
  const openMission = (id: string): Promise<void> => js(`(() => { const b = ${missionRow(id)}; if (b && b.getAttribute('aria-expanded') !== 'true') b.click() })()`)

  const sessionName = (mid: string, agent: string): string => view(mid).agents.find((a) => a.name === agent)!.sessionName
  // Mission 1: the coordinator spawns two real worker sessions (navbar, post-api) after the plan is approved.
  for (const a of ['coordinator']) hook(m1, a, { hook_event_name: 'SessionStart' })
  hook(m1, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: 'build the social feed' })
  // Plan check: spawning is refused until the human approves the split in the UI.
  check('plan check refuses spawn before a split', /propose_split/.test(await missions.spawnAgent(t(m1, 'coordinator'), 'navbar', 'x')))
  missions.proposeSplit(t(m1, 'coordinator'), 'navbar and post API in parallel', [
    { name: 'navbar', task: 'Build the navbar in src/nav.' },
    { name: 'post-api', task: 'Build the post API in src/api.' }
  ])
  hook(m1, 'coordinator', { hook_event_name: 'Stop' })
  await openMission(m1)
  await sleep(900)
  check('the split panel shows the proposal', (await js<number>(`document.querySelectorAll('[data-testid=split-panel] li').length`)) === 2)
  await shot('replay-split-proposed')
  await js(`document.querySelector('[data-testid=approve-split]')?.click()`)
  await sleep(700)
  check('Approve in the UI approves the split', view(m1).split?.status === 'approved')
  hook(m1, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: '[The ORC] The human approved your split. Spawn the workers now with spawn_agent.' })
  const spawned = await missions.spawnAgent(t(m1, 'coordinator'), 'navbar', 'Build the navbar in src/nav.')
  check('after approval the coordinator spawns a worker session', /Started worker/.test(spawned), spawned)
  await missions.spawnAgent(t(m1, 'coordinator'), 'post-api', 'Build the post API in src/api.')
  hook(m1, 'coordinator', { hook_event_name: 'Stop' })
  for (const a of ['navbar', 'post-api']) {
    hook(m1, a, { hook_event_name: 'SessionStart' })
    hook(m1, a, { hook_event_name: 'UserPromptSubmit', prompt: view(m1).agents.find((x) => x.name === a)!.task })
  }
  hook(m1, 'navbar', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/src/nav/Navbar.tsx' } })
  hook(m1, 'post-api', { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })
  hook(m1, 'navbar', { hook_event_name: 'UserPromptSubmit', prompt: 'use the brand colours from tokens.css' })
  hook(m1, 'navbar', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/src/nav/Navbar.tsx' } })
  await js(`localStorage.setItem('orc.questionModal', 'off')`)

  // Mission 2: idle. Mission 3 (space b): coordinator only.
  hook(m2, 'coordinator', { hook_event_name: 'SessionStart' })
  // A coordinator holds one question at a time, so the second pending question comes from another mission's coordinator.
  missions.askHuman(t(m2, 'coordinator'), 'Should follows be public or private by default?', ['Public', 'Private'])
  hook(m3, 'coordinator', { hook_event_name: 'SessionStart' })
  hook(m3, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: 'add a doc file' })
  // Space b, no check: a worker's change is committed by the app and merged into the mission branch on report_done.
  await js(`window.orc.setGateCommand(${JSON.stringify(spaceB)}, 'test -f doc.txt')`)
  await missions.spawnAgent(t(m3, 'coordinator'), 'doc', 'Write doc.txt')
  const docCwd = view(m3).agents.find((a) => a.name === 'doc')!.cwd
  writeFileSync(join(docCwd, 'doc.txt'), `replay ${stamp}\n`)
  missions.reportDone(t(m3, 'doc'), 'Wrote doc.txt')
  await missions.gitWork
  check('the app committed and merged the worker', view(m3).merged.join() === 'doc' && view(m3).agents.find((a) => a.name === 'doc')?.merge === 'merged')
  check('the gate ran after the merge', view(m3).gate?.ok === true, JSON.stringify(view(m3).gate))
  // The coordinator says it is done: integrate_mission starts the Verifier (faked above).
  const doneReply = await missions.integrateMission(t(m3, 'coordinator'), [])
  check('integrate_mission commits and starts the Verifier', !!view(m3).integrationCommit && /Verifier/.test(doneReply), doneReply.slice(0, 120))
  for (const end = Date.now() + 5000; Date.now() < end && view(m3).verifier?.status !== 'done'; await sleep(200));
  await missions.refreshTokens()
  await sleep(800)

  // Layout: sidebar, terminal pane and right panel must all reach the bottom of the window.
  const fillsWindow = (): Promise<{ band: boolean; h: number; bottoms: number[] }> => js(`(() => {
    const els = ['aside', 'main', 'nav'].map((t) => document.querySelector(t)).filter(Boolean)
    return { band: !!document.querySelector('[data-testid=ready-band]'), h: innerHeight, bottoms: els.map((e) => Math.round(e.getBoundingClientRect().bottom)) } })()`)
  const checkFills = async (label: string): Promise<void> => {
    const f = await fillsWindow()
    check(`layout fills the window: ${label}`, f.bottoms.length >= 2 && f.bottoms.every((b) => Math.abs(b - f.h) <= 2), JSON.stringify(f))
  }

  // Select mission 1 in the UI.
  await openMission(m1)
  await sleep(1200)
  await shot('replay-mission-1')
  // The ask_human modal: two pending questions (1 of 2), then snooze, banner reopen, answered elsewhere.
  await js(`localStorage.removeItem('orc.questionModal')`)
  missions.askHuman(t(m1, 'coordinator'), 'The posts table has no author index. Add one now (needs a migration) or leave it for later?', ['Add migration', 'Leave it'])
  await sleep(1800)
  await shot('ask-modal-open-1-of-2')
  check('question modal opens with 1 of 2', (await js<number>(`document.querySelectorAll('[data-testid=question-modal]').length`)) === 1 && (await js<string>(`document.querySelector('[data-testid=question-modal-pager]')?.textContent ?? ''`)).includes('1 of 2'))
  await js(`document.querySelector('[aria-label="Next question"]')?.click()`)
  await sleep(300)
  await shot('ask-modal-open-2-of-2')
  check('snooze-all control shows with 2 pending', (await js<number>(`document.querySelectorAll('[data-testid=question-modal-snooze-all]').length`)) === 1)
  await js(`document.querySelector('[data-testid=question-modal-snooze]')?.click()`)
  await sleep(300)
  check('snoozing one question leaves the other showing', (await js<number>(`document.querySelectorAll('[data-testid=question-modal]').length`)) === 1 && (await js<number>(`document.querySelectorAll('[data-testid=question-modal-pager]').length`)) === 0)
  await js(`document.querySelector('[data-testid=question-modal-snooze]')?.click()`)
  await sleep(300)
  check('snooze closes the modal, chip still shows the questions', (await js<number>(`document.querySelectorAll('[data-testid=question-modal]').length`)) === 0 && (await js<string>(`document.querySelector('[data-testid=waiting-chip]')?.textContent ?? ''`)).includes('waiting'))
  await js(`document.querySelector('[data-testid=waiting-chip]')?.click()`)
  await sleep(500)
  check('chip click reopens the modal', (await js<number>(`document.querySelectorAll('[data-testid=question-modal]').length`)) === 1)
  hook(m1, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: 'Add migration' })
  await sleep(500)
  check('answered elsewhere advances the modal', (await js<string>(`document.querySelector('[data-testid=question-modal-text]')?.textContent ?? ''`)).includes('follows be public'))
  await js(`document.querySelector('[data-testid=question-modal-snooze]')?.click()`)
  await sleep(300)
  // Typing while a question arrives: the modal must stay closed mid-typing, then open by itself after the 1.5 s pause.
  const modalCount = (): Promise<number> => js<number>(`document.querySelectorAll('[data-testid=question-modal]').length`)
  const typeKey = (): Promise<unknown> => js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))`)
  await typeKey()
  hook(m1, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: 'next' })
  missions.askHuman(t(m1, 'coordinator'), 'Typing-pause check: keep the migration reversible?', ['Yes', 'No'])
  await sleep(1000)
  await typeKey()
  await sleep(1000) // 1.0 s after the last key: the first timer has fired, the pause has not elapsed
  check('modal stays closed while the owner is typing', (await modalCount()) === 0)
  await sleep(1100)
  await shot('ask-modal-after-typing-pause')
  check('modal opens once typing has paused, with no other state change', (await modalCount()) === 1)
  await js(`document.querySelector('[data-testid=question-modal-snooze]')?.click()`)
  await sleep(300)
  await js(`localStorage.setItem('orc.questionModal', 'off')`)
  hook(m1, 'coordinator', { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })
  await shot('header-mission')
  await toggleMenu(); await sleep(200)
  await shot('header-mission-menu-open')
  await viaMenu('pause-mission'); await sleep(600)
  await shot('header-mission-paused')
  await toggleMenu(); await sleep(200)
  await shot('header-paused-menu-open')
  await viaMenu('resume-mission'); await sleep(400)
  // QA runs on m1: one running (header shows "QA running…"), then a passed and a failed run with findings.
  const setQa = (id: string, runs: QaRunView[]): void => {
    ;(missions as unknown as { missions: Map<string, { qaRuns: QaRunView[] }> }).missions.get(id)!.qaRuns = runs
    ;(missions as unknown as { emit(): void }).emit()
  }
  const qaRun = (n: number, state: QaRunView['state'], findings: QaRunView['findings'], summary: string | null): QaRunView => ({
    id: `qa-${n}`, startedAt: Date.now() - (5 - n) * 60_000, endedAt: state === 'running' ? null : Date.now() - (4 - n) * 60_000, state,
    trigger: n === 1 ? 'coordinator' : 'button', commit: `${n}f3c2a9e8b7d6c5f4e3d2c1b0a9f8e7d6c5b4a39`, focus: n === 2 ? 'the follow button on profile pages' : null,
    sessionName: `${view(m1).name}/qa-${n}`, findings, summary
  })
  setQa(m1, [qaRun(1, 'running', [], null)])
  await sleep(400)
  check('header shows Run QA disabled while QA runs', await js<boolean>(`!!document.querySelector('[data-testid=qa-run][disabled]')`))
  await shot('qa-header-running')
  setQa(m1, [
    qaRun(1, 'passed', [{ severity: 'low', title: 'Empty state copy is generic', detail: 'The feed shows "No items" with no hint on how to follow someone.' }], 'The feed loads, paginates and refreshes. One cosmetic note.'),
    qaRun(2, 'failed', [
      { severity: 'high', title: 'Follow button does nothing on private profiles', detail: 'Clicking Follow on a private profile shows no request and no error. The network call returns 403 and the UI ignores it.' },
      { severity: 'medium', title: 'Unfollow count lags by one', detail: 'After unfollowing, the follower count updates only on the next refresh.' },
      { severity: 'low', title: 'Button label wraps at narrow widths', detail: 'Below 360px the label "Following" wraps onto two lines.' }
    ], 'Follow works on public profiles but fails silently on private ones; two smaller issues.')
  ])
  await sleep(400)
  await js(`document.querySelector('[data-testid=qa-badge] button')?.click()`)
  await sleep(300)
  check('the QA badge expands to its findings', (await js<number>(`document.querySelectorAll('[data-testid=qa-findings] li').length`)) === 3)
  await shot('qa-header-badge-expanded')
  await js(`document.querySelector('[data-testid=qa-badge] button')?.click()`)
  await sleep(200)
  // Queue fixture: three queued tasks in the sandbox space; space-b keeps an empty queue.
  for (const t of ['Add a dark mode toggle to settings', 'Write the onboarding copy for the first-run screen and keep it short enough to fit', 'Fix the flaky upload retry']) await js(`window.orc.queueAdd(${JSON.stringify(c.sandbox)}, ${JSON.stringify(t)}, '')`)
  await sleep(600)
  await shot('replay-queue-collapsed')
  await js(`document.querySelectorAll('[data-testid=queue-toggle]').forEach((b) => b.click())`)
  await sleep(600)
  await shot('replay-queue-expanded-items-and-empty')
  await js(`document.querySelectorAll('[data-testid=queue-toggle]').forEach((b) => b.click())`)
  await checkFills('mission selected')
  // Integration badge: m1 integrated and up to date, m2 integrated then changed again, m3 not integrated.
  // Faked on the internal missions (no real git); undone right after the shots.
  const fake = (id: string, state: 'ok' | 'changed' | null): void => {
    const mm = (missions as unknown as { missions: Map<string, { integrated: MissionView['integrated']; integrationCommit: string | null }> }).missions.get(id)!
    mm.integrationCommit = 'cafe0000'
    mm.integrated = state ? { commit: 'a1b2c3d4e5f6', at: Date.now(), integrationCommit: state === 'ok' ? 'cafe0000' : 'beef1111' } : null
    ;(mm as unknown as { integrations: MissionView['integrations'] }).integrations = state ? [fakeEntry(1, 'a1b2c3d', true)] : []
  }
  const fakeEntry = (n: number, commit: string, inMain: boolean): MissionView['integrations'][number] => ({
    n, commit: commit + '0000', at: Date.now() - (4 - n) * 3_600_000, integrationCommit: 'cafe0000', leads: ['api'], branches: ['orc/demo/api'],
    gate: { ok: n !== 2, command: 'pnpm typecheck' }, verifier: { status: 'done', verdict: n === 2 ? 'CONCERNS' : 'PASS' },
    summary: n === 1 ? 'First integration: 1 worker merged.' : `Since integration ${n - 1}: ${n + 2} files changed, +${n * 40} −${n * 7}, ${n} commits.`,
    stats: { files: n + 2, added: n * 40, removed: n * 7, commits: n }, inMain, diffError: null })
  const setIntegrations = (id: string, list: MissionView['integrations']): void => {
    ;(missions as unknown as { missions: Map<string, { integrations: MissionView['integrations'] }> }).missions.get(id)!.integrations = list
    ;(missions as unknown as { emit(): void }).emit()
  }
  const openTimeline = async (id: string, name: string): Promise<void> => {
    await js(`window.dispatchEvent(new CustomEvent('orc:open-integrations', { detail: ${JSON.stringify(id)} }))`)
    await sleep(600)
    await shot(name)
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
    await sleep(300)
  }
  fake(m1, 'ok')
  fake(m2, 'changed')
  ;(missions as unknown as { emit(): void }).emit()
  await sleep(1200)
  await shot('replay-integrated-sidebar-and-tree')
  check('sidebar shows integrated and changed-since badges', (await js<string>(`[...document.querySelectorAll('[data-testid=mission] [data-testid=integrated-badge]')].map(e => e.getAttribute('data-integrated')).sort().join()`)) === 'changed,yes')
  await openTimeline(m3, 'replay-integrations-empty')
  await openTimeline(m1, 'replay-integrations-one')
  setIntegrations(m2, [fakeEntry(1, 'a1b2c3d', true), fakeEntry(2, 'b2c3d4e', true), fakeEntry(3, 'c3d4e5f', false)])
  await sleep(500)
  await js(`window.dispatchEvent(new CustomEvent('orc:open-integrations', { detail: ${JSON.stringify(m2)} }))`)
  await sleep(500)
  check('timeline lists three integrations, Latest on the first row, ahead-of-main flag', (await js<string>(`[document.querySelectorAll('[data-testid=integration-row]').length, document.querySelectorAll('[data-testid=integration-row]')[0]?.textContent.includes('Latest'), /1 integration ahead of main/.test(document.querySelector('[data-testid=integration-ahead]')?.textContent ?? ''), document.querySelector('[data-testid=integration-details] [data-tone=warn]') ? 'warn' : 'none'].join()`)) === '3,true,true,warn')
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  await sleep(300)
  await openTimeline(m2, 'replay-integrations-several-ahead')
  await js(`document.querySelector('[data-testid=main-session-entry] button')?.click()`)
  await sleep(800)
  await shot('replay-main-selected')
  await shot('header-main-session')
  await js(`document.querySelector('[data-testid=main-integrate]')?.click()`)
  await sleep(500)
  await shot('replay-main-integrate-picker')
  await js(`document.querySelector('[data-testid=main-integrate]')?.click()`)
  await checkFills('Main session selected')
  await openMission(m1)
  await sleep(500)

  const count = (sel: string): Promise<number> => js<number>(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
  // A busy mission: a burst of hook events while its tree is on screen. The nodes must stay
  // measured and visible (React Flow hides unmeasured nodes; a blank tree was seen).
  for (let i = 0; i < 30; i++) {
    hook(m1, 'navbar', { hook_event_name: i % 2 ? 'PostToolUse' : 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: `/x/src/nav/f${i}.tsx` } })
    await sleep(12)
  }
  await sleep(1500)
  const visible = await js<{ vis: number; inside: number }>(`(() => {
    const panel = document.querySelector('[data-testid=tree]').getBoundingClientRect();
    const nodes = [...document.querySelectorAll('.react-flow__node')];
    const vis = nodes.filter((n) => getComputedStyle(n).visibility === 'visible').length;
    const inside = nodes.filter((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1 }).length;
    return { vis, inside } })()`)
  check('after a burst of updates every tree node is visible and inside the panel', visible.vis === 3 && visible.inside === 3, JSON.stringify(visible))
  check('two spaces listed', (await count('[data-testid=space]')) === 2, String(await count('[data-testid=space]')))
  check('three missions listed', (await count('[data-testid=mission]')) === 3)
  check('the sidebar has no lead/agent rows, only main session, missions and Up next', (await count('[data-testid=agent-card]')) === 0 && (await count('[data-testid=main-session-entry]')) === 2 && (await count('[data-testid=queue]')) === 2)
  check('mission 1 tree has three nodes (the coordinator and its two workers)', (await count('[data-testid=tree-node]')) === 3)
  await js(`${missionRow(m1)}?.click()`)
  await sleep(500)
  const collapsedCards = await count('[data-testid=agent-card]')
  const headerStill = await js<string>(`document.querySelector('[data-testid=header-mission]')?.textContent ?? ''`)
  check('clicking the open mission keeps it selected (no cards to collapse)', collapsedCards === 0 && headerStill.includes(view(m1).name), `${collapsedCards} ${headerStill}`)
  await js(`${missionRow(m1)}?.click()`)
  await sleep(500)
  check('…and clicking it again keeps it selected', (await js<string>(`document.querySelector('[data-testid=header-mission]')?.textContent ?? ''`)).includes(view(m1).name))
  const statusOf = (agent: string): Promise<string> =>
    js<string>(`document.querySelector('[data-testid=tree-node][data-agent=${JSON.stringify(agent)}]')?.dataset.status ?? ''`)
  // The coordinator is still waiting on the question it asked in the question-modal steps above.
  const want: Record<string, string> = { coordinator: 'needs-you', navbar: 'working', 'post-api': 'needs-you' }
  for (const [a, s] of Object.entries(want)) check(`tree node ${a} is ${s}`, (await statusOf(a)) === s, await statusOf(a))
  await shot('header-waiting')
  // Narrow window: the header and the page must not scroll sideways.
  {
    const [w, h] = c.win.getContentSize()
    c.win.setContentSize(1000, h)
    await sleep(800)
    await shot('header-narrow')
    const fit = await js<{ page: boolean; header: boolean; bar: boolean; scroll: number; inner: number }>(`(() => { const h = document.querySelector('[data-testid=header]'); const b = document.querySelector('[data-testid=action-bar]'); return { page: document.documentElement.scrollWidth <= innerWidth, header: !!h && h.scrollWidth <= h.clientWidth, bar: !b || b.scrollWidth <= b.clientWidth, scroll: document.documentElement.scrollWidth, inner: innerWidth } })()`)
    check('at 1000px wide the page, header and action bar do not scroll sideways', fit.page && fit.header && fit.bar, JSON.stringify(fit))
    c.win.setContentSize(w, h)
    await sleep(800)
  }
  const reset = Math.floor(Date.now() / 1000) + 7200
  missions.statusLine?.({ rate_limits: { five_hour: { used_percentage: 42, resets_at: reset }, seven_day: { used_percentage: 83, resets_at: reset + 86400 } } })
  await sleep(2500)
  await js(`document.querySelector('[data-testid=space-select]')?.click()`)
  await sleep(800)
  check('repo dashboard opens with main session and needs-you items', (await count('[data-testid=repo-dashboard]')) === 1 && (await count('[data-testid=dash-main]')) === 1 && (await count('[data-testid=dash-wait-item]')) > 0, String(await count('[data-testid=dash-wait-item]')))
  await shot('replay-repo-dashboard')
  await sleep(1200)
  check('overview git graph lists real commits', (await count('[data-testid=overview-commit-row]')) > 3, String(await count('[data-testid=overview-commit-row]')))
  await js(`document.querySelectorAll('[data-testid=overview-commit-row]')[1]?.click()`)
  await sleep(900)
  check('clicking a commit opens its detail', (await count('[data-testid=overview-detail]')) === 1)
  await shot('replay-overview-commit')
  await js(`document.querySelector('[data-testid=overview-mission-card]')?.click()`)
  await sleep(600)
  await shot('replay-overview-mission')
  // History browser (usability-debate P6): seed two records in the space's records folder, open it from the dashboard, search.
  {
    const dir = missions.recordsDirFor?.(view(m1).repoPath)
    if (dir) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, '2026-11-28 - verifier-gate.md'), '---\nproject: demo\ntype: mission\n---\n\n# 2026-11-28 - Mission verifier-gate\n\nRepository: `/tmp/demo`\n\n## Brief (2026-11-28 09:10)\n\nMake the verifier run once all workers are finished, and show its verdict in the mission header.\n\n## Tokens and time (2026-11-28 10:02)\n\n- Tokens: 1.2M\n- Time: 52 min\n\n## Done (2026-11-28 10:02)\n\n- `verifier.ts` gate wired\n- header shows **verdict**\n\n## Corrections (2026-11-28 10:05)\n\n- The verdict chip was first shown before the gate ran; fixed.\n')
      writeFileSync(join(dir, '2026-11-25 - queue-pause.md'), '# 2026-11-25 - Mission queue-pause\n\n## Brief (2026-11-25 14:00)\n\nPause the backlog queue when plan usage passes the threshold.\n\n## Done (2026-11-25 15:00)\n\n- queue pauses at 80 percent\n')
    }
    await js(`document.querySelector('[data-testid=dash-open-history]')?.click()`)
    await sleep(900)
    check('history browser lists the seeded records', (await count('[data-testid=history-row]')) >= 2, String(await count('[data-testid=history-row]')))
    await js(`[...document.querySelectorAll('[data-testid=history-row]')].find((r) => r.textContent.includes('verifier-gate'))?.click()`)
    await sleep(600)
    check('history detail pulls out stats and corrections', (await count('[data-testid=history-stats]')) === 1 && (await count('[data-testid=history-corrections]')) === 1)
    await shot('replay-history-browser')
    await js(`(() => { const i = document.querySelector('[data-testid=history-search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'queue plan usage'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await sleep(900)
    check('history search shows ranked hits', (await count('[data-testid=history-row]')) >= 1, String(await count('[data-testid=history-row]')))
    await shot('replay-history-search')
    await js(`document.querySelector('[data-testid=history-back]')?.click()`)
    await sleep(400)
  // A repo with no missions: the second space.
  await js(`document.querySelector('[data-testid=space][data-space=space-b] [data-testid=space-select]')?.click()`)
  await sleep(1200)
  await shot('replay-overview-empty')
  await js(`document.querySelector('[data-testid=space][data-space=orc-sandbox] [data-testid=space-select]')?.click()`)
  await sleep(600)
  }
  await js(`${missionRow(m1)}?.click()`)
  await sleep(500)
  // React Flow draws edges only after it has measured the nodes: poll, don't read once.
  const settle = async (sel: string, want: (n: number) => boolean): Promise<number> => {
    let n = 0
    for (let i = 0; i < 30; i++) {
      n = await count(sel)
      if (want(n)) break
      await sleep(100)
    }
    return n
  }
  const kinds = await js<string[]>(`[...document.querySelectorAll('[data-testid=feed-entry]')].map(e => e.dataset.kind + (e.dataset.status ? ':' + e.dataset.status : ''))`)
  for (const k of ['question']) {
    check(`feed shows ${k}`, kinds.includes(k), kinds.join(' '))
  }
  // Mission tokens moved from the header into its settings menu.
  await js(`document.querySelector('[data-testid=header-settings]')?.click()`)
  await sleep(300)
  const tokensText = await js<string>(`document.querySelector('[data-testid=header-settings-menu]')?.textContent ?? ''`)
  check('the settings menu shows mission tokens', /Tokens\s*\d+(\.\d)?k/.test(tokensText), tokensText.slice(0, 160))
  await js(`document.querySelector('[data-testid=header-settings]')?.click()`)
  await sleep(300)

  // Click the coordinator's tree node: the terminal switches.
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(1000)
  const head = await js<string>(`document.querySelector('[data-testid=terminal-head]')?.dataset.agent ?? ''`)
  check('clicking the coordinator tree node shows its terminal', head === 'coordinator', head)
  const term = await js<string>(`document.querySelector('[data-testid=terminal] .xterm-rows')?.textContent ?? ''`)
  check('its terminal shows its own session', term.includes('fake session') && term.includes('coordinator'), term.slice(0, 80))
  await shot('replay-coordinator-selected')

  // Click a worker's tree node: its own terminal opens, a real session the human can type into.
  await js(`document.querySelector('[data-testid=tree-node][data-agent=navbar]')?.click()`)
  await sleep(1000)
  const headW = await js<string>(`document.querySelector('[data-testid=terminal-head]')?.dataset.agent ?? ''`)
  check('clicking a worker tree node shows its terminal', headW === 'navbar', headW)
  const termW = await js<string>(`document.querySelector('[data-testid=terminal] .xterm-rows')?.textContent ?? ''`)
  check('its terminal shows its own session', termW.includes('fake session') && termW.includes('navbar'), termW.slice(0, 80))
  await shot('replay-worker-selected')
  const edgesW = await settle('.react-flow__edge', (n) => n >= 2)
  check('tree edges: one spawn edge per worker', edgesW >= 2, String(edgesW))
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(600)

  // Copy from a terminal: select, then Ctrl+C copies instead of interrupting. The owner's
  // clipboard is put back afterwards.
  const savedClipboard = clipboard.readText()
  clipboard.writeText('')
  await js(`(() => {
    const el = document.querySelector('[data-testid=terminal]');
    el.orcTerm.selectAll();
    el.querySelector('.xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', keyCode: 67, ctrlKey: true, bubbles: true, cancelable: true }));
  })()`)
  await sleep(300)
  const copied = clipboard.readText()
  const cleared = await js<boolean>(`!document.querySelector('[data-testid=terminal]').orcTerm.hasSelection()`)
  clipboard.writeText(savedClipboard)
  check('Ctrl+C with text selected copies it from the terminal', copied.includes('fake session') && copied.includes('coordinator') && cleared, copied.slice(0, 80))
  check('…and does not interrupt the session', view(m1).agents.find((a) => a.name === 'coordinator')!.status !== 'exited')

  // Stop one worker (through IPC): only that worker ends and leaves the tree.
  await js(`window.orc.stopWorker(${JSON.stringify(m1)}, 'navbar')`)
  await sleep(1000)
  const navbar = view(m1).agents.find((a) => a.name === 'navbar')!
  check('Stop worker ends only that worker', navbar.status === 'exited' && navbar.shutDown === true && view(m1).state === 'running', `${navbar.status} ${view(m1).state}`)
  check('…and its tree node is removed', (await count('[data-testid=tree-node][data-agent=navbar]')) === 0)
  check('…while the other worker is still there', (await count('[data-testid=tree-node][data-agent=post-api]')) === 1)

  // Space b's mission, then stop mission 2 through its button.
  hook(m3, 'coordinator', { hook_event_name: 'Stop' })
  await sleep(500)
  await openMission(m3)
  await sleep(800)
  const headerB = await js<string>(`document.querySelector('[data-testid=header-mission]')?.textContent ?? ''`)
  check('selecting the space-b mission switches the header', headerB.includes('space-b'), headerB)
  await shot('replay-space-b-band')
  await checkFills('space-b mission, ready band showing')
  check('the ready band is showing for the space-b mission', (await fillsWindow()).band)
  await js(`document.querySelector('[data-testid=main-session-entry] button')?.click()`)
  await sleep(800)
  await shot('replay-space-b-main-selected-band-hidden')
  await checkFills('space-b mission with Main selected (band hidden)')
  // Away banner: simulate coming back after 10 minutes away. It must sit in the banner row, never push the panes down.
  await js(`localStorage.setItem('orc.lastSeen', String(Date.now() - 600000))`)
  await js(`(() => { const real = Date.now; window.dispatchEvent(new Event('blur')); Date.now = () => real() + 600000; window.dispatchEvent(new Event('focus')); Date.now = real })()`)
  await sleep(500)
  const awayShown = (): Promise<boolean> => js<boolean>(`!!document.querySelector('[data-testid=since-away]')`)
  check('the away banner shows', await awayShown())
  await shot('replay-away-banner-main-collapsed')
  await checkFills('away banner, Main selected, details collapsed')
  await js(`document.querySelector('[data-testid=since-away-toggle]')?.click()`)
  await sleep(300)
  await shot('replay-away-banner-main-expanded')
  await checkFills('away banner, Main selected, details expanded')
  await openMission(m3)
  await sleep(500)
  check('the ready band shows together with the away banner', (await fillsWindow()).band && (await awayShown()))
  await shot('replay-away-banner-with-ready-band')
  await checkFills('away banner expanded with ready band')
  await js(`document.querySelector('[data-testid=since-away-dismiss]')?.click()`)
  await sleep(300)
  check('the away banner is dismissed', !(await awayShown()))
  await checkFills('away banner dismissed, ready band showing')
  await js(`document.querySelector('[data-testid=main-session-entry] button')?.click()`)
  await sleep(500)
  await checkFills('away banner dismissed, Main selected')
  await openMission(m3)
  await sleep(500)
  await shot('header-ready-to-integrate')
  // Merge to main screen: diff, gate, Verifier, then the button.
  await js(`document.querySelector('[data-testid=open-merge]')?.click()`)
  // The diff loads from git after the screen opens: wait for it rather than a fixed sleep.
  let diffFiles = ''
  for (const end = Date.now() + 5000; Date.now() < end && !diffFiles.includes('doc.txt'); await sleep(250)) {
    diffFiles = await js<string>(`[...document.querySelectorAll('[data-testid=diff-file]')].map(e => e.textContent).join()`)
  }
  check('the merge screen shows the combined diff', diffFiles.includes('doc.txt'), diffFiles)
  check('the merge screen shows the gate result', /passed/.test(await js<string>(`document.querySelector('[data-testid=gate-result]')?.textContent ?? ''`)))
  // Git is slow on Windows (virus scanner): wait for results instead of a fixed sleep.
  const textOf = (sel: string): Promise<string> => js<string>(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`)
  const waitText = async (sel: string, re: RegExp, ms = 10_000): Promise<string> => {
    let t = ''
    for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (re.test((t = await textOf(sel)))) break
    return t
  }
  await js(`document.querySelector('[data-testid=run-verifier]')?.click()`)
  check('the Verifier verdict shows', /PASS/.test(await waitText('[data-testid=verifier-status]', /PASS/)))
  await shot('replay-merge-screen')
  await js(`document.querySelector('[data-testid=confirm-merge]')?.click()`)
  await sleep(300)
  await shot('header-ready-to-merge')
  check('Integrate puts the mission on the ORC branch', /On the ORC branch|Integrated into/.test(await waitText('[data-testid=merge-result]', /ORC branch|orc-integration/)) && !!view(m3).integrated)
  await sleep(800)
  await shot('replay-integrate-screen-ahead-of-main')
  check('Integrate screen flags the ORC branch as ahead of main', (await textOf('[data-testid=ahead-of-main-note]')).includes('ahead of main'))
  await js(`document.querySelector('[data-testid=open-integrations]')?.click()`)
  await sleep(1200)
  await shot('replay-integrations-real-diff')
  check('real integration shows a diff summary', /\+\d+/.test(await textOf('[data-testid=integration-diff-summary]')) || /unavailable/.test(await textOf('[data-testid=integration-diff-summary]')) === false)
  await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  // Merge to main: the whole ORC branch, from the header.
  await js(`document.querySelector('[data-testid=open-main-merge]')?.click()`)
  let orcFiles = ''
  for (const end = Date.now() + 5000; Date.now() < end && !orcFiles.includes('doc.txt'); await sleep(250)) {
    orcFiles = await js<string>(`[...document.querySelectorAll('[data-testid=diff-file]')].map(e => e.textContent).join()`)
  }
  check('the Merge to main screen shows the ORC branch diff', orcFiles.includes('doc.txt'), orcFiles)
  await shot('replay-main-merge-screen')
  // A successful merge clears the mission out, so its merge screen (and result text) goes with it.
  // Click again until something happens: a click landing mid re-render can be lost.
  const m3Gone = (): boolean => !missions.views().some((v) => v.id === m3)
  // m3 has no passed QA run, so Merge to main asks "Are you sure you want to skip QA?" first: No cancels, Yes merges.
  const skipShown = (): Promise<boolean> => js<boolean>(`!!document.querySelector('[data-testid=qa-skip-dialog]')`)
  await js(`document.querySelector('[data-testid=confirm-main-merge]:not([disabled])')?.click()`)
  for (const end = Date.now() + 3000; Date.now() < end && !(await skipShown()); await sleep(150));
  check('Merge to main asks before skipping QA', await skipShown())
  await shot('qa-skip-dialog')
  await js(`document.querySelector('[data-testid=qa-skip-no]')?.click()`)
  await sleep(400)
  check('No cancels the merge', !(await skipShown()) && !m3Gone())
  for (const end = Date.now() + 15_000; Date.now() < end && !m3Gone(); await sleep(1000)) {
    if (await js<boolean>(`!!document.querySelector('[data-testid=main-merge-result]')`)) break
    if (!(await skipShown())) await js(`document.querySelector('[data-testid=confirm-main-merge]:not([disabled])')?.click()`)
    for (const end2 = Date.now() + 2000; Date.now() < end2 && !(await skipShown()) && !m3Gone(); await sleep(150));
    await js(`document.querySelector('[data-testid=qa-skip-yes]')?.click()`)
  }
  for (const end = Date.now() + 10_000; Date.now() < end && !m3Gone(); await sleep(250));
  check('Merge to main brings the ORC branch into space-b main', existsSync(join(spaceB, 'doc.txt')))
  check('…and the merged mission is cleared out', m3Gone())
  await openMission(m2)
  await sleep(600)
  await viaMenu('stop-mission')
  await sleep(1000)
  check('Stop ends the mission', view(m2).state === 'stopped' && view(m2).agents.every((a) => a.status === 'exited'))
  await shot('replay-stopped')

  // Restart brings a mission stopped by mistake back.
  await js(`document.querySelector('[data-testid=restart-mission]')?.click()`)
  await sleep(1000)
  const coord2 = view(m2).agents.find((a) => a.name === 'coordinator')!
  check('Restart brings a stopped mission back', view(m2).state === 'running' && coord2.status !== 'exited', `${view(m2).state} ${coord2.status}`)
  check('…and the Restart button is gone', (await count('[data-testid=restart-mission]')) === 0)

  // Run app: one mission's app at a time, from its integration branch. A real server on a fixed
  // port, so an old app left running would make the next fail with EADDRINUSE.
  const appCmd = `echo "app from $(basename "$(dirname "$PWD")")"; node -e "require('http').createServer().listen(47391, () => console.log('listening on 47391'))"`
  await js(`window.orc.updateSpace(${JSON.stringify(c.sandbox)}, { runCommand: ${JSON.stringify(appCmd)} })`)
  const appState = (): Promise<{ missionId: string; status: string; terminalId: string } | null> => js(`window.orc.currentApp()`)
  const waitApp = async (mid: string): Promise<string> => {
    let out = ''
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(250)) {
      const st = await appState()
      out = st ? await js<string>(`window.orc.replay(${JSON.stringify(st.terminalId)})`) : ''
      if (st?.missionId === mid && /listening on 47391|EADDRINUSE/.test(out)) break
    }
    return out
  }
  await openMission(m2)
  await sleep(400)
  await viaBar('run-app')
  const out2 = await waitApp(m2)
  check("Run app starts the app from the mission's integration branch", out2.includes(`app from ${view(m2).name}`) && /listening on 47391/.test(out2), out2.slice(-300))
  check('…and shows its terminal', (await count('[data-testid=app-head]')) === 1)
  await openMission(m1)
  await sleep(400)
  await viaBar('run-app')
  const out1 = await waitApp(m1)
  check('Run app in another mission ends the first app and gets its port', /listening on 47391/.test(out1) && !/EADDRINUSE/.test(out1) && (await appState())?.missionId === m1, out1.slice(-300))
  check('…and the mission row shows its app is running', (await count(`[data-testid=mission][data-mission=${JSON.stringify(view(m1).name)}] [data-testid=app-running-marker]`)) === 1 && (await count('[data-testid=app-running-marker]')) === 1)
  await shot('replay-app-running')
  await viaBar('stop-app')
  for (const end = Date.now() + 10000; Date.now() < end && (await appState())?.status !== 'exited'; await sleep(250));
  check('Stop app ends it', (await appState())?.status === 'exited')
  await js(`window.orc.updateSpace(${JSON.stringify(c.sandbox)}, { runCommand: null })`)

  // A failed action that nothing awaits still surfaces (the banner), and the UI survives it.
  await js(`void window.orc.addSpace('/tmp')`)
  await sleep(600)
  const banner = await js<string>(`document.querySelector('[data-testid=action-error]')?.textContent ?? ''`)
  check('a failed action shows a banner, not silence', /not inside a git repository/.test(banner), banner)
  check('the UI is still up after it', (await count('[data-testid=space]')) === 2 && (await count('[data-testid=ui-error]')) === 0)
  await js(`document.querySelector('[data-testid=action-error] button')?.click()`)
  await sleep(200)

  // A duplicate mission name is refused with a visible error.
  await js(`document.querySelector('[data-testid=space][data-space=orc-sandbox] [data-testid=new-mission]')?.click()`)
  await sleep(400)
  await js(`(() => {
    const input = document.querySelector('[data-testid=new-mission-form] input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(input, ${JSON.stringify(view(m1).name)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await sleep(200)
  await js(`document.querySelector('[data-testid=new-mission-form] button[type=submit]')?.click()`)
  await sleep(800)
  const err = await waitText('[data-testid=new-mission-error]', /\S/)
  check('starting a duplicate mission name shows an error', /already exists/.test(err), err)
  await shot('replay-duplicate-name')

  await js(`[...document.querySelectorAll('[data-testid=new-mission-form] button')].find((b) => /Cancel/.test(b.textContent))?.click()`)
  await openMission(m1)
  await sleep(400)
  await viaMenu('stop-mission')
  await sleep(1000)
  // A stopped mission keeps the workers Stop ended; dismissing removes one.
  check('a stopped mission still shows its exited worker in the tree', (await count('[data-testid=tree-node][data-agent=post-api]')) === 1)
  await js(`window.orc.dismissAgent(${JSON.stringify(m1)}, 'post-api')`)
  await sleep(800)
  check('dismissing removes the exited worker', (await count('[data-testid=tree-node][data-agent=post-api]')) === 0 && view(m1).agents.find((a) => a.name === 'post-api')!.dismissed === true)
  await shot('replay-dismissed')
  // Main selected: the repo's coordinators, one per mission.
  await js(`document.querySelector('[data-testid=main-session-entry] button')?.click()`)
  await sleep(1000)
  await shot('replay-main-tree')
  fake(m1, null)
  ;(missions as unknown as { emit(): void }).emit()
  fake(m2, null)

  // app-polish final check: states nobody could screenshot before.
  const esc = (): Promise<void> => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))`)
  const click = (sel: string): Promise<void> => js(`document.querySelector(${JSON.stringify(sel)})?.click()`)
  await js(`[...document.querySelectorAll('[data-testid=new-mission-form] button')].find((b) => /Cancel/.test(b.textContent))?.click()`)
  await sleep(300)
  await openMission(m2)
  await sleep(500)
  await click('[data-testid=header-settings]')
  await sleep(400)
  await shot('polish-settings-menu')
  await click('[data-testid=open-shortcuts]')
  await sleep(600)
  await shot('polish-shortcuts-sheet')
  await js(`[...document.querySelectorAll('[data-testid=new-mission-form] button')].find((b) => /Cancel/.test(b.textContent))?.click()`)
  await esc(); await sleep(400)
  await click('[data-testid=header-settings]'); await sleep(300)
  await click('[data-testid=open-accounts]')
  await sleep(1500)
  await shot('polish-accounts-screen')
  await esc(); await sleep(400)
  await click('[data-testid=header-settings]'); await sleep(300)
  await click('[data-testid=open-space-settings]')
  await sleep(800)
  await shot('polish-space-settings')
  // Per-role models, opened: the QA row sits with the others.
  await js(`[...document.querySelectorAll('[data-testid=models-toggle]')].pop()?.click()`)
  await sleep(300)
  check('model settings show a QA row', await js<boolean>(`!!document.querySelector('[data-testid=model-qa]')`))
  await js(`document.querySelector('[data-testid=model-fields]')?.scrollIntoView({ block: 'center' })`)
  await sleep(200)
  await shot('qa-model-settings')
  await esc(); await sleep(400)
  await js(`window.dispatchEvent(new CustomEvent('orc:loop-setup', { detail: ${JSON.stringify(c.sandbox)} }))`)
  await sleep(800)
  await shot('polish-loop-setup')
  await esc(); await sleep(400)
  await click('[data-testid=space-settings-button]')
  await sleep(600)
  await js(`[...document.querySelectorAll('button')].find((b) => /Re-run onboarding/.test(b.textContent))?.click()`)
  await sleep(900)
  await shot('polish-onboarding')
  await esc(); await sleep(400)
  await shot('polish-after-dialogs-closed')
  // Run app: starting (the integration worktree is slow) and failed (it throws).
  await js(`window.orc.updateSpace(${JSON.stringify(c.sandbox)}, { runCommand: 'node -e "setTimeout(()=>{},60000)" # a deliberately long run command to check truncation in the starting panel' })`)
  await sleep(300)
  const realEnsure = missions.missionWorktree.bind(missions)
  missions.missionWorktree = async () => { throw new Error('git worktree add failed: fatal: a branch named integration/x is already checked out at /some/very/long/path/to/another/worktree/that/should/wrap/inside/the/error/box') }
  await viaBar('run-app')
  await sleep(1500)
  await shot('polish-run-app-failed')
  missions.missionWorktree = async (id: string) => { await sleep(4000); return realEnsure(id) }
  await viaBar('run-app')
  await sleep(1500)
  await shot('polish-run-app-starting')
  // Poll until the app is running and the action bar shows Stop app.
  for (let i = 0; i < 30 && !(await hasItem('stop-app')); i++) await sleep(300)
  await viaBar('stop-app'); await sleep(1500)
  missions.missionWorktree = realEnsure
  await js(`window.orc.updateSpace(${JSON.stringify(c.sandbox)}, { runCommand: null })`)
  // Ended session: the stopped mission's coordinator, selected.
  await openMission(m1)
  await sleep(500)
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(900)
  await shot('polish-ended-coordinator')

  // Repo identity: five repos (similar names, a long one), then a coordinator pane, the main session, the settings editor, light and dark.
  const mkRepo = (name: string): string => {
    const dir = join(c.sandbox, '.orc', name)
    if (!existsSync(join(dir, '.git'))) {
      mkdirSync(dir, { recursive: true })
      execFileSync('git', ['init', '-q', '-b', 'main', dir])
      execFileSync('git', ['-C', dir, '-c', 'user.name=orc', '-c', 'user.email=orc@localhost', 'commit', '-q', '--allow-empty', '-m', name])
    }
    return dir
  }
  const idRepos = ['The-ORC', 'The-ORB', 'a-very-long-repository-name-that-keeps-going-and-going-and-going'].map(mkRepo)
  const idMissions: string[] = []
  for (const [i, r] of idRepos.entries()) {
    await js(`window.orc.addSpace(${JSON.stringify(r)})`)
    idMissions.push(await start(r, `identity-${i}-${stamp}`, 'none'))
  }
  for (const id of idMissions) { hook(id, 'coordinator', { hook_event_name: 'SessionStart' }); hook(id, 'coordinator', { hook_event_name: 'UserPromptSubmit', prompt: 'go' }); hook(id, 'coordinator', { hook_event_name: 'Stop' }) }
  await sleep(1500)
  await openMission(idMissions[0])
  await sleep(800)
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(1000)
  check('coordinator pane has the repo strip and badge', (await count('[data-testid=repo-strip]')) === 1 && (await count('[data-testid=terminal-head] [data-testid=repo-badge]')) === 1)
  check('window title names the repo', /^(\(\d+\) )?The-ORC — .*· The ORC$/.test(await js<string>('document.title')), await js<string>('document.title'))
  await shot('identity-dark-multi-repo')
  await openMission(idMissions[2])
  await sleep(800)
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(900)
  await shot('identity-dark-long-name')
  await js(`document.documentElement.dataset.theme = 'light'`)
  await sleep(600)
  await shot('identity-light-long-name')
  await openMission(idMissions[1])
  await sleep(800)
  await js(`document.querySelector('[data-testid=tree-node][data-agent=coordinator]')?.click()`)
  await sleep(900)
  await shot('identity-light-similar-name')
  await js(`document.querySelector('[data-testid=space][data-space=The-ORB] [data-testid=main-session-entry] button')?.click()`)
  await sleep(1000)
  check('main session pane carries its space color strip and badge', (await count('[data-testid=repo-strip]')) === 1 && (await count('[data-testid=repo-badge]')) === 1 && !/The-ORB/.test(await js<string>('document.title')))
  await shot('identity-light-main-session')
  await js(`document.querySelector('[data-testid=space][data-space=The-ORB] [data-testid=space-settings-button]')?.click()`)
  await sleep(700)
  await js(`document.querySelector('[data-testid=repo-identity-editor]')?.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('identity-light-settings')
  await esc(); await sleep(300)
  await js(`document.documentElement.dataset.theme = 'dark'`)
  await sleep(300)
  await js(`document.querySelector('[data-testid=space][data-space=The-ORB] [data-testid=space-settings-button]')?.click()`)
  await sleep(700)
  await js(`document.querySelector('[data-testid=repo-identity-editor]')?.scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await shot('identity-dark-settings')
  await esc(); await sleep(300)
}

