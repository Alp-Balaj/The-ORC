import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { QaFinding } from '../shared/types.ts'

export interface HookEvent {
  hook_event_name: string
  session_id?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  message?: string
  prompt?: string
  tool_response?: unknown
  transcript_path?: string
  notification_type?: string
  [key: string]: unknown
}

/** What the control server needs from the mission layer. The token identifies
 *  the calling agent, so a request can only ever act as that agent. */
export interface ControlHandlers {
  agentForToken(token: string): string | null
  /** Coordinator only: starts a worker session (own worktree and branch) with `task` as its first prompt. */
  spawnAgent(caller: string, name: string, task: string, images?: string[]): Promise<string>
  /** Workers and merge agents: returns the reply for the caller (a coordinator is pointed to SendMessage). */
  reportDone(caller: string, summary: string, extra?: { done?: string; left?: string; needsFromHuman?: string }): string
  /** report_done `screenshots`: copies a worker's after-screenshots where the Verifier reads them. */
  saveScreenshots?(caller: string, paths: string[]): Promise<string>
  askHuman(caller: string, question: string, options?: string[], scopeChange?: boolean): void
  /** Coordinator only: ends a finished worker's session. Returns the reply for the caller. */
  stopAgent(caller: string, name: string, reason: string | null): string
  /** Plan check: the coordinator's proposed worker split (name + task each). */
  proposeSplit(caller: string, summary: string, workers: { name: string; task: string }[]): string
  /** Coordinator only: integrate the caller's mission into the repo's ORC branch. */
  integrateMission(caller: string, corrections?: string[]): Promise<string>
  setReady(caller: string, ready: boolean, reason: string | null): string
  /** Coordinator only: starts a QA session on the mission's current work. Returns at once. */
  runQaTool(caller: string, focus: string | null): Promise<string>
  /** QA sessions only: records the verdict; The ORC then ends the session and tells the coordinator. */
  reportQa(caller: string, verdict: 'pass' | 'fail', summary: string, findings: QaFinding[]): string
  /** Returns the hook's stdout (JSON for Claude Code), or null for none. */
  hookEvent(caller: string, event: HookEvent): string | null
}

/** The server's full handler set: the mission layer's, plus what index.ts answers itself. */
export type CallerRole = 'coordinator' | 'worker' | 'merger' | 'qa' | 'main'

export interface ServerHandlers extends ControlHandlers {
  /** Coordinator only: suggests a change to the global rules file; the human accepts or dismisses it. */
  suggestRule(caller: string, input: { op: unknown; line?: unknown; text?: unknown; why?: unknown }): string
  /** The caller's role, or null when it cannot be resolved (then all tools are offered). */
  roleOf(caller: string): CallerRole | null
  /** Full-text search over the caller's mission records and its repo's docs/. */
  searchHistory(caller: string, query: string, limit: number | null): string
  /** Coordinator only: appends tasks to the caller's space backlog queue. */
  addToQueue(caller: string, tasks: { title: string; details?: string }[]): Promise<string> | string
  /** Main session only: a read-only overview of every mission and space. */
  listMissions(caller: string): Promise<string> | string
  /** Main session only: starts a mission in a space with the main session's permission mode. */
  startMission(caller: string, repoPath: string, name: string, brief: string, opts?: { readOnly?: boolean; reportPath?: string }): Promise<string>
  /** Main session only: merges the repo's ORC branch into main after the human confirms. */
  mergeToMain(caller: string): Promise<string>
  /** Main session only: pushes a branch (null: the main branch) after the human confirms. */
  pushBranch(caller: string, branch: string | null): Promise<string>
  /** Main session only: stops a mission's coordinator and workers for good, after the human confirms. */
  stopMission(caller: string, name: string): Promise<string>
  /** Main session only: what is waiting on the human, running and done across all missions. */
  missionsSummary(caller: string): Promise<string> | string
}

const MaxBody = 1024 * 1024

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MaxBody) {
        reject(new Error('body too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function bearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization
  return h?.startsWith('Bearer ') ? h.slice(7) : null
}

function text(t: string): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: t }] }
}

/** Tools each role sees (fewer definitions = fewer tokens per turn). Runtime checks in the
 *  handlers stay as a backstop. A null role (unresolvable caller) gets every tool. */
const RoleTools: Record<CallerRole, ReadonlySet<string>> = {
  coordinator: new Set(['spawn_agent', 'ask_human', 'stop_agent', 'propose_split', 'integrate_mission', 'set_ready', 'search_history', 'add_to_queue', 'suggest_rule', 'run_qa']),
  worker: new Set(['report_done', 'ask_human', 'search_history']),
  merger: new Set(['report_done', 'ask_human', 'search_history']),
  qa: new Set(['report_qa', 'ask_human', 'search_history']),
  main: new Set(['ask_human', 'search_history', 'list_missions', 'start_mission', 'merge_to_main', 'push', 'missions_summary', 'stop_mission'])
}

function buildMcp(caller: string, h: ServerHandlers): McpServer {
  const server = new McpServer({ name: 'orc', version: '0.0.1' })
  const role = h.roleOf(caller)
  const allowed = role ? RoleTools[role] : null
  const registerAll = server.registerTool.bind(server) as (name: string, ...rest: unknown[]) => unknown
  // Shadow registerTool so tools outside the caller's role are never advertised.
  ;(server as unknown as { registerTool: unknown }).registerTool = (name: string, ...rest: unknown[]) =>
    !allowed || allowed.has(name) ? registerAll(name, ...rest) : undefined
  server.registerTool(
    'spawn_agent',
    {
      description:
        'Coordinator only: start a worker (a new Claude Code session you can message, in its own git worktree and branch) with `task` as its first prompt. Returns its session name.',
      inputSchema: {
        name: z
          .string()
          .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
          .describe('Kebab-case, unique in mission'),
        task: z.string().min(1).describe('Self-contained task incl. the files it owns and a "Done means:" list'),
        images: z
          .array(z.string())
          .max(10)
          .optional()
          .describe('Screenshots the human pasted that this worker needs: "#1" for [Image #1] (or the path in "[Image: source: <path>]"). The ORC copies them where the worker and the Verifier can Read them.')
      }
    },
    async ({ name, task, images }) => text(await h.spawnAgent(caller, name, task, images))
  )
  server.registerTool(
    'report_done',
    {
      description: 'Workers: your task is finished (The ORC commits your worktree and merges it into the mission branch). Merge agents: the conflict resolution is done. Coordinators never call this: they SendMessage their report to Main.',
      inputSchema: {
        summary: z.string().min(1).describe('What changed, few lines'),
        done: z.string().optional().describe('What is finished (defaults to summary)'),
        left: z.string().optional().describe('What is not done or was skipped'),
        needs_from_human: z.string().optional().describe('What you need from the human: a review, a decision, a check. Omit if nothing'),
        screenshots: z
          .array(z.string())
          .max(10)
          .optional()
          .describe('Paths of screenshots you took of the changed screen (your visual check). The Verifier looks at them.')
      }
    },
    async ({ summary, done, left, needs_from_human, screenshots }) => {
      // Copied before the report, so the Verifier (run later, on integrate) finds them.
      const saved = screenshots?.length && h.saveScreenshots ? await h.saveScreenshots(caller, screenshots) : ''
      return text(h.reportDone(caller, summary, { done, left, needsFromHuman: needs_from_human }) + saved)
    }
  )
  server.registerTool(
    'ask_human',
    {
      description: 'Ask the human something you cannot resolve. End your turn after.',
      inputSchema: {
        question: z.string().min(1),
        options: z.array(z.string().min(1)).max(6).optional().describe('Short suggested answers shown as buttons; the human can still type their own'),
        scope_change: z.boolean().optional().describe('true when asking approval for work BEYOND the brief (new feature, migration/schema change, deleting files, layout change, analysis -> implementation). The answer is recorded as a scope sign-off and shown to the Verifier. Do that work only after approval.')
      }
    },
    async ({ question, options, scope_change }) => {
      h.askHuman(caller, question, options, scope_change === true)
      return text('Shown to the human. Their answer will be typed into this session. End your turn now.')
    }
  )
  server.registerTool(
    'stop_agent',
    {
      description:
        'Coordinator only: end a finished worker\'s session (after its report_done and merge). Worktree/branch kept; it cannot be messaged again. Refused while its work is committing or in conflict.',
      inputSchema: {
        name: z.string().min(1).describe('Worker name'),
        reason: z.string().optional().describe('Why (shown in feed)')
      }
    },
    async ({ name, reason }) => text(h.stopAgent(caller, name, reason ?? null))
  )
  server.registerTool(
    'propose_split',
    {
      description:
        'Coordinator only, plan-check missions: propose the split (the workers and the files each owns) before spawning any worker. Returns "pending"; the human\'s decision arrives as a [The ORC] message. End your turn.',
      inputSchema: {
        summary: z.string().min(1).describe('The approach, one line'),
        workers: z
          .array(z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), task: z.string().min(1) }))
          .min(1)
          .max(12)
          .describe('Planned workers: name + the files and task each owns')
      }
    },
    async ({ summary, workers }) => text(h.proposeSplit(caller, summary, workers))
  )
  server.registerTool(
    'suggest_rule',
    {
      description:
        'Coordinator only: suggest a line for the global rules file that every session reads (max 10 lines). op add appends; replace/drop need the line number. Returns "pending" at once; The human accepts or dismisses it, and a [The ORC] message follows. Never assume the rule is saved until then.',
      inputSchema: {
        op: z.enum(['add', 'replace', 'drop']),
        line: z.number().int().min(1).max(10).optional().describe('Current line number (replace, drop)'),
        text: z.string().max(400).optional().describe('The rule, one line (add, replace)'),
        why: z.string().max(300).optional().describe('Why, one line')
      }
    },
    async (input) => text(h.suggestRule(caller, input))
  )
  server.registerTool(
    'integrate_mission',
    {
      description:
        'Coordinator only: when every subagent has returned and the checks pass, commit the mission worktree and integrate the mission into the repo\'s ORC branch (not main). Returns the result: the Verifier runs first (its verdict arrives as a [The ORC] message, then call again); in a checkpointed mission the human reviews the diff first. Or "pending" on conflict (a [The ORC] message follows). Also pass `corrections`: what the human corrected, steered or sent back during the mission, one line each (the correction and the lesson), only things worth remembering; [] if none. It goes into the mission record. If you omit it and the mission had steering, the first call returns them for you to curate and does not integrate.',
      inputSchema: { corrections: z.array(z.string().max(300)).max(12).optional().describe('Curated corrections, one line each; [] if none') }
    },
    async ({ corrections }) => text(await h.integrateMission(caller, corrections))
  )
  server.registerTool(
    'run_qa',
    {
      description:
        'Coordinator only, optional, on demand: start a QA session that tests the mission\'s current work (in your worktree) with the repo\'s free checks. Returns at once; the verdict and findings arrive later as an [The ORC] message. One run at a time.',
      inputSchema: { focus: z.string().optional().describe('What the QA session should concentrate on') }
    },
    async ({ focus }) => text(await h.runQaTool(caller, focus?.trim() || null))
  )
  server.registerTool(
    'report_qa',
    {
      description: 'QA sessions only: end your QA run with the verdict. Call exactly once; The ORC then ends your session.',
      inputSchema: {
        verdict: z.enum(['pass', 'fail']),
        summary: z.string().min(1).describe('What you ran and what passed, few lines'),
        findings: z
          .array(z.object({ severity: z.enum(['high', 'medium', 'low']), title: z.string().min(1), detail: z.string() }))
          .max(30)
          .describe('One entry per problem found ([] if none)')
      }
    },
    async ({ verdict, summary, findings }) => text(h.reportQa(caller, verdict, summary, findings))
  )
  server.registerTool(
    'set_ready',
    {
      description:
        'Coordinator only: hold or release the mission\'s "Ready to integrate" state. Call with ready:false when new requests arrive from the human after the mission looked finished; call with ready:true once that work is done and merged. A successful integrate_mission clears the hold too.',
      inputSchema: { ready: z.boolean(), reason: z.string().optional().describe('Why it is held, one line') }
    },
    async ({ ready, reason }) => text(h.setReady(caller, ready, reason ?? null))
  )
  server.registerTool(
    'search_history',
    {
      description:
        'BM25 search of past ORC mission records and the repo\'s docs/ (PLAN, HANDOFF, ADRs). Returns short ranked snippets. ' +
        'Use BEFORE reading records/docs in full; read a file only if a snippet is not enough. Code is not indexed.',
      inputSchema: {
        query: z.string().min(1).describe('Keywords'),
        limit: z.number().int().min(1).max(25).optional().describe('Max snippets')
      }
    },
    async ({ query, limit }) => text(h.searchHistory(caller, query, limit ?? null))
  )
  server.registerTool(
    'add_to_queue',
    {
      description:
        "Coordinator only. Append tasks to the space's backlog queue; each becomes a mission run after this one.",
      inputSchema: {
        tasks: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(200).describe('The task'),
              details: z.string().optional().describe('Brief')
            })
          )
          .min(1)
          .max(20)
      }
    },
    async ({ tasks }) => text(await h.addToQueue(caller, tasks))
  )
  server.registerTool(
    'list_missions',
    {
      description:
        'Main session only. Read-only overview of all missions and spaces (state, subagents, branches, integration status).',
      inputSchema: {}
    },
    async () => text(await h.listMissions(caller))
  )
  server.registerTool(
    'start_mission',
    {
      description:
        'Main session only, only when the human asked: start a mission in a space (repoPath = space root from list_missions).',
      inputSchema: {
        repoPath: z.string().min(1).describe('Space root'),
        name: z
          .string()
          .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
          .describe('Kebab-case, unique across spaces'),
        brief: z.string().min(1).describe('Self-contained brief'),
        read_only: z.boolean().optional().describe('true: read-only mission (analysis/audit; no code changes, enforced by The ORC; only the human can lift it). Set it only as the human asked. If the brief says "analysis only"/"no code changes" and this is omitted, the mission is NOT started: ask the human, then call again with read_only true (or false if they say it may change code).'),
        report_path: z.string().optional().describe('Read-only missions: repo-relative folder the report may be written to. Default docs/audit/')
      }
    },
    async ({ repoPath, name, brief, read_only, report_path }) => text(await h.startMission(caller, repoPath, name, brief, { readOnly: read_only, reportPath: report_path }))
  )
  server.registerTool(
    'stop_mission',
    {
      description:
        'Main session only, only when the human asks: stops a mission for good (coordinator and its subagents; not resumed on launch) and writes its history record with outcome "stopped". The human confirms in the app first; the result may be "cancelled by human".',
      inputSchema: { name: z.string().min(1).describe('Mission name (from list_missions)') }
    },
    async ({ name }) => text(await h.stopMission(caller, name))
  )
  server.registerTool(
    'merge_to_main',
    {
      description:
        'Main session only, only when the human asks: merges the repo\'s ORC branch into main. The human confirms in the app first; the result may be "cancelled by human".',
      inputSchema: {}
    },
    async () => text(await h.mergeToMain(caller))
  )
  server.registerTool(
    'push',
    {
      description:
        'Main session only, only when the human asks: pushes main (or the given branch) to the remote. The human confirms in the app first; the result may be "cancelled by human". Never forced.',
      inputSchema: {
        branch: z.string().min(1).optional().describe('Branch to push; default the main branch')
      }
    },
    async ({ branch }) => text(await h.pushBranch(caller, branch ?? null))
  )
  server.registerTool(
    'missions_summary',
    {
      description:
        'Main session only. Across all missions: what is WAITING ON YOU (the human), RUNNING, and DONE.',
      inputSchema: {}
    },
    async () => text(await h.missionsSummary(caller))
  )
  return server
}

export class ControlServer {
  private server: Server | null = null
  private readonly handlers: ServerHandlers

  constructor(handlers: ServerHandlers) {
    this.handlers = handlers
  }

  async listen(): Promise<number> {
    this.server = createServer((req, res) => void this.route(req, res))
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve))
    return (this.server.address() as AddressInfo).port
  }

  close(): void {
    this.server?.close()
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      // Browsers attach Origin; Claude Code and curl don't. Refusing any Origin keeps web pages out.
      if (req.headers.origin) return end(res, 403, 'forbidden')
      const token = bearer(req)
      const caller = token ? this.handlers.agentForToken(token) : null
      if (!caller) return end(res, 401, 'unauthorized')

      const url = req.url ?? ''
      if (url === '/hook' && req.method === 'POST') {
        const event = JSON.parse(await readBody(req)) as HookEvent
        const out = this.handlers.hookEvent(caller, event)
        if (!out) return end(res, 204, '')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(out)
        return
      }
      if (url === '/mcp') {
        if (req.method !== 'POST') return end(res, 405, 'method not allowed')
        const body = JSON.parse(await readBody(req))
        const mcp = buildMcp(caller, this.handlers)
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true
        })
        res.on('close', () => {
          void transport.close()
          void mcp.close()
        })
        await mcp.connect(transport)
        await transport.handleRequest(req, res, body)
        return
      }
      end(res, 404, 'not found')
    } catch (err) {
      if (!res.headersSent) end(res, 400, String(err))
    }
  }
}

function end(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain' })
  res.end(body)
}
