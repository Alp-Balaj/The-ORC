import { useCallback, useEffect, useState } from 'react'
import type { HistoryEntry } from '../../../../shared/history-types'
import type { OverviewCommit, OverviewCommitDetail } from '../../../../shared/overview-types'

export const LOG_PAGE = 40

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export interface OverviewLogState {
  status: 'loading' | 'ok' | 'error'
  commits: OverviewCommit[]
  hasMore: boolean
  error: string | null
  moreBusy: boolean
  moreError: string | null
  loadMore: () => void
  retry: () => void
}

/** The repo's git log, first page on mount, more on demand. */
export function useOverviewLog(root: string): OverviewLogState {
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')
  const [commits, setCommits] = useState<OverviewCommit[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreBusy, setMoreBusy] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setStatus('loading')
    setCommits([])
    setError(null)
    setMoreError(null)
    void window.orc.overviewLog(root, 0, LOG_PAGE).then(
      (log) => {
        if (!live) return
        setCommits(log.commits)
        setHasMore(log.hasMore)
        setStatus('ok')
      },
      (e: unknown) => {
        if (!live) return
        setError(errorText(e))
        setStatus('error')
      }
    )
    return () => {
      live = false
    }
  }, [root, attempt])

  const loadMore = useCallback((): void => {
    setMoreBusy(true)
    setMoreError(null)
    void window.orc
      .overviewLog(root, commits.length, LOG_PAGE)
      .then(
        (log) => {
          setCommits((cs) => [...cs, ...log.commits])
          setHasMore(log.hasMore)
        },
        (e: unknown) => setMoreError(errorText(e))
      )
      .finally(() => setMoreBusy(false))
  }, [root, commits.length])

  const retry = useCallback((): void => setAttempt((a) => a + 1), [])

  return { status, commits, hasMore, error, moreBusy, moreError, loadMore, retry }
}

/** The repo's history records (summaries of finished missions), loaded once per root. */
export function useRecords(root: string): HistoryEntry[] {
  const [records, setRecords] = useState<HistoryEntry[]>([])
  useEffect(() => {
    let live = true
    setRecords([])
    void window.orc.historyList(root).then(
      (list) => {
        if (live) setRecords(list.entries.filter((e) => e.kind === 'record'))
      },
      () => {
        if (live) setRecords([])
      }
    )
    return () => {
      live = false
    }
  }, [root])
  return records
}

/** The record whose title names this mission, if any. */
export function recordFor(name: string, records: HistoryEntry[]): HistoryEntry | undefined {
  const n = name.trim().toLowerCase()
  if (!n) return undefined
  return records.find((r) => r.title.toLowerCase().includes(n))
}

export type DetailState =
  | { status: 'loading'; detail: null; error: null }
  | { status: 'ok'; detail: OverviewCommitDetail; error: null }
  | { status: 'error'; detail: null; error: string }

/** One commit's full detail (message body, files changed). */
export function useCommitDetail(root: string, sha: string): DetailState & { retry: () => void } {
  const [state, setState] = useState<DetailState>({ status: 'loading', detail: null, error: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setState({ status: 'loading', detail: null, error: null })
    void window.orc.overviewCommit(root, sha).then(
      (detail) => {
        if (live) setState({ status: 'ok', detail, error: null })
      },
      (e: unknown) => {
        if (live) setState({ status: 'error', detail: null, error: errorText(e) })
      }
    )
    return () => {
      live = false
    }
  }, [root, sha, attempt])

  return { ...state, retry: useCallback((): void => setAttempt((a) => a + 1), []) }
}
