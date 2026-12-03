import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ControlServer, type HookEvent } from '../src/main/control-server.ts'

const calls: string[] = []
const server = new ControlServer({
  agentForToken: (t) => (t === 'good' ? 'agent-1' : null),
  roleOf: () => null,
  integrateMission: async (caller, corrections) => { calls.push(`integrate ${caller} ${corrections?.join(';')}`); return 'integrated' },
  reportDone: (caller, s) => { calls.push(`done ${caller} ${s}`) },
  askHuman: (caller, q) => { calls.push(`ask ${caller} ${q}`) },
  stopMission: async (caller, n) => { calls.push(`stopmission ${caller} ${n}`); return 'stopped' },
  proposeSplit: (caller, s, w) => { calls.push(`split ${caller} ${s} ${w.length}`); return 'pending' },
  hookEvent: (caller, e: HookEvent) => { calls.push(`hook ${caller} ${e.hook_event_name}`); return e.hook_event_name === 'PreToolUse' ? '{"hookSpecificOutput":{}}' : null }
})
const port = await server.listen()
const base = `http://127.0.0.1:${port}`
const fail = (m: string): never => { console.error('FAIL', m); process.exit(1) }

const client = new Client({ name: 'smoke', version: '0' })
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
  requestInit: { headers: { Authorization: 'Bearer good' } }
}))
const tools = (await client.listTools()).tools.map((t) => t.name).sort()
if (tools.join() !== 'add_to_queue,ask_human,integrate_mission,list_missions,merge_to_main,missions_summary,propose_split,push,report_done,report_qa,run_qa,search_history,set_ready,spawn_agent,start_mission,stop_agent,stop_mission,suggest_rule') fail(`tools ${tools}`)
const sp = await client.callTool({ name: 'propose_split', arguments: { summary: 'two files', workers: [{ name: 'a', task: 'x' }, { name: 'b', task: 'y' }] } })
if (!JSON.stringify(sp).includes('pending')) fail('propose_split result')
const ig = await client.callTool({ name: 'integrate_mission', arguments: { corrections: ['use tabs'] } })
if (!JSON.stringify(ig).includes('integrated')) fail('integrate_mission result')
const badIg = await client.callTool({ name: 'integrate_mission', arguments: { corrections: 'not a list' } })
if (!badIg.isError) fail('bad corrections accepted')
const st = await client.callTool({ name: 'stop_mission', arguments: { name: 'post-api' } })
if (!JSON.stringify(st).includes('stopped')) fail('stop_mission result')
await client.close()

const hook = await fetch(`${base}/hook`, { method: 'POST', headers: { Authorization: 'Bearer good' }, body: JSON.stringify({ hook_event_name: 'Stop' }) })
if (hook.status !== 204) fail(`hook ${hook.status}`)
const reply = await fetch(`${base}/hook`, { method: 'POST', headers: { Authorization: 'Bearer good' }, body: JSON.stringify({ hook_event_name: 'PreToolUse' }) })
if (reply.status !== 200 || !(await reply.text()).includes('hookSpecificOutput')) fail(`hook reply ${reply.status}`)
const noTok = await fetch(`${base}/hook`, { method: 'POST', body: '{}' })
if (noTok.status !== 401) fail(`no token ${noTok.status}`)
const browser = await fetch(`${base}/hook`, { method: 'POST', headers: { Authorization: 'Bearer good', Origin: 'https://evil.example' }, body: '{}' })
if (browser.status !== 403) fail(`origin ${browser.status}`)

const want = ['integrate agent-1 use tabs', 'hook agent-1 Stop', 'split agent-1 two files 2', 'stopmission agent-1 post-api']
for (const w of want) if (!calls.includes(w)) fail(`missing call ${w}: ${calls}`)
server.close()
console.log('PASS', tools.join(','), '|', calls.join(' | '))
