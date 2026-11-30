# Multi-integration (lead: integrations)

**Data:** `Mission.integrations: IntegrationEntry[]` (shared/types.ts), oldest first, latest = `integrated`. Entry: n, commit,
at, integrationCommit, leads/branches (workers merged at that time), gate + verifier (verdict) snapshot, summary, stats
(files/lines/commits since the previous integration, filled async by `git diff`), inMain. `addIntegration()` in missions.ts;
the same commit again only refreshes the latest entry. Merge to main sets `inMain` on every entry.
**Migration:** `restore()` turns a saved `integrated` without `integrations` into one entry (`migratedEntry`); the state file
shape is only extended (`integrations` optional on read).
**Diff:** IPC `missions:integration-diff` (id, n) = `prev...commit`, or `commit^1...commit` for the first one.
**MCP:** list_missions adds an `integrations: N | latest #n sha at ..., in main / k not in main yet` line; missions_summary's
"ready for Merge to main" line carries count and latest.
**UI:** `components/IntegrationTimeline.tsx` (split dialog: newest-first list with Latest / In main / Ahead of main, details,
diff summary + patch toggle; empty state). Opened by event `orc:open-integrations` (`openIntegrations(id)`), host mounted in
App.tsx next to QuestionModal (header untouched). Entry points: the integrated badge (sidebar row + coordinator node, shows count) and an
"Integrations (N)" button on the Integrate screen (reaches the empty state).
**Replay:** shots `replay-integrations-empty|one|several-ahead` (fake shas, so the diff pane shows git's error there).
Mobbin refs: Cloudflare Version History, Framer Versions, Railway Active/History, Vercel Current badge.
