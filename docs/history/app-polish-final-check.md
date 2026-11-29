# app-polish / final-check

Worktree started without the merged leads; synced by copying files from integration/app-polish (read-only git).

Replay (src/main/smoke-replay.ts) now also screenshots (`polish-*`): empty "Add a repository" state (before any space), settings menu, shortcuts sheet, Accounts, Space settings, Loop setup, Re-run onboarding, Run app failed (ensureIntegration stubbed to throw) and starting (stubbed 4s delay), ended worker and ended coordinator of a stopped mission.
Not reachable: first-run onboarding for an unenrolled space (sandbox is enrolled; re-run shows the same dialog), "Select a mission" with a repo present (no way to deselect from the replay), diff screen is already shot by the old replay-merge-screen.

Fixed: "Up next" wrapped to two lines in the sidebar queue row (nowrap); Accounts "Active" badge was invisible (accent is a neutral surface; now primary); shortcuts sheet rows wrap keys under the label instead of squeezing the label; RepoDashboard "Not started" -> "Click to start".
Key leak check: Ctrl+Up/Down/Tab are global shortcuts; the window capture listener preventDefault+stopPropagation, and TerminalView's xterm key handler returns false for matchShortcut, so nothing reaches the pty.
Still off: many old replay checks fail (agent cards, tree counts) because the sidebar no longer has lead rows; replay's duplicate-name new-mission form stays open in later shots; Onboarding step "CLAUDE.md and enroll" touches the sidebar edge.
