# Mobile / multi-device access to The ORC: codebase feasibility

Read-only audit of this repo (branch `orc/mobile-access/codebase-feasibility`). All `file:line` refs are in this worktree. No `.codegraph/` exists, so this is grep + reads.

**Verdict.** Feasible, and the architecture helps. The main process already owns all state and the pty processes. The renderer only talks to it through one small, typed `window.orc` object. The work is a transport, not a rewrite: expose the same API over HTTP+WebSocket, make the renderer layout responsive, and add Web Push. The big risks are security (this is a remote shell into the owner's machine) and the terminal being a single-size, single-owner design.

---

## (a) IPC inventory and a transport shim

- The whole surface is `src/preload/index.ts` (159 lines): one `api` object exposed with `contextBridge.exposeInMainWorld('orc', api)` (`:159`). The renderer calls it as `window.orc.*` (141 references under `src/renderer/src`; it is not `window.api`).
- **113 channels in total:**
  - **96 request/response**: `ipcRenderer.invoke` (96 matches). Examples: `missions:list` (`:45`), `missions:start` (`:49`), `orc:merge-to-main` (`:84`), `history:search` (`:138`), `terminal:replay` (`:142`).
  - **5 fire-and-forget**: `ipcRenderer.send`.
    - `ui:selection` (`:146`), `icon:set-accent` (`:148`), `theme:set-native` (`:149`).
    - `terminal:write` (`:151`) and `terminal:resize` (`:153`), the two hot terminal inputs.
  - **12 push events**: `listen()` (`:10-14`) wraps `ipcRenderer.on` and returns an unsubscribe. The channels are:
    - `main-confirm:changed`, `main:changed`, `spaces:changed`, `app:changed`, `missions:changed`, `queue:changed`.
    - `rules:changed`, `autopilot:changed`, `usage:changed`, `notify:select`.
    - `terminal:data` and `terminal:exit` (`:154-155`).
  - **1 renderer-local sync call**: `clipboard.writeText` (`:144`, `copyText`). It is not IPC.
- Main side: about 101 `ipcMain.handle/on` registrations. Most are one-liners in `src/main/index.ts:522-745`. The rest are in `registerClaudeAccountsIpc` (`claude-accounts-ipc.ts:8-15`), `history-browser.ts:158-166`, `git-overview.ts:170-171`, `app-update.ts:65-66` and `desktop-shortcut.ts:129`.
- Push is one function: `send(channel, ...args)` at `index.ts:45-47` calls `win.webContents.send`. **All 12 push events go through it** (call sites `:56,75,101,116,124,126,138,211,444,455,463,540...`). `missions:changed` is skipped while the window is hidden (`index.ts:109-116`).
- Payloads are plain JSON types from `src/shared/types.ts` (548 lines) and the other `src/shared/*` files: no class instances or functions. Serialising them over a wire is trivial. The one special case is the `terminal:*` string data.

**Shim difficulty: low to medium, about 2-3 days for the transport itself.**
1. Main: keep the `ipcMain.handle` bodies as they are. Put a registry in front of them (`handlers: Map<channel, fn>`) that feeds both `ipcMain` and a new `POST /rpc/<channel>` (JSON array of args, JSON result). The `_e` event arg is unused in the handlers, so they don't depend on Electron.
2. Main: make `send()` fan out to the BrowserWindow and to every WebSocket client.
3. Browser: a `window.orc` shim with the same shape as `preload/index.ts`, built from `fetch` and one WebSocket. `ipcRenderer.invoke(c, ...a)` becomes `rpc(c, a)`, `.send` becomes `ws.send`, `listen` becomes a channel subscription. The `OrcApi` type is already exported (`preload/index.ts:158`). `copyText` becomes `navigator.clipboard`.
4. Gotchas:
   - `ipcMain.handle` handlers throw. Map errors to `{error}` and re-throw in the shim.
   - Push is a full snapshot (`missions:changed` carries `MissionView[]`). Late joiners just need an initial `*:list` call; those already exist.
   - Throttle `missions:changed` per client.

## (b) Terminal data path

- **Spawn:** `TerminalHost.start` (`terminals.ts:63`) calls `pty.spawn` with `xterm-256color`, default 120x32. The size is fixed at spawn until a resize.
- **Output path:** `term.onData` (`terminals.ts:77`) does three things:
  1. Appends to a per-terminal scrollback: a chunk list capped at **512 KB** (`:52, 78-92`).
  2. Calls `this.onData`, which is `queueData` in `index.ts:50-65`. It batches per terminal to ~16 ms with a leading-edge flush, then `send('terminal:data', id, data)`.
  3. Notifies `taps` (`:94`). This is an existing multi-listener hook, currently used only by smoke tests.
- **Replay:** the renderer calls `window.orc.replay(id)`, which hits `terminal:replay` → `terminals.replay(id)` (`TerminalView.tsx:81`, `index.ts:724`, `terminals.ts:130`). It does `term.write(buffered)` and subscribes to live `onData` (`:84`). There is no sequence number, so output arriving between the replay read and the subscribe could be duplicated or lost.
- **Input:** `term.onData → window.orc.write` (`TerminalView.tsx:87`) → `terminal:write` → `missions.noteHumanInput` + `terminals.write` (`index.ts:731-734`).
- **Resize:** `fit.fit()` then `window.orc.resize(cols, rows)`, sent only when the grid changed (`TerminalView.tsx:123-131`) → `pty.resize` (`terminals.ts:126`).
- **Can a second client attach? Yes for output, with caveats.**
  - Output is fan-out-ready: a WebSocket just needs the same `queueData` stream plus a replay on attach.
  - **There is exactly one pty size.** The last `resize` wins for everyone. If the desktop is 200x50 and a phone fits 45x30, either the phone's view wraps badly (Claude Code's TUI redraws to the pty width) or the desktop gets squashed. This is the hardest terminal problem.
  - Options:
    1. Phone is read-mostly: it renders at the pty's size (horizontal scroll, no `fit`) and never sends `resize`.
    2. A "phone takes over" mode that resizes the pty while the phone is active and restores it after. Claude Code redraws on SIGWINCH, but the desktop view is disturbed.
    3. **Best for mobile:** don't show the terminal by default. Show the structured UI (feed, questions, approvals, `MissionView`) and offer the terminal as an escape hatch.
  - The scrollback is raw bytes, so a late client replays cursor movement from the start. Only the last 512 KB are kept, and truncation cuts mid-chunk (`terminals.ts:85-90`), so a partial leading escape sequence is possible.
  - Input from two clients interleaves with no locking. A single "driver" lock would be wise.
- **Path links:** `terminal:path-link` resolves a printed path on the host and opens it in `code` (`index.ts:726-730`, `open-path.ts:8-12`). That is meaningless remotely.

## (c) Existing HTTP server (control-server.ts)

- `ControlServer.listen()` binds **`127.0.0.1`, port 0 (random)** (`control-server.ts:367-371`). The port is handed to sessions at launch (`index.ts` `control.listen()` → `missions.setControlPort`).
- **Auth:** per-agent bearer token (`:377-384`). `agentForToken` maps token → agent; unknown → 401. Any request carrying an `Origin` header is refused with 403 (`:380`). This deliberately blocks browsers, so it is not reusable as-is for a web client.
- **Routes (only two):** `POST /hook` (Claude Code hook events, curl'd by the session, `:386-393`; the command is built at `claude-launch.ts:159-165`) and `POST /mcp` (stateless Streamable-HTTP MCP, one fresh `McpServer` per request, `:394-408`). MCP tools are role-filtered (`RoleTools`, around `:95-101`).
- **Extensible?** Yes in code (add routes in `route()`), but don't reuse this listener or its token model:
  - Tokens are per-agent and carry agent powers (`spawn_agent`, `integrate_mission`, `merge_to_main`).
  - The loopback bind and the "no Origin" rule are load-bearing security properties for the agent channel.
  - **Recommendation:** a second server (`remote-server.ts`) on a configurable host with its own human-level auth, sharing the handler registry from (a). There is no WebSocket library or static file serving today, so add `ws` (or SSE for push) and a static handler.

## (d) Needs-approval / idle detection and where push attaches

- **Hooks:** every session gets hooks for `SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Notification, Stop, SubagentStart/Stop, SessionEnd` (`claude-launch.ts:44-54`). Settings are injected per session in `claudeArgs` (`:193-212`). Each hook is a `curl` POST to `/hook` with the session's token.
- **Dispatch:** `Missions.hookEvent` (`missions.ts:1508`).
  - `Notification` with `notification_type: permission_prompt` → `status: 'needs-you'`, `waitingOn: 'permission'` (`:1607-1615`). `idle_prompt` is deliberately ignored (`:1611`).
  - The `ask_human` MCP tool → `needs-you`, `waitingOn: 'question'` (`:1502`).
  - `Stop` → `working`/`done` and the wait flag is cleared (`:1617-1625`).
  - A faster second source: the poller reads `claude agents --json` every 4 s (`agent-status.ts:6-44`) and marks `waiting` as needs-you (`missions.ts:1675-1677`). The hook only arrives ~6 s after the prompt (comment at `:1610`).
- **Notification layer:** `diffViews()` (`notifications.ts:46-79`) is **pure** (previous snapshot + `MissionView[]` → `Notice[]`), with kinds `needs-you, review, conflict, done, mission-done, exited, stuck`. `Notifier.onMissions` (`:130-142`) adds 600 ms coalescing and "already looking at it" suppression via `isFocused` and `ui:selection`. It already reaches Electron only through `NotifierDeps` (`:91-103`); the Electron implementation is `index.ts:78-102`.
- **Push hook point:** add a second sink (or a second consumer of `diffViews`) that sends Web Push or an ntfy/Pushover call. `Notice` already carries `kind`, title, body, `missionId` and `terminalId` for a deep link (`notifications.ts:9-16`). Needed on top:
  - A per-device subscription store.
  - Suppression logic. "Focused" today means the desktop window; for push it should mean "no remote client is connected and foregrounded".
  - `onScreen` is based on the single window's selection, so each remote client would need its own selection state.
- **Gap:** `Notifier` is fed from `sendMissions`, which skips pushes while the window is hidden (`index.ts:109-116`). A headless server must drop that visibility gate.

## (e) Electron-specific renderer dependencies

The renderer is plain React + Vite with Tailwind-style classes and xterm (`@xterm/xterm`, `addon-fit`, `addon-web-links`). Only `window.orc` ties it to Electron. Blockers, with the likely fix:

| Item | Where | Remote fix |
|---|---|---|
| Native folder picker | `Sidebar.tsx:215` → `dialog:pick-repo` (`index.ts:720`) | Server-side directory browser or typed path |
| Open link / file in system | `main.tsx:24`, `TerminalView.tsx:37,43` → `shell.openExternal` (`open-external.ts`); `terminal:path-link` → `code` (`open-path.ts`) | `window.open`; drop path links or add a file viewer |
| Clipboard | `TerminalView.tsx:90`, `RulesPanel.tsx:106` → `clipboard.writeText` | `navigator.clipboard` (HTTPS only) |
| Native theme / icon | `lib/theme.ts:33`, `lib/accent.ts:34`, `desktop-shortcut.ts`, `HeaderSettingsMenu.tsx:51,64` | No-ops or hide |
| Self-update | `app-update.ts:46` runs `orc-app.sh`; `app-update:can-restart` | Hide on remote |
| Run app | `app-runner.ts` spawns a dev server on the host | Needs port-forwarding, or hide |
| Keyboard shortcuts | `lib/shortcuts.ts:6,177` (platform sniff, ctrl/meta combos) and the terminal key handler `TerminalView.tsx:95-115` | Touch needs buttons. The iOS soft keyboard has no Ctrl/Esc/Tab, so an on-screen key bar is mandatory for the terminal |
| Layout | Desktop only: sidebar + tree + terminal + diff panels; default window 1500x920 (`index.ts:489`). Responsive breakpoints are nearly absent (`sm:/md:/lg:` appear in about 10 files, a handful of hits; `app.css` has `@media` only for reduced motion, `:288,323`) | The biggest renderer cost; see (h) |
| Dialogs | Custom React dialogs (`ui/dialog.tsx`); no native `confirm/alert` found | Fine |

Hover cards (`NodeHoverCard.tsx`) and drag-resizable panels also need touch alternatives. I did not audit every component for touch behaviour.

## (f) Session launch and Claude Code Remote Control

- Sessions are real interactive `claude` in node-pty: `terminals.start({command, args, cwd, env: sessionEnv(...)})` (`missions.ts:2254`, `main-session.ts:245`). Args come from `claudeArgs()` (`claude-launch.ts:193-235`): `--name`, `--session-id`/`--resume`, `--permission-mode <mode>`, `--model`, `--effort`, `--settings <json>`, `--append-system-prompt`, `--mcp-config <json>`, and **`--disable-slash-commands` unless the role is `main` or the session name ends in `/coordinator`** (`:230-232`).
- **Permission mode** is one of `acceptEdits|auto|bypassPermissions|manual|dontAsk` (`shared/types.ts:413`) and is the same for every session in a mission (CLAUDE.md rule). The main session carries its own current mode (`main-session.ts:31,92,131`).
- **Remote Control (`/remote-control`, `/rc`)** is a slash command, so it exists only where slash commands are enabled:
  - **main session: yes** (role `main`, `claude-launch.ts:107, 232`). The record `docs/history/main-slash-commands-slash-commands.md` says `--disable-slash-commands` originally removed `/rc` from main and `LaunchSpec.role:'main'` fixed it; it applies only to newly launched or resumed main sessions. A second record, `docs/history/fix-control-server-test-test-fix.md:7`, says the "already fixed on main" claim was **wrong for that branch**. Current code here does have the `role === 'main'` exception, but verify on the branch you build from.
  - **coordinators: slash commands are on** (name-based check, `:232`), so `/rc` could be typed there.
  - **workers/mergers/QA: `--disable-slash-commands`** (`:232`), so no `/rc`.
  - Caveats:
    - The ORC does not run `/rc` itself. It would need something like `terminals.write(id, '/remote-control\r')` after start.
    - Remote Control exposes one claude session to the Claude app. It gives no mission-level view, approval queue or the ORC's own UI.
    - It depends on the account in use (`claude-accounts/` configDirs, `sessionEnv` at `claude-launch.ts:72`). I did not verify availability for the owner's plan.
  - **Takeaway:** Remote Control is a cheap stopgap for chatting with the main session or a coordinator from a phone. It does not replace the ORC UI, and workers can't use it without dropping `--disable-slash-commands`.

## (g) Headless / server mode: Electron imports in src/main

Files importing `electron` (11): `index.ts`, `smoke.ts`, `smoke-replay.ts`, `app-update.ts`, `claude-accounts-ipc.ts`, `desktop-shortcut.ts`, `git-overview.ts`, `history-browser.ts`, `icon-color.ts`, `open-external.ts`, `open-path.ts`. **The other 40+ modules, including `missions.ts` (2535 lines), `terminals.ts`, `control-server.ts`, `notifications.ts`, `agent-status.ts`, `main-session.ts`, `queue.ts`, `autopilot.ts` and `mission-git.ts`, do not import Electron** (they take callbacks/deps). `node-pty` is a native module rebuilt for Electron's ABI (`pnpm postinstall`), so a plain-Node server needs a Node-ABI rebuild, or it must run under Electron.

What needs abstracting:
1. **`index.ts` (849 lines) is the composition root and the only real coupling.** Splitting out a `createApp(deps)` that returns the wired-up objects would let an Electron shell and a Node server both host it. The wiring itself (Spaces, Missions, Terminals, Queues, Autopilots, PlanUsage, Notifier) is Electron-free.
2. `app.getPath('userData')` is the state root (`index.ts:128,153,196,209,413`, `claude-accounts-ipc.ts:6`, `desktop-shortcut.ts`). Replace it with a `dataDir` setting. `ORC_STATE_FILE` and the smoke dirs already work as overrides (`index.ts:151-153`).
3. `BrowserWindow`/`win` (`index.ts:488+`), `nativeTheme`, `app.setBadgeCount`, `Notification`, `dialog`: all sit behind the small `send`, `notifier` and `ipcMain.handle('dialog:...')` seams. Easy to stub.
4. `app.getAppPath()` (`app-update.ts`) and the single-instance lock. A server needs its own lock and must not run next to the desktop app on the same data dir (two writers on `missions.json`).
5. The 101 `ipcMain.handle/on` calls → a registry (see (a)). A mechanical codemod.
6. Smoke code (`smoke.ts`, `smoke-replay.ts`, ~1200 lines) needs a window and stays Electron-only.

Simplest path: **leave Electron as the host and add the HTTP/WS server inside the same process.** The desktop app keeps running and the server is one more listener. That avoids items 1-4 and is what I recommend for v1. A true headless mode only matters if the machine should serve while the desktop app is closed.

## (h) Effort estimate (engineer-days, one dev, familiar with the repo)

| Chunk | Days | Notes |
|---|---|---|
| Handler registry + RPC/WS transport in main, `window.orc` browser shim, static serving of the built renderer | 3-4 | (a), (c). Includes initial-state fetch and reconnect. |
| Auth + exposure | 2-3 | Human-level token/passkey, HTTPS (Tailscale or a tunnel is easier than self-managed certs), Origin/CSRF rules, rate limits. **Highest-risk piece: this endpoint can start `bypassPermissions` sessions and merge/push.** Not optional. |
| Terminal multi-client | 2-3 | Subscribe/replay with sequence numbers, driver lock, size policy (b), xterm touch input and an on-screen Esc/Ctrl/Tab/arrows bar. |
| PWA shell | 1 | Manifest, service worker for shell caching, install prompt. |
| Mobile-responsive layout | 6-10 | Largest chunk. Nearly no responsive code today (e). Needs a phone navigation model (for example bottom tabs: Needs you / Missions / Terminal / Settings), single-pane screens, touch targets, hiding desktop-only controls. `App.tsx` and `MissionScreens.tsx` are large. A first slice (needs-you inbox, answer a question, approve a review, read the feed) is about 3-4 days. |
| Web Push | 2-3 | `web-push` + VAPID, subscription store, hook into `Notifier` (d). **iOS delivers Web Push only to a Home-Screen-installed PWA (iOS 16.4+) over HTTPS.** Alternative: ntfy/Pushover in about 0.5 day, no PWA dependency. |
| Directory picker / file-open replacements | 1 | (e) |
| Headless refactor of `index.ts` (optional) | 3-4 | (g). Skip for v1. |
| **Total, useful v1 (inbox + approve + terminal view)** | **~12-16** | Transport, auth, PWA, push, minimal mobile screens |
| **Total, full-parity mobile UI + headless** | **~25-30** | |

These are judgment estimates from reading the code, not measured.

## Multi-device state and platform implications

- **State is a single-writer local store**, all under `~/.config/the-orc` (Electron `userData`). Names seen: `missions.json`, `spaces.json`, `queue.json`, `autopilot.json`, `rules.md`, `hooks.jsonl(.1)`, `history-index.sqlite`, `main-sessions/`, `records/`, `claude-accounts/`, `shortcut-icons/`, plus Chromium cache files. Contents were not read.
- The server **must be the single process that owns this directory**; every device is a client of one host. Syncing the directory across machines (Dropbox etc.) would corrupt it: `missions.json` is rewritten wholesale (`rename-over.ts`) and pty/pid state is machine-local.
- Mission state references absolute host paths (repo roots, worktrees under `<repo>/.orc/worktrees/...`, `claude-accounts` configDirs). Remote clients should treat them as opaque text, not as local paths.
- Sessions are child processes, so the **host must stay awake and online**. Restore on restart already exists (`missions.restore`, `index.ts:~160-190`), but a sleeping laptop stops the sessions.
- **Platform notes (macOS/Windows hosts):** the code already has `process.platform` branches (13 `win32/darwin` hits in `src/main`; ConPTY command resolution in `terminals.ts:20-39`, `taskkill` in `app-runner.ts:15`, `open-path.ts`). Hooks and the status line use `curl` and POSIX-style quoting (`claude-launch.ts:159-181`), which is fine on macOS and needs checking on Windows. `node-pty` must be built per OS/arch. A phone client is OS-independent; the **host** is whichever OS runs the ORC, and the server code paths are the same on all three.
- **Concurrent human actions** from desktop and phone: dangerous ones (`merge_to_main`, `push`, `approveReview`, `answerQuestion`) resolve against server state by id, so a second answer to an already settled item should be a no-op or an error. I did not verify this per handler; check it during implementation.

## Suggested path

1. **Now, zero code:** use Claude Code Remote Control from the main session (`/rc`) for chat, and an ntfy/Pushover webhook off `Notifier` for "needs you" alerts.
2. **v1 (about 2-3 weeks):** an in-process remote server (`/rpc` + WebSocket) behind Tailscale or a tunnel, a PWA with a phone inbox (needs-you, answer, approve review, feed) and a read-mostly terminal, plus Web Push.
3. **Later:** full responsive UI; the headless `createApp` split.
