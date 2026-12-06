# nav-shortcuts (mission repo-identity)

Navigation shortcuts changed in `src/renderer/src/lib/shortcuts.ts` (the single source for handlers, ShortcutsDialog and palette hints):
- Ctrl+Shift+Up/Down: previous/next repo (space) — was Ctrl+Up/Down.
- Ctrl+Up/Down: main session ↔ coordinator sessions in the space (`prevMission`/`nextMission`) — replaces Ctrl+PageUp/PageDown, which are no longer bound. Ctrl+Tab / Ctrl+Shift+Tab unchanged (not in terminal).
- Alt+Up/Down (agents) unchanged.
- No key-interception change needed: the window capture listener preventDefault+stopPropagation, and TerminalView's xterm handler returns false for any `matchShortcut(e,'terminal')` hit, so neither Ctrl+arrow nor Ctrl+Shift+arrow reaches the pty. `matchShortcut` compares Shift exactly, so the two bindings don't overlap.
