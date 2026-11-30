# fix-osc8-terminal-links
Root cause: xterm's default OSC 8 handler shows confirm() then window.open(); our setWindowOpenHandler (src/main/open-external.ts) denies it, so nothing opened.
Fix: `linkHandler.activate` in the Terminal options (TerminalView.tsx) calls `window.orc.openExternal(uri)`, same as WebLinksAddon. Allowlist (http/https/mailto) stays in main.
Verified in @xterm/xterm 6.1.0-beta.336 typings: `linkHandler` replaces the default confirm behavior; typings have no allowNonHttpProtocols. Only one Terminal instance exists.
Verify: print `printf '\e]8;;https://example.com\e\\link\e]8;;\e\\\n'` in a session, click it: opens in system browser, no dialog.
