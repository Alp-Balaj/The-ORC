# usability-debate / records

Added to `records.ts`: `usageBody(agents, createdAt, endedAt?)` → "Usage" section body (wall-clock,
total and per-agent tokens; data is `Agent.tokens` already kept by missions.ts) and
`correctionsBody(items)` → "Corrections" body, or null (omit the section when empty).
`tokens.ts`: `formatTokens`, `formatDuration`. Both sections are plain `## Heading (date)` chunks,
so `history-index.ts` already indexes them and `search_history "Corrections"` finds them (heading
column is searched); no index change needed.

Wiring (missions.ts, comms lead): at merge, `this.record(m, 'Usage', usageBody([...m.agents.values()], m.createdAt))`
and `const c = correctionsBody([...]); if (c) this.record(m, 'Corrections', c)`.
