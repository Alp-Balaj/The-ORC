/** Overview screen: git history for the repo home, computed read-only in the main process. */
export interface OverviewRef {
  name: string
  /** 'main' = the repo's main branch, 'orc' = ORC/integration branch, 'mission' = mission/<mission> (or legacy orc/<mission>/...), 'lead' = legacy worker branch (orc/<mission>/<agent>), 'other' */
  kind: 'main' | 'orc' | 'mission' | 'lead' | 'other' | 'tag'
  head: boolean
}
export interface OverviewCommit {
  sha: string
  short: string
  parents: string[]
  subject: string
  /** Epoch ms (author date). */
  at: number
  author: string
  refs: OverviewRef[]
  /** From the Mission: / ORC-Agent: trailers, else null. */
  mission: string | null
  agent: string | null
}
export interface OverviewLog {
  commits: OverviewCommit[]
  /** More commits exist past this page. */
  hasMore: boolean
  /** Branch names in lane-color order for the legend. */
  branches: OverviewRef[]
}
export interface OverviewFile { path: string; added: number; removed: number; binary: boolean }
export interface OverviewCommitDetail {
  sha: string
  short: string
  subject: string
  body: string
  author: string
  at: number
  parents: string[]
  files: OverviewFile[]
  mission: string | null
  agent: string | null
}
