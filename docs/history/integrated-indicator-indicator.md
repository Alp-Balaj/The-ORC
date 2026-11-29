# Integrated indicator (lead: indicator)

**Brief (Mobbin skipped: tool not reachable in-session; based on known patterns):** GitHub's merged badge, Vercel's
"current" check and Linear's status glyphs all use ONE small icon + tooltip, tinted by state. Chosen: a single
`GitMerge` glyph (primary tint) = integrated, up to date; dimmed with a small amber dot = integrated, changed since.

**Data:** already in `MissionView`: `integrated {commit, at, integrationCommit}`, `integrationCommit`, `mergedToMain`
(source of `list_missions`' "integration:" line, src/main/index.ts). No main/IPC changes. "Changed since" =
`integrated.integrationCommit !== integrationCommit`.
**Merged to main:** no second state; merged missions are cleared from the list, so there is nothing to badge.

**Code:** `components/IntegratedBadge.tsx` (`integratedState()`, `IntegratedBadge`, context `IntegratedByCoordinator`).
Sidebar mission row renders it after the name; tree renders it on the coordinator node (next to the crown) via context
provided in App.tsx (main tree keyed by sessionName, mission tree by the coordinator's name).
**Replay:** smoke-replay fakes m1 integrated, m2 changed-since (internal map, undone after the main-tree shot);
shot `replay-integrated-sidebar-and-tree`.
