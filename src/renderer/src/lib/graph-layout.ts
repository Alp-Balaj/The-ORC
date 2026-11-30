import type { OverviewCommit } from '../../../shared/overview-types'

/** One commit's row in the git graph. Lanes are column indexes, left to right. */
export interface GraphRow {
  /** The lane of the commit's dot. */
  lane: number
  /** Lanes that carry a line from the row above into this commit (the dot's own lane included when it was expected). */
  inTop: number[]
  /** Lanes that carry a line from this commit down to a parent (the dot's own lane included for a straight first parent). */
  outBottom: number[]
  /** Lanes that run straight through the row, not touching the dot. */
  through: number[]
}

export interface GraphLayout {
  rows: GraphRow[]
  /** Widest lane count across all rows, for a fixed gutter width. */
  lanes: number
}

/**
 * Standard lane assignment over commits in log order (newest first).
 * `expect[i]` is the sha whose row will draw a line down lane i, or null when that lane is free.
 */
export function layoutGraph(commits: OverviewCommit[]): GraphLayout {
  const expect: (string | null)[] = []
  const rows: GraphRow[] = []
  let lanes = 1

  for (const c of commits) {
    const hits: number[] = []
    expect.forEach((sha, i) => {
      if (sha === c.sha) hits.push(i)
    })

    let lane = hits.length > 0 ? hits[0] : expect.indexOf(null)
    if (lane < 0) {
      lane = expect.length
      expect.push(null)
    }

    const through: number[] = []
    expect.forEach((sha, i) => {
      if (sha !== null && sha !== c.sha) through.push(i)
    })

    // Every lane that was waiting for this commit ends here.
    for (const h of hits) expect[h] = null

    const outBottom: number[] = []
    c.parents.forEach((p, k) => {
      let at = expect.indexOf(p)
      if (at < 0) {
        if (k === 0) at = lane
        else {
          at = expect.indexOf(null)
          if (at < 0) {
            at = expect.length
            expect.push(null)
          }
        }
        expect[at] = p
      }
      if (!outBottom.includes(at)) outBottom.push(at)
    })

    rows.push({ lane, inTop: hits, outBottom, through })
    lanes = Math.max(lanes, lane + 1, ...hits.map((h) => h + 1), ...outBottom.map((o) => o + 1), ...through.map((t) => t + 1))
    while (expect.length > 0 && expect[expect.length - 1] === null) expect.pop()
  }

  return { rows, lanes }
}
