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

## Verifier fixes
- **Ahead of main outside the dialog:** `AheadOfMainNote` (IntegrationTimeline.tsx) on the Integrate screen header and the Merge-to-main screen header; badge `inMainBehind` now adds "ORC branch is ahead of main" to its tooltip and `data-ahead-of-main`. Header JSX untouched.
- **inMain from git:** after Merge to main, every entry in the repo is checked with `git merge-base --is-ancestor` (`isOnBranch`).
- **Diff base:** `diffIntegration(prev sha | first parent | empty for a root commit)`, used for the counts and the dialog.
- **Diff errors:** `entry.diffError` + console.error; dialog shows "Diff unavailable: …".
- **Verifier chip:** PASS green, CONCERNS amber, anything else red. Badge: click/Enter/Space stop propagation.
- **Replay:** real DOM assertions (3 rows, Latest on first, ahead flag, warn chip); shots `replay-integrate-screen-ahead-of-main` and `replay-integrations-real-diff` use a real git integration. Legacy label "recorded before the history existed" stays in the summary.
