/** Lays a mission's agents out as a top-down tree: parents above children, leaves spread
 *  left to right, each parent centred over its children. Pure, so it is unit-tested. */
export interface TreeInput {
  id: string
  parent: string | null
}

export interface Placed {
  id: string
  x: number
  y: number
  depth: number
}

export function layoutTree(nodes: TreeInput[], gapX = 148, gapY = 92): Placed[] {
  const ids = new Set(nodes.map((n) => n.id))
  const children = new Map<string | null, string[]>()
  for (const n of nodes) {
    // A node whose parent is unknown is treated as a root, so nothing disappears.
    const p = n.parent && ids.has(n.parent) ? n.parent : null
    children.set(p, [...(children.get(p) ?? []), n.id])
  }
  const out = new Map<string, Placed>()
  let nextLeaf = 0
  const place = (id: string, depth: number, seen: Set<string>): number => {
    if (seen.has(id)) return nextLeaf * gapX // cycle guard
    seen.add(id)
    const kids = children.get(id) ?? []
    let x: number
    if (kids.length === 0) x = nextLeaf++ * gapX
    else {
      const xs = kids.map((k) => place(k, depth + 1, seen))
      x = (Math.min(...xs) + Math.max(...xs)) / 2
    }
    out.set(id, { id, x, y: depth * gapY, depth })
    return x
  }
  for (const root of children.get(null) ?? []) place(root, 0, new Set())
  return nodes.map((n) => out.get(n.id)!).filter(Boolean)
}

export interface Sized extends Placed {
  w: number
  h: number
}

/** Sizes for layoutStacked. Card: coordinator and leads (depth 0 and 1). Row: the slim
 *  two-line node for everything deeper; rows end flush with the lead card's right edge. `trunk`: how far in from a parent's left edge the
 *  line down into its stacked children runs; `indent` keeps each child's left edge right of
 *  that line, so the elbow (down, then right) never doubles back. */
export const stackSizes = { cardW: 148, cardH: 66, rowH: 40, gapX: 14, gapY: 36, rowGap: 6, indent: 14, trunk: 7, stackTop: 10 }

/** How many leads sit in one row so the group is at least `zoom` wide in a pane `usableWidth` px
 *  wide: wraps the leads onto more rows when a single row would make the fit too small to read. */
export function leadColumns(usableWidth: number, zoom: number, s = stackSizes): number {
  return Math.max(1, Math.floor((usableWidth / zoom - s.cardW) / (s.cardW + s.gapX)) + 1)
}

/** The "stacked graph": depth 0 and 1 (coordinator and leads) are laid out as a tree, side by
 *  side; everything below a lead goes in one vertical column under it, each depth indented a
 *  step further. Width grows with the number of leads, not workers. When a coordinator has more
 *  leads than `cols` fit in a row, they wrap onto rows below (each row's columns line up under
 *  one another, and the next row starts below the tallest column above it). Positions are top-left
 *  corners. Pure. */
export function layoutStacked(nodes: TreeInput[], s = stackSizes, cols = Infinity): Sized[] {
  const depth = new Map(layoutTree(nodes).map((p) => [p.id, p.depth]))
  const top = nodes.filter((n) => (depth.get(n.id) ?? 0) <= 1)
  const order = new Map(layoutTree(top).map((p) => [p.id, p.x]))
  const byOrder = (a: string, b: string): number => (order.get(a) ?? 0) - (order.get(b) ?? 0)
  const pitch = s.cardW + s.gapX
  const ids = new Set(nodes.map((n) => n.id))
  const children = new Map<string, string[]>()
  for (const n of nodes) if (n.parent && ids.has(n.parent)) children.set(n.parent, [...(children.get(n.parent) ?? []), n.id])
  const out = new Map<string, Sized>()
  // Places a lead's workers in one column under it and returns the column's bottom edge.
  const column = (lead: Sized): number => {
    let y = lead.y + s.cardH + s.stackTop
    let bottom = lead.y + s.cardH
    const seen = new Set([lead.id])
    const walk = (id: string, d: number): void => {
      for (const kid of children.get(id) ?? []) {
        if (seen.has(kid)) continue
        seen.add(kid)
        const inset = s.indent * (d - 1)
        out.set(kid, { id: kid, x: lead.x + inset, y, depth: d, w: Math.max(60, s.cardW - inset), h: s.rowH })
        bottom = y + s.rowH
        y += s.rowH + s.rowGap
        walk(kid, d + 1)
      }
    }
    walk(lead.id, 2)
    return bottom
  }
  // Each coordinator with its leads, side by side; its leads fill rows of `c` columns.
  const roots = top.filter((n) => (depth.get(n.id) ?? 0) === 0).map((n) => n.id).sort(byOrder)
  let cursor = 0
  for (const root of roots) {
    const leads = (children.get(root) ?? []).filter((id) => depth.get(id) === 1).sort(byOrder)
    const c = Math.max(1, Math.min(cols, leads.length))
    const groupW = (c - 1) * pitch + s.cardW
    out.set(root, { id: root, x: cursor + (groupW - s.cardW) / 2, y: 0, depth: 0, w: s.cardW, h: s.cardH })
    let rowTop = s.cardH + s.gapY
    for (let r = 0; r * c < leads.length; r++) {
      let rowBottom = rowTop + s.cardH
      leads.slice(r * c, r * c + c).forEach((id, k) => {
        const lead = { id, x: cursor + k * pitch, y: rowTop, depth: 1, w: s.cardW, h: s.cardH }
        out.set(id, lead)
        rowBottom = Math.max(rowBottom, column(lead))
      })
      rowTop = rowBottom + s.gapY
    }
    cursor += groupW + s.gapX
  }
  return nodes.map((n) => out.get(n.id)!).filter(Boolean)
}
