# external-links (links lead)
- `src/main/open-external.ts`: `openExternal` (http/https/mailto only, else dropped + logged; `shell.openExternal`, on failure on Linux falls back to detached `xdg-open`) and `guardWindow` (setWindowOpenHandler deny, will-navigate/will-redirect blocked unless the app's own URL).
- IPC `app:open-external`, preload `window.orc.openExternal`.
- Terminals: `WebLinksAddon` in TerminalView.tsx. Anchors: document click listener in renderer main.tsx.
