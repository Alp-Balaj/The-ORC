/** History browser: what the main process sends the renderer (see main/history-browser.ts). */
export interface HistoryEntry {
  path: string
  kind: 'record' | 'doc'
  title: string
  /** YYYY-MM-DD (from the file name, else the file's mtime). */
  date: string
  summary: string
}
export interface HistoryList {
  entries: HistoryEntry[]
  recordsDir: string | null
  /** Set when the records folder exists but could not be read. */
  error: string | null
}
export interface HistoryHit {
  path: string
  kind: 'record' | 'doc'
  label: string
  date: string
  snippet: string
}
export interface HistoryDetail {
  path: string
  kind: 'record' | 'doc'
  title: string
  markdown: string
  summary: string
  /** The tokens/time section body when the record has one; null otherwise. */
  stats: string | null
  /** Bodies of every "Corrections" section. */
  corrections: string[]
}
