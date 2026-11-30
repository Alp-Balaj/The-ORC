# overview-screen / overview

The repo home (`RepoDashboard`) is now the Overview. Owner-approved layout, top to bottom: header, main session, Needs you, Running now, then git graph (left) beside Recent missions (right), then the old Missions list, Backlog, Recent activity and footer. Clicking a commit or mission replaces the Recent-missions column with a detail panel.

- Main: `src/main/git-overview.ts`. Read-only git only (`log --all --topo-order`, `show --numstat`) via execFile. IPC `overview:log(repo, skip, limit)` and `overview:commit(repo, sha)`, preload `overviewLog` / `overviewCommit`. Types: `src/shared/overview-types.ts`. Mission / lead come from the `Mission:` and `ORC-Agent:` trailers.
- Branch kinds: main/master = main; orc, orc-integration, integration/* = orc; orc/<m> = mission; orc/<m>/<lead> = lead.
- Renderer: `lib/graph-layout.ts` (pure lane layout), `components/overview/{GitGraph,RecentMissions,DetailPanel,data}`. Pages of 40 commits with Load more. Mission summaries come from `historyList` records matched by mission name in the title.
- States: loading skeletons, error + Retry (`overview-graph-error`, `overview-detail-error`), no commits, no missions (`dash-empty`).
- Replay (`ORC_SMOKE_SCENARIO=replay`): after `replay-repo-dashboard` it checks graph rows, clicks a commit and a mission card, and screenshots `replay-overview-commit/mission/empty`. Note: "empty" is space-b, which had missions in the replay, so a true no-missions screenshot and the error state were not captured.
- Ref chips per row are capped at 2 (+N) so the row never scrolls sideways.
