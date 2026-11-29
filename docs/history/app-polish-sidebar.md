# app-polish / sidebar

Brief. Mobbin: Linear's sidebar keeps one row per container, backlog is its own quiet group with counts ([Linear backlog](https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29)); queues elsewhere (up-next lists) show the next item inline and numbered. 21st.dev: [Sortable Sidebar Navigation](https://21st.dev/@sean0205/components/c-sortable-6), [Chat Sidebar](https://21st.dev/@aadixc0de/components/chat-sidebar) (status per row, count badges); not fetched, patterns only.

Decisions
- Per space order: Main session (h-8, semibold, primary compass icon), then missions, then "Up next".
- Lead rows removed entirely (missions are the unit; click selects mission, leads stay in the tree). Mission row: fixed 3.5-wide status slot (dot/check/pulse, no layout jump), name truncated + tooltip, attention pill, live-agent count. Needs-you question stays as a second line.
- Queue renamed "Up next", dashed rail, collapsed header shows the next/running task title; queued items numbered; autofocus removed.
- Empty space shows "No missions yet". Arrow Up/Down moves between rows (`data-nav`).
- Sidebar props selectedTerminal/onSelectAgent/onReview removed; App.tsx call site trimmed.
- Shortcuts: Ctrl+Up/Down = prev/next space (opens its main session); Ctrl+Tab / Ctrl+Shift+Tab = cycle main session then missions in the current space. Handled by the existing capture-phase listener (works over xterm). App.tsx `onKey` cases nextSpace/prevSpace/nextMission/prevMission/missionN changed. Mod+1–9 unchanged. Not changed: TerminalView.
- Screenshots: /tmp/claude-1000/sb/screenshot-02-replay-mission-1.png (replay; no queue fixture added).
