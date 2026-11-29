# Repo dashboard rework (dashboard lead)

Rewrote `components/RepoDashboard.tsx` as one priority-ordered column: header with plan-usage bars
(`planUsage`/`onPlanUsage`, 5h and 7d), main session hero row (primary button when not started),
"Needs you" list (agent questions, ready-to-review, conflicts/crashes, pending plan check, failed
gate, integration conflict, ready to integrate; each opens its mission), missions grouped Running /
Stopped / Merged, backlog (skeleton while loading, inline error, empty), recent activity, footer
(branch chips, gate, total tokens). Repo with no missions shows a 3-step first-run block.
No new IPC. Replay: `smoke-replay.ts` clicks the space row and shoots `replay-repo-dashboard`
(run with `ORC_SMOKE_SCENARIO=replay`; plain `ORC_SMOKE_OUT` writes no screenshots).
Not done: autopilot state, `onOpenAgent` (items open the mission, not the agent).
Mobbin refs: incident.io https://mobbin.com/screens/17699f90-0868-4eef-bdb6-1ce8830b7df1

Owner decision: no plan-usage bars on the dashboard (the top bar and sidebar show usage). The replay keeps its fake-usage injection because those two still show it.
