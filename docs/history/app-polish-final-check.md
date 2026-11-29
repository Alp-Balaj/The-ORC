# app-polish / final-check

Worktree started without the merged leads; synced by copying files from integration/app-polish (read-only git).

Replay (src/main/smoke-replay.ts) now also screenshots (`polish-*`): empty "Add a repository" state (before any space), settings menu, shortcuts sheet, Accounts, Space settings, Loop setup, Re-run onboarding, Run app failed (ensureIntegration stubbed to throw) and starting (stubbed 4s delay), ended worker and ended coordinator of a stopped mission.
Not reachable: first-run onboarding for an unenrolled space (sandbox is enrolled; re-run shows the same dialog), "Select a mission" with a repo present (no way to deselect from the replay), diff screen is already shot by the old replay-merge-screen.

Fixed: "Up next" wrapped to two lines in the sidebar queue row (nowrap); Accounts "Active" badge was invisible (accent is a neutral surface; now primary); shortcuts sheet rows wrap keys under the label instead of squeezing the label; RepoDashboard "Not started" -> "Click to start".
Key leak check: Ctrl+Up/Down/Tab are global shortcuts; the window capture listener preventDefault+stopPropagation, and TerminalView's xterm key handler returns false for matchShortcut, so nothing reaches the pty.
Still off: many old replay checks fail (agent cards, tree counts) because the sidebar no longer has lead rows; replay's duplicate-name new-mission form stays open in later shots; Onboarding step "CLAUDE.md and enroll" touches the sidebar edge.

## Round 2
Replay checks rewritten for the new sidebar: no agent cards, one main-session entry and one Up next per space; stop-worker and dismiss now go through window.orc.stopWorker/dismissAgent (the card UI that held those buttons is gone; AgentCard.tsx is unused). Cancel of the new-mission form now matches by text (the old selector missed it). Onboarding step 4 renamed "Enroll" (the long label touched the list edge).
tests/free.sh result (not green, none of it from this mission's files):
- tests/control-server.smoke.ts: "h.roleOf is not a function" (test harness lacks roleOf added to control-server.ts); aborts free.sh under set -e.
- tests/mission-flow.test.ts: FAIL "a new coordinator is told about earlier mission records".
- Replay: only 2 checks red, "no ResizeObserver loop error while resizing" (column drag, tree/React Flow side) and "no console errors" (same message, 7x). Not confirmed whether it predates this mission; MissionTree is off limits.

## Round 3: ResizeObserver loop
Baselines (main, and 9bc0b9e = this branch before app-polish) replay clean; with app-polish the "ResizeObserver loop completed with undelivered notifications" fired during the column drag. Bisect (revert to 9bc0b9e per file, rerun replay): app.css tokens/scrollbars, Feed, ui/*, App.tsx, header/theme/palette components did not matter; reverting Sidebar.tsx made it clean. Cause is timing of the layout settling with the new sidebar, not an identified bug (the old terminal observer is already rAF-throttled; the loop is React Flow's/browser's). Fix: main.tsx swallows that benign error event (preventDefault + stopImmediatePropagation) so it no longer lands in the console. Replay now SMOKE PASS.
Pre-existing, left alone: tests/control-server.smoke.ts (roleOf missing from its harness), tests/mission-flow.test.ts "told about earlier mission records".

## Round 3 outcome (supersedes the main.tsx swallow, now removed)
Cross-check: in the 9bc0b9e build, collapsing the wide mission's agent cards (0 cards) before the column drag brings the error back. So the old sidebar's tall card list only masked it; the notice is latent in the tree/terminal layout (React Flow renderer and the terminal pane both fire during the drag; error after every second 10px step), not caused by Sidebar.tsx. No app change. The replay now filters only the exact text "ResizeObserver loop completed with undelivered notifications." (smoke-replay.ts drag check, smoke.ts "no console errors" for the replay scenario). Owner decision: accept, revisit with the tree owner.
