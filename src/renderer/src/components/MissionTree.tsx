import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MarkerType, ReactFlow, ReactFlowProvider, Background, BackgroundVariant, BaseEdge, Handle, MiniMap, Panel, Position, PanOnScrollMode, useNodesState, useReactFlow, useStore, useStoreApi, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Check, ChevronRight, Circle, CircleDashed, Crown, LoaderCircle, Maximize, TriangleAlert, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { AgentStatus, AgentView, FeedEntry } from '../../../shared/types'
import { agentHumanStatus, type HumanStatus } from '../../../shared/comms'
import { layoutTree, cardSizes } from '../../../shared/tree-layout'
import { cn, formatTokens } from '../lib/utils'
import { IntegratedBadge, useIntegratedFor } from './IntegratedBadge'
import { StatusDot } from './AgentCard'
import { StatusPill } from './StatusPill'
import { HoverDelay, NodeHoverCard, observeStatus } from './NodeHoverCard'

/** `level`: 1 for the coordinator, 2 for a worker or merge agent (its depth in the tree, plus one). */
type AgentNodeData = { kind: 'agent'; agent: AgentView; selected: boolean; parent: string | null; lastLine: string | null; dim: boolean; hit: boolean; tab: boolean; level: number; label: string; fold: { folded: boolean; count: number; toggle: () => void } | null }
type TreeNodeData = AgentNodeData

/** Below this zoom a node shows only a larger dot and its name. */
const SemanticZoom = 0.6
/** Longest name (in characters, middle-shortened with "…") that fits each card style: a full card's name
 *  beside its dot and crown, and the far-zoom cards at their larger type. */
const CardChars = 16
const FarCardChars = 11
// Handles are invisible anchor points; every edge names the one it uses.
const trunkHandle: React.CSSProperties = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0, pointerEvents: 'none', left: cardSizes.stackTrunk }
const hidden: React.CSSProperties = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0, pointerEvents: 'none' }

/** Tree handles (in, out) and message handles on both sides (msg-l, msg-r). */
function Handles(): React.JSX.Element {
  return (
    <>
      <Handle id="in" type="target" position={Position.Top} style={hidden} />
      <Handle id="out" type="source" position={Position.Bottom} style={hidden} />
      <Handle id="stack" type="source" position={Position.Bottom} style={trunkHandle} />
      <Handle id="in-l" type="target" position={Position.Left} style={{ ...hidden, top: cardSizes.cardH / 2 }} />
      <Handle id="msg-l" type="source" position={Position.Left} style={hidden} />
      <Handle id="msg-l" type="target" position={Position.Left} style={hidden} />
      <Handle id="msg-r" type="source" position={Position.Right} style={hidden} />
      <Handle id="msg-r" type="target" position={Position.Right} style={hidden} />
    </>
  )
}

const barColor: Record<AgentView['status'], string> = {
  starting: 'bg-faint',
  working: 'bg-working',
  idle: 'bg-muted-foreground',
  'needs-you': 'bg-needs',
  done: 'bg-done',
  exited: 'bg-exited'
}

function AgentNode({ data }: NodeProps<Node<AgentNodeData>>): React.JSX.Element {
  const a = data.agent
  const integrated = useIntegratedFor(a.name)
  const far = useStore((s) => s.transform[2] < SemanticZoom)
  observeStatus(a.name, a.status)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { if (far) setRect(null) }, [far])
  const hover = {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>): void => {
      const el = e.currentTarget
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setRect(el.getBoundingClientRect()), HoverDelay)
    },
    onMouseLeave: (): void => { clearTimeout(timer.current); setRect(null) }
  }
  const card = rect && !far ? <NodeHoverCard agent={a} rect={rect} parent={data.parent} lastLine={data.lastLine} /> : null
  const roleWord = a.role === 'coordinator' ? 'coordinator' : a.role === 'worker' ? 'worker' : a.role === 'qa' ? 'QA session' : 'merge agent'
  const crashed = a.exitKind === 'crashed'
  const human: HumanStatus = agentHumanStatus(a)
  const state = human.label
  const tokens = a.tokens > 0 ? formatTokens(a.tokens) : '—'
  const item = {
    role: 'treeitem',
    tabIndex: data.tab ? 0 : -1,
    'data-tree-id': a.name,
    'aria-level': data.level,
    'aria-selected': data.selected,
    'aria-label': `${a.name}, ${roleWord}, ${state}`
  } as const
  const base = cn(
    'cursor-pointer border border-border bg-card transition-colors hover:border-border-strong hover:bg-accent',
    a.status === 'needs-you' && !data.selected && 'border-needs/50 bg-needs/10 shadow-[0_0_0_3px] shadow-needs/15 hover:bg-needs/15',
    a.status === 'exited' && !crashed && 'opacity-60',
    crashed && !data.selected && 'border-destructive/50',
    a.status === 'done' && !data.selected && 'opacity-70',
    data.selected && 'border-primary/60 bg-selected shadow-[0_0_0_1px] shadow-primary/25 hover:bg-selected',
    data.hit && 'outline outline-2 outline-offset-1 outline-primary/60',
    data.dim && '!opacity-25'
  )
  return (
    <div
      data-testid="tree-node"
      data-agent={a.name}
      data-status={a.status}
      {...item}
      {...hover}
      style={{ width: cardSizes.cardW, height: cardSizes.cardH }}
      className={cn(base, 'relative rounded-lg py-1.5 pl-3 pr-2', far && 'flex items-center')}
    >
      <span className={cn('absolute inset-y-0 left-0 w-[3px] rounded-l-lg', crashed ? 'bg-destructive' : barColor[a.status])} />
      <Handles />
      <div className="flex min-w-0 items-center gap-1.5">
        {far
          ? <StatusGlyph status={a.status} crashed={crashed} className="size-3.5" />
          : <StatusDot status={a.status} crashed={crashed} />}
        <span title={a.name} className={cn('min-w-0 truncate font-medium', far ? 'text-[17px]' : 'text-[12px]')}>{far ? middle(data.label, FarCardChars) : middle(data.label, CardChars)}</span>
        {a.role === 'qa' && <span className={cn('ml-auto shrink-0 rounded-sm bg-waiting/12 px-1 font-semibold text-waiting ring-1 ring-inset ring-waiting/25', far ? 'text-[13px]' : 'text-[10px] leading-4')} data-testid="qa-label" title="QA session: tests the mission's work">QA</span>}
        {a.role === 'coordinator' && integrated && <IntegratedBadge state={integrated} className="ml-auto" />}
        {a.role === 'coordinator' && <Crown aria-label="coordinator" className={cn(integrated ? '' : 'ml-auto', 'shrink-0 text-muted-foreground', far ? 'size-4' : 'size-3')} />}
        {data.fold && !far && (
          <button
            type="button"
            className="nodrag shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${data.fold.folded ? 'Show' : 'Hide'} ${a.name} workers`}
            title={data.fold.folded ? 'Show workers' : 'Hide workers'}
            aria-expanded={!data.fold.folded}
            onClick={(e) => { e.stopPropagation(); data.fold?.toggle() }}
          >
            <ChevronRight className={cn('size-3 transition-transform', !data.fold.folded && 'rotate-90')} />
          </button>
        )}
      </div>
      {!far && (
        <div className="mt-1 flex min-w-0 items-center gap-2 pl-3.5 text-[10.5px] leading-tight">
          <StatusPill status={human} tree className={cn('min-w-0', crashed && 'border-destructive/50 bg-destructive/10 text-destructive')} />
          {data.fold?.folded && <span className="rounded-sm bg-muted px-1 tabular-nums text-muted-foreground" data-testid="workers-badge">{data.fold.count} {data.fold.count === 1 ? 'worker' : 'workers'}</span>}
          <span className="ml-auto shrink-0 tabular-nums text-faint" data-testid="tokens">{tokens}</span>
        </div>
      )}
      {card}
    </div>
  )
}

/** Shortens a name to `max` characters by keeping its first and last dash-separated words that
 *  fit, so both ends read as words ("refactor…layout"). A single long word, or a first and last
 *  word that cannot both fit, is cut by characters instead. */
function middle(s: string, max: number): string {
  if (s.length <= max) return s
  const words = s.split('-')
  const budget = max - 1 // one character for the ellipsis
  if (words.length < 2 || words[0].length + words[words.length - 1].length > budget) return cutMiddle(s, max)
  let lo = 0 // head = words[0..lo]
  let hi = words.length - 1 // tail = words[hi..]
  let head = words[0]
  let tail = words[hi]
  for (let grew = true; grew; ) {
    grew = false
    if (lo + 1 < hi) {
      const h = words.slice(0, lo + 2).join('-')
      if (h.length + tail.length <= budget) { lo++; head = h; grew = true }
    }
    if (hi - 1 > lo) {
      const t = words.slice(hi - 1).join('-')
      if (head.length + t.length <= budget) { hi--; tail = t; grew = true }
    }
  }
  return `${head}…${tail}`
}

/** Character cut: keeps the start and the end of a name. */
function cutMiddle(s: string, max: number): string {
  if (s.length <= max) return s
  const keep = max - 1
  const tail = Math.ceil(keep * 0.6)
  return `${s.slice(0, keep - tail)}…${s.slice(s.length - tail)}`
}

/** Far zoom hides labels, so each status also has its own shape, not just its colour. */
function StatusGlyph({ status, crashed, className }: { status: AgentStatus; crashed: boolean; className?: string }): React.JSX.Element {
  if (crashed) return <X aria-hidden className={cn('shrink-0 text-destructive', className)} strokeWidth={3} />
  switch (status) {
    case 'needs-you': return <TriangleAlert aria-hidden className={cn('shrink-0 text-needs', className)} />
    case 'done': return <Check aria-hidden className={cn('shrink-0 text-done', className)} strokeWidth={3} />
    case 'working': return <LoaderCircle aria-hidden className={cn('shrink-0 text-working motion-safe:animate-spin', className)} />
    case 'exited': return <X aria-hidden className={cn('shrink-0 text-exited-foreground', className)} />
    case 'starting': return <CircleDashed aria-hidden className={cn('shrink-0 text-faint', className)} />
    case 'idle': return <Circle aria-hidden className={cn('shrink-0 text-muted-foreground', className)} />
  }
}

function edgeStroke(status: AgentStatus): React.CSSProperties | undefined {
  if (status === 'starting') return { strokeDasharray: '3 3' }
  if (status === 'working') return { stroke: 'var(--color-working)' }
  if (status === 'needs-you') return { stroke: 'var(--color-needs)' }
  return undefined
}

/** Workers and merge agents hang in a column under their coordinator. */
const isStacked = (a: AgentView, parent: AgentView): boolean => parent.role === 'coordinator' && a.role !== 'coordinator'

const nodeTypes = { agent: AgentNode }

/** A polyline with each interior corner rounded by up to `r` (never past half of either segment). */
function roundedPath(pts: [number, number][], r = 6): string {
  let d = `M ${pts[0][0]},${pts[0][1]}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]
    const [x, y] = pts[i]
    const [nx, ny] = pts[i + 1]
    const l1 = Math.hypot(x - px, y - py)
    const l2 = Math.hypot(nx - x, ny - y)
    if (!l1 || !l2) { d += ` L ${x},${y}`; continue }
    const k = Math.min(r, l1 / 2, l2 / 2)
    d += ` L ${x + ((px - x) * k) / l1},${y + ((py - y) * k) / l1} Q ${x},${y} ${x + ((nx - x) * k) / l2},${y + ((ny - y) * k) / l2}`
  }
  const last = pts[pts.length - 1]
  return `${d} L ${last[0]},${last[1]}`
}
/** Down from the parent's bottom, across halfway, then down into the child's top. */
function StepEdge({ sourceX, sourceY, targetX, targetY, style, markerEnd }: EdgeProps): React.JSX.Element {
  const my = (sourceY + targetY) / 2
  return <BaseEdge path={roundedPath([[sourceX, sourceY], [sourceX, my], [targetX, my], [targetX, targetY]])} style={style} markerEnd={markerEnd} />
}
/** Down from the parent's trunk, then right into the stacked card: a file-tree elbow. */
function ElbowEdge({ sourceX, sourceY, targetX, targetY, style, markerEnd }: EdgeProps): React.JSX.Element {
  return <BaseEdge path={roundedPath([[sourceX, sourceY], [sourceX, targetY], [targetX, targetY]])} style={style} markerEnd={markerEnd} />
}
const edgeTypes = { step: StepEdge, elbow: ElbowEdge }

const FitPad = 12
/** Lowest zoom the fit goes to, so a wide tree lands whole in the pane (ReactFlow's own floor is 0.3). */
const FitMinZoom = 0.3
/** Room kept clear at the bottom of the pane for the overlays (zoom pill, and the legend above it). */
const FitBottomLegend = 96
const FitBottomZoom = 64

/** The fit used by AutoFit and the Fit button: the whole tree in view, between the pane's edges
 *  and the overlays at the bottom (`bottom` px), never below FitMinZoom. */
function useFit(bottom: number): () => void {
  const { setViewport, getNodesBounds, getNodes } = useReactFlow()
  const store = useStoreApi()
  return useCallback((): void => {
    const { width: W, height: H } = store.getState()
    const b = getNodesBounds(getNodes())
    if (!W || !H || !b.width) return
    const availW = W - 2 * FitPad
    const availH = H - FitPad - bottom
    const zoom = Math.max(FitMinZoom, Math.min(1, availW / b.width, availH / b.height))
    const x = (W - b.width * zoom) / 2 - b.x * zoom
    const y = b.height * zoom > availH ? FitPad - b.y * zoom : FitPad + (availH - b.height * zoom) / 2 - b.y * zoom
    void setViewport({ x, y, zoom }, { duration: 200 })
  }, [setViewport, getNodesBounds, getNodes, store, bottom])
}

/** Refits the view whenever the set of nodes changes, so a new node is never off-screen,
 *  and 150ms after the panel stops changing size (not on every pixel of a drag).
 *  Never zooms below FitMinZoom: a tree taller than the panel is aligned to its top and
 *  scrolls instead. */
function AutoFit({ shape, bottom }: { shape: string; bottom: number }): null {
  const fit = useFit(bottom)
  const width = useStore((s) => s.width)
  const height = useStore((s) => s.height)
  useEffect(() => {
    const t = setTimeout(fit, 30)
    return () => clearTimeout(t)
  }, [shape, fit])
  useEffect(() => {
    const t = setTimeout(fit, 150)
    return () => clearTimeout(t)
  }, [width, height, fit])
  return null
}

const summaryOrder: { status: AgentStatus; label: string }[] = [
  { status: 'needs-you', label: 'needs you' },
  { status: 'working', label: 'working' },
  { status: 'idle', label: 'idle' },
  { status: 'starting', label: 'starting' },
  { status: 'done', label: 'done' },
  { status: 'exited', label: 'exited' }
]

/** Slim strip above the canvas: a count per status (zeros omitted). Click one to highlight those nodes. */
function SummaryBar({ counts, filter, onPick }: { counts: Map<AgentStatus, number>; filter: AgentStatus | null; onPick: (s: AgentStatus) => void }): React.JSX.Element {
  return (
    <div data-testid="tree-summary" className="flex shrink-0 flex-wrap items-center gap-0.5 border-b bg-background px-1.5 py-1">
      {summaryOrder.filter((o) => counts.has(o.status)).map((o) => (
        <button
          key={o.status}
          type="button"
          aria-pressed={filter === o.status}
          title={filter === o.status ? 'Clear highlight (Esc)' : o.status === 'needs-you' ? 'Highlight and jump to the first agent that needs you' : `Highlight ${o.label} agents`}
          onClick={() => onPick(o.status)}
          className={cn(
            'flex h-6 items-center gap-1.5 rounded-md border border-transparent px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            filter === o.status && 'border-border bg-selected text-foreground',
            o.status === 'needs-you' && filter !== o.status && 'text-needs'
          )}
        >
          <StatusDot status={o.status} />
          <span className="tabular-nums font-medium">{counts.get(o.status)}</span>
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

/** Pans and zooms to a node when `focus` changes (zoom never drops below 0.8 so the node is readable). */
function JumpTo({ focus }: { focus: { id: string; n: number } | null }): null {
  const { getNode, setCenter, getZoom } = useReactFlow()
  useEffect(() => {
    if (!focus) return
    const n = getNode(focus.id)
    if (!n) return
    const w = n.width ?? n.measured?.width ?? cardSizes.cardW
    const h = n.height ?? n.measured?.height ?? cardSizes.cardH
    void setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: Math.max(getZoom(), 0.8), duration: 250 })
  }, [focus, getNode, setCenter, getZoom])
  return null
}

const miniColor: Record<AgentStatus, string> = {
  starting: 'var(--color-faint)',
  working: 'var(--color-working)',
  idle: 'var(--color-muted-foreground)',
  'needs-you': 'var(--color-needs)',
  done: 'var(--color-done)',
  exited: 'var(--color-exited)'
}

/** Minimap, shown only when the tree extends past the viewport (live: reads transform, size and node bounds). */
function TreeMiniMap(): React.JSX.Element | null {
  const overflows = useStore((s) => {
    const { width: W, height: H, transform: [tx, ty, z] } = s
    if (!W || !H || !s.nodeLookup.size) return false
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
    for (const n of s.nodeLookup.values()) {
      const { x, y } = n.internals.positionAbsolute
      x1 = Math.min(x1, x); y1 = Math.min(y1, y)
      x2 = Math.max(x2, x + (n.measured.width ?? cardSizes.cardW)); y2 = Math.max(y2, y + (n.measured.height ?? cardSizes.cardH))
    }
    const e = 2
    return x1 * z + tx < -e || y1 * z + ty < -e || x2 * z + tx > W + e || y2 * z + ty > H + e
  })
  if (!overflows) return null
  return (
    <MiniMap
      pannable
      zoomable
      position="bottom-right"
      className="tree-minimap"
      style={{ width: 160, height: 110 }}
      ariaLabel="Mission tree minimap"
      nodeBorderRadius={2}
      nodeStrokeWidth={0}
      maskColor="color-mix(in srgb, var(--color-background) 70%, transparent)"
      nodeColor={(n) => ((n.data as TreeNodeData).agent.exitKind === 'crashed' ? 'var(--color-destructive)' : miniColor[(n.data as TreeNodeData).agent.status])}
      nodeClassName={(n) => ((n.data as TreeNodeData).dim ? 'tree-minimap-dim' : '')}
    />
  )
}

const zoomButton = 'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40'

/** Floating zoom pill: [out] [NN%] [in] | [fit]. Zoom steps and Fit use the same store as the canvas. */
function EdgeLegend(): React.JSX.Element {
  const line = (color: string, dash?: string): React.JSX.Element => (
    <svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" stroke={color} strokeWidth="1" strokeDasharray={dash} /></svg>
  )
  const item = 'flex items-center gap-1.5'
  return (
    <div data-testid="tree-legend" className="flex items-center gap-3 rounded-md border border-border bg-card px-2 py-1 text-[10.5px] text-muted-foreground shadow-sm">
      <span className={item}>{line('var(--color-edge)')}spawned</span>
      <span className={item}>{line('var(--color-done)', '3 3')}message</span>
      <span className={item}>{line('var(--color-destructive)', '3 3')}not sent</span>
    </div>
  )
}

function ZoomControls({ legend, bottom }: { legend: boolean; bottom: number }): React.JSX.Element {
  const { zoomIn, zoomOut } = useReactFlow()
  const fit = useFit(bottom)
  const zoom = useStore((s) => s.transform[2])
  const minZoom = useStore((s) => s.minZoom)
  const maxZoom = useStore((s) => s.maxZoom)
  const atMin = zoom <= minZoom + 1e-3
  const atMax = zoom >= maxZoom - 1e-3
  return (
    <Panel position="bottom-left" className="nopan nowheel nodrag flex flex-col items-start gap-1">
    {legend && <EdgeLegend />}
    <div className="flex items-center gap-0.5 rounded-md border border-border bg-card p-0.5 shadow-sm">
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={atMin} className={zoomButton} onClick={() => void zoomOut({ duration: 150 })}>
        <ZoomOut className="size-3.5" />
      </button>
      <span aria-live="polite" className="min-w-[3.25rem] text-center text-[11px] tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={atMax} className={zoomButton} onClick={() => void zoomIn({ duration: 150 })}>
        <ZoomIn className="size-3.5" />
      </button>
      <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
      <button type="button" aria-label="Fit to view" title="Fit to view" className={zoomButton} onClick={fit}>
        <Maximize className="size-3.5" />
      </button>
    </div>
    </Panel>
  )
}

/** The mission's tree: the coordinator, with its workers (and a merge agent while one runs) under it. With
 *  `showMessages`, the latest messages between agents are drawn as dashed edges (red when
 *  Claude Code said "not sent"). */
function MissionTreeView({ agents: allAgents, feed, selected, onSelect, showMessages }: {
  agents: AgentView[]
  feed: FeedEntry[]
  selected: string | null
  onSelect: (terminalId: string) => void
  showMessages: boolean
}): React.JSX.Element {
  const [folded, setFolded] = useState<Set<string>>(new Set())
  // A coordinator's workers stack in a column under it; a folded one hides them and counts them.
  const { agents, hiddenUnder } = useMemo(() => {
    const byName = new Map(allAgents.map((a) => [a.name, a]))
    const hiddenUnder = new Map<string, number>()
    const agents = allAgents.filter((a) => {
      const p = a.parent ? byName.get(a.parent) : undefined
      if (!p || !isStacked(a, p) || !folded.has(p.name)) return true
      hiddenUnder.set(p.name, (hiddenUnder.get(p.name) ?? 0) + 1)
      return false
    })
    return { agents, hiddenUnder }
  }, [allAgents, folded])
  const [picked, setPicked] = useState<AgentStatus | null>(null)
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null) // selection cleared by a pane click
  // The node that holds keyboard focus (a tree item id); null when focus is outside the tree.
  const [active, setActive] = useState<string | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const counts = useMemo(() => {
    const c = new Map<AgentStatus, number>()
    for (const a of agents) c.set(a.status, (c.get(a.status) ?? 0) + 1)
    return c
  }, [agents])
  // A filter whose status no longer has any agent clears itself.
  const filter = picked && counts.has(picked) ? picked : null
  useEffect(() => {
    if (!filter) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (e.key === 'Escape' && !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) setPicked(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filter])
  const pick = (s: AgentStatus): void => {
    if (filter === s) { setPicked(null); return }
    setPicked(s)
    if (s === 'needs-you') {
      const first = agents.find((a) => a.status === 'needs-you')
      if (first) { onSelect(first.terminalId); setFocus({ id: first.name, n: Date.now() }) }
    }
  }
  const [tip, setTip] = useState<{ x: number; y: number; from: string; to: string; at: number; text: string } | null>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!showMessages) setTip(null) }, [showMessages])
  const showTip = (e: React.MouseEvent, edge: Edge): void => {
    const d = edge.data as { from: string; to: string; at: number; text: string } | undefined
    const r = paneRef.current?.getBoundingClientRect()
    if (!d || !r) return
    const W = 240
    const x = Math.max(4, Math.min(e.clientX - r.left + 12, r.width - W - 4))
    const y = Math.max(4, Math.min(e.clientY - r.top + 14, r.height - 70))
    setTip({ x, y, ...d })
  }
  const starting = agents.length === 1 && agents[0].role === 'coordinator' && agents[0].status === 'starting'
  const bottom = showMessages ? FitBottomLegend : FitBottomZoom

  const { nodes, edges, shape } = useMemo(() => {
    const byName = new Map(agents.map((a) => [a.name, a]))
    const parentOf = (a: AgentView): string | null => (a.parent && byName.has(a.parent) ? a.parent : null)
    const stackedOf = (a: AgentView): AgentView | undefined => { const p = parentOf(a); const pa = p ? byName.get(p) : undefined; return pa && isStacked(a, pa) ? pa : undefined }
    const placed = new Map(layoutTree(agents.filter((a) => !stackedOf(a)).map((a) => ({ id: a.name, parent: parentOf(a) })), cardSizes.cardW + cardSizes.gapX, cardSizes.cardH + cardSizes.gapY).map((p) => [p.id, p]))
    const colY = new Map<string, number>()
    for (const a of agents) {
      const pa = stackedOf(a)
      const pp = pa && placed.get(pa.name)
      if (!pa || !pp) continue
      const y = colY.get(pa.name) ?? pp.y + cardSizes.cardH + cardSizes.stackTop
      colY.set(pa.name, y + cardSizes.cardH + cardSizes.rowGap)
      placed.set(a.name, { id: a.name, x: pp.x + cardSizes.indent, y, depth: pp.depth + 1 })
    }
    const lastLineOf = new Map<string, string>()
    for (const f of feed) if (f.text) lastLineOf.set(f.from, f.text)
    // Roving tab stop: the focused node, else the selected agent, else the coordinator.
    const selectedName = agents.find((a) => a.terminalId === selected)?.name
    const rootName = agents.find((a) => !parentOf(a))?.name
    const tabStop = [active, selectedName, rootName].find((id) => id && placed.has(id))
    const nodes: Node<TreeNodeData>[] = agents.map((a) => {
      const p = placed.get(a.name)
      return {
        id: a.name,
        type: 'agent',
        position: { x: p?.x ?? 0, y: p?.y ?? 0 },
        data: { kind: 'agent', agent: a, selected: a.terminalId === selected, parent: parentOf(a), lastLine: lastLineOf.get(a.name) ?? null, dim: !!filter && a.status !== filter, hit: !!filter && a.status === filter, tab: a.name === tabStop, level: (p?.depth ?? 0) + 1, label: a.name, fold: a.role === 'coordinator' && (hiddenUnder.has(a.name) || allAgents.some((k) => k.parent === a.name && isStacked(k, a))) ? { folded: folded.has(a.name), count: hiddenUnder.get(a.name) ?? 0, toggle: () => setFolded((s) => { const n = new Set(s); if (!n.delete(a.name)) n.add(a.name); return n }) } : null },
        // Fixed size: no node waits on a measurement to be shown.
        width: cardSizes.cardW,
        height: cardSizes.cardH,
        draggable: false,
        connectable: false
      }
    })
    const edges: Edge[] = agents.flatMap((a): Edge[] => {
      const parent = parentOf(a)
      return parent ? [{ id: `tree:${parent}>${a.name}`, source: parent, target: a.name, ...(stackedOf(a) ? { sourceHandle: 'stack', targetHandle: 'in-l', type: 'elbow' } : { sourceHandle: 'out', targetHandle: 'in', type: 'step' }), animated: a.status === 'working', style: edgeStroke(a.status) }] : []
    })
    if (showMessages) {
      const seen = new Set<string>()
      for (const f of [...feed].reverse()) {
        if (f.kind !== 'message' || !f.to || !byName.has(f.from) || !byName.has(f.to)) continue
        const key = `${f.from}>${f.to}`
        if (f.from === f.to || seen.has(key)) continue
        seen.add(key)
        // Side handles keep message curves off the tree lines, which run through tops and bottoms.
        // Same column: loop out on the right. Same row: the facing sides. Across rows: both ends on
        // the side where the lower node sticks out, so the curve goes around the tree, not through it.
        const a = placed.get(f.from)
        const b = placed.get(f.to)
        if (!a || !b) continue
        const dx = b.x - a.x
        const lowerSticksLeft = b.y > a.y ? dx < 0 : dx > 0
        let sourceHandle = 'msg-r'
        let targetHandle = 'msg-r'
        if (Math.abs(dx) < cardSizes.cardW / 2) { /* same column */ }
        else if (b.y === a.y) { sourceHandle = dx > 0 ? 'msg-r' : 'msg-l'; targetHandle = dx > 0 ? 'msg-l' : 'msg-r' }
        else if (lowerSticksLeft) { sourceHandle = 'msg-l'; targetHandle = 'msg-l' }
        const failed = f.status === 'failed'
        edges.push({
          id: `msg:${f.id}`, source: f.from, target: f.to, sourceHandle, targetHandle, type: 'default', zIndex: 1,
          interactionWidth: 18, data: { from: f.from, to: f.to, at: f.at, text: f.text },
          className: cn('message', failed && 'failed'), style: { opacity: 0.55 }, animated: true,
          label: failed ? 'not sent' : undefined,
          labelStyle: { fill: 'var(--color-destructive)', fontSize: 10 },
          labelBgStyle: { fill: 'var(--color-background)', fillOpacity: 0.95 },
          labelBgPadding: [3, 1], labelBgBorderRadius: 3
        })
      }
    }
    return { nodes, edges, shape: nodes.map((n) => `${n.id}@${n.position.x},${n.position.y}`).join(',') }
  }, [agents, allAgents, hiddenUnder, folded, feed, selected, showMessages, filter, active])

  // Focus mode: hovered node wins, else the selected one (unless the pane was clicked).
  const selectedName = selected && dismissed !== selected ? agents.find((a) => a.terminalId === selected)?.name ?? null : null
  const focusId = hovered ?? selectedName
  const focusSet = useMemo(() => {
    if (!focusId || !nodes.some((n) => n.id === focusId)) return null
    const set = new Set<string>([focusId])
    const parentOfId = new Map<string, string>()
    for (const e of edges) if (e.id.startsWith('tree:')) parentOfId.set(e.target, e.source)
    for (let p = parentOfId.get(focusId); p && !set.has(p); p = parentOfId.get(p)) set.add(p)
    for (const e of edges) {
      if (e.id.startsWith('tree:') && e.source === focusId) set.add(e.target)
      else if (e.id.startsWith('msg:')) {
        if (e.source === focusId) set.add(e.target)
        else if (e.target === focusId) set.add(e.source)
      }
    }
    return set
  }, [focusId, nodes, edges])
  const shownEdges = useMemo(() => {
    if (!focusSet || !focusId) return edges
    return edges.map((e): Edge => {
      const msg = e.id.startsWith('msg:')
      const touches = e.source === focusId || e.target === focusId
      if (msg && touches) {
        const color = e.className?.includes('failed') ? 'var(--color-destructive)' : 'var(--color-primary)'
        return {
          ...e,
          className: cn(e.className, 'focus-hot'),
          style: { ...e.style, opacity: 1 },
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
          zIndex: 2
        }
      }
      const keep = !msg && focusSet.has(e.source) && focusSet.has(e.target)
      return keep ? e : { ...e, className: cn(e.className, 'focus-dim') }
    })
  }, [edges, focusSet, focusId])

  // Nodes live in React Flow state. Each update keeps what React Flow already knows about a
  // node (its measurement) and changes only position, size and data. Replacing node objects on
  // every status change could leave nodes unmeasured, and hidden, after bursts of updates.
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node<TreeNodeData>>(nodes)
  useEffect(() => {
    setRfNodes((prev) => nodes.map((n) => {
      const p = prev.find((x) => x.id === n.id)
      const className = focusSet && !focusSet.has(n.id) ? 'focus-dim' : undefined
      return p && p.type === n.type ? { ...p, position: n.position, width: n.width, height: n.height, data: n.data, className } : { ...n, className }
    }))
  }, [nodes, focusSet, setRfNodes])

  // Keyboard map over the nodes on screen. Siblings run in layout order (top to bottom, then left to right).
  const nav = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const parentOfNode = (n: Node<TreeNodeData>): string | null => (n.data.parent && byId.has(n.data.parent) ? n.data.parent : null)
    const kids = new Map<string | null, Node<TreeNodeData>[]>()
    for (const n of nodes) { const p = parentOfNode(n); kids.set(p, [...(kids.get(p) ?? []), n]) }
    for (const list of kids.values()) list.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    /** The node an arrow key moves to: Up = parent, Down = first child, Left/Right = previous/next sibling. */
    const move = (id: string, key: string): string | null => {
      const node = byId.get(id)
      if (!node) return null
      const parent = parentOfNode(node)
      const sibs = kids.get(parent) ?? []
      const i = sibs.indexOf(node)
      switch (key) {
        case 'ArrowUp': return parent
        case 'ArrowDown': return kids.get(id)?.[0]?.id ?? null
        case 'ArrowLeft': return i > 0 ? sibs[i - 1].id : null
        case 'ArrowRight': return i >= 0 && i < sibs.length - 1 ? sibs[i + 1].id : null
        default: return null
      }
    }
    return { byId, move }
  }, [nodes])

  /** Keyboard: arrows move focus (and selection); Enter selects; Esc clears focus and the status highlight. */
  const onTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const el = (e.target as Element).closest<HTMLElement>('[data-tree-id]')
    if (e.key === 'Escape') {
      if (!active && !filter) return
      e.preventDefault()
      setPicked(null)
      setActive(null)
      el?.blur()
      return
    }
    const id = el?.dataset.treeId
    const node = id ? nav.byId.get(id) : undefined
    if (!id || !node) return
    if (e.key === 'Enter') {
      e.preventDefault()
      onSelect(node.data.agent.terminalId)
      return
    }
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    const next = nav.move(id, e.key)
    if (!next) return
    const target = nav.byId.get(next)
    if (target) onSelect(target.data.agent.terminalId)
    setFocus({ id: next, n: Date.now() })
    treeRef.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(next)}"]`)?.focus({ preventScroll: true })
  }
  // Whatever takes DOM focus becomes the active node, so the roving tab stop follows the focus.
  const onTreeFocus = (e: React.FocusEvent<HTMLDivElement>): void => {
    const id = (e.target as Element).closest<HTMLElement>('[data-tree-id]')?.dataset.treeId
    if (id) setActive(id)
  }

  if (starting) {
    return <div className="p-4 text-xs text-muted-foreground" data-testid="tree-empty">Starting the coordinator…</div>
  }
  return (
    <div className="flex h-full flex-col">
    <SummaryBar counts={counts} filter={filter} onPick={pick} />
    <div ref={paneRef} className="relative min-h-0 flex-1">
    {tip && showMessages && (
      <div data-testid="edge-tip" style={{ left: tip.x, top: tip.y, width: 240 }} className="pointer-events-none absolute z-20 rounded-md border border-border bg-card px-2 py-1.5 text-[11px] shadow-md">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate font-medium">{tip.from} → {tip.to}</span>
          <span className="shrink-0 tabular-nums text-faint">{new Date(tip.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        {tip.text && <div className="mt-0.5 break-words text-muted-foreground">{tip.text.length > 60 ? `${tip.text.slice(0, 60)}…` : tip.text}</div>}
      </div>
    )}
    <div ref={treeRef} role="tree" aria-label="Mission tree" onKeyDown={onTreeKeyDown} onFocus={onTreeFocus} className="relative h-full">
    <ReactFlowProvider>
    <AutoFit shape={shape} bottom={bottom} />
    <JumpTo focus={focus} />
    <ReactFlow
      nodes={rfNodes}
      onNodesChange={onNodesChange}
      edges={shownEdges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeMouseEnter={(_e, n) => setHovered(n.id)}
      onNodeMouseLeave={() => setHovered(null)}
      onPaneClick={() => { setHovered(null); setDismissed(selected) }}
      onEdgeMouseEnter={showTip}
      onEdgeMouseMove={showTip}
      onEdgeMouseLeave={() => setTip(null)}
      onMoveStart={() => setTip(null)}
      onNodeClick={(_e, n) => { setDismissed(null); onSelect(n.data.agent.terminalId) }}
      fitView
      fitViewOptions={{ padding: 0.1, minZoom: FitMinZoom, maxZoom: 1 }}
      minZoom={0.3}
      maxZoom={1.5}
      panOnScroll
      panOnScrollMode={PanOnScrollMode.Vertical}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      proOptions={{ hideAttribution: true }}
      colorMode="dark"
    >
      <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--color-border)" />
      <ZoomControls legend={showMessages} bottom={bottom} />
      <TreeMiniMap />
    </ReactFlow>
    </ReactFlowProvider>
    </div>
    </div>
    </div>
  )
}

/** Memoized: the App re-renders on every push; the tree only needs the ones that change it. */
export const MissionTree = memo(MissionTreeView)
