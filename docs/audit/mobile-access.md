# Mobile and multi-device access to The ORC

Audit, 2026-12-06. Read-only: no code was changed. Detail lives in two companion files:
- `docs/audit/mobile-access-codebase.md`: code feasibility, with file:line evidence.
- `docs/audit/mobile-access-research.md`: external facts and source URLs. Claims it could not confirm are marked **[UNVERIFIED]**.

## 1. Bottom line

- **Quick win today (no code, about 30 min):** Claude Code **Remote Control** (`/rc`) on the main session and the coordinators, plus **ntfy** or **Pushover** alerts fired from Claude Code hooks. The Claude iOS app can then view, type, approve prompts and send official push.
  - It shows individual Claude sessions only, not The ORC's UI (missions, tree, workers, diffs).
  - It cannot select Bypass permissions from the phone.
- **Proper long-term solution:** an **in-process remote server inside Electron**, with a **PWA** served over **`tailscale serve`**. The PWA is the same React renderer behind a `window.orc` shim over fetch and WebSocket, plus a phone-first inbox. It is the only option that shows The ORC itself. Estimated 12-16 days for a useful v1.
- **Don't bother with:** whole-desktop remote control as the main path (poor on a phone, fiddly on Hyprland/Wayland), syncing `~/.config/the-orc` between machines (unsafe), and a native iOS app (costs $99/yr and adds nothing a PWA doesn't give for this use).

## 2. How The ORC is built (the facts that decide this)

- The main process owns all state in `~/.config/the-orc` (`missions.json`, `queue.json`, `history-index.sqlite`, `main-sessions/`, `records/` and more) and all node-pty sessions. It is a **single-writer local store**.
- The renderer talks to it only through `window.orc` (`src/preload/index.ts`, 113 channels):
  - 96 request/response, 5 fire-and-forget (including `terminal:write` and `terminal:resize`), 12 push events.
  - **Every push goes through one `send()`** (`index.ts:45`). Payloads are plain JSON.
  - So the work is a **transport**, not a rewrite.
- Of 50+ main modules, only `index.ts` plus 10 small files import `electron`. `missions.ts` (2.5k lines), `terminals.ts`, `notifications.ts` and `agent-status.ts` are Electron-free.
- `control-server.ts` is **loopback-only, uses per-agent tokens and refuses any `Origin`**. Those properties are load-bearing for the agent channel. It cannot be reused for browsers, so a second server is needed.
- Terminals:
  - The pty output already fans out. There is a 512 KB replay buffer and a `taps` multi-listener hook.
  - There is **one shared pty size**, with no replay sequence numbers and no input lock. Two clients with different screen sizes fight over the size.
- "Needs you" detection already exists and works for push:
  - `Notification` hooks (`permission_prompt`), the `ask_human` tool and a 4 s `claude agents --json` poll feed `needs-you`.
  - `diffViews()` (`notifications.ts:46`) is pure. It turns snapshots into notices with a `missionId` and `terminalId`, and a second sink is a small change.
- `--disable-slash-commands` is applied to every role except `main` and sessions named `*/coordinator` (`claude-launch.ts:230-232`). So `/rc` works only there. See the open question in section 8 about the `--rc` flag.

## 3. Options compared

| # | Option | View | Type | Approve | Notify | Shows ORC UI | Effort | Cost | Security / exposure | iOS limits |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Remote Control + Claude app** | Chat view of one session | Yes | Yes (no Bypass mode selectable) | Yes, official push | No | ~30 min | In subscription | Outbound only, no open ports. Transcript is held on Anthropic servers. Subscription login only, not an API key | Needs the Claude app. Pushes are suppressed while you are at the machine |
| 2 | **ORC-served PWA over Tailscale** | Yes (ORC UI plus terminal) | Yes | Yes | Web Push or ntfy | **Yes** | 12-16 days v1; 25-30 for full parity plus headless | Free | Tailnet-only, so no public exposure. Needs its own human auth (the endpoint can start `bypassPermissions` sessions and merge) | Web Push needs a Home-Screen PWA, iOS 16.4+, HTTPS. No Ctrl/Esc on the soft keyboard, so a key bar is needed. Background tabs get suspended |
| 2b | Same, via Cloudflare Tunnel + Access | Same | Same | Same | Same | Yes | +0.5 day | Free tier | Public hostname behind Access SSO. Larger attack surface than a tailnet | Same |
| 3 | **Hooks + ntfy / Pushover / Telegram** | No | No | No | **Yes** | No | 0.5 day | ntfy free (self-host and ntfy.sh relay). Pushover $4.99 once | ntfy.sh topics are secret-by-name only, so self-host for real use | ntfy is instant on iOS only with a self-hosted server plus the `upstream-base-url` relay |
| 4 | **SSH + tmux** (Blink, Termius, Moshi) | Terminal | Yes | Yes | No | No | Medium, and **conflicts with the design**: ORC owns the pty, so sessions would have to run inside tmux/dtach | Free apps, some paid | Tailscale SSH is good. Keys on the phone | The session list is not mission-aware. Hard to use for 10+ sessions |
| 5 | **Remote desktop** (wayvnc + a VNC client; RustDesk; Sunshine/Moonlight) | Whole desktop | Awkward | Yes | No | Yes, but tiny | Medium. wayvnc is the best fit for Hyprland. RustDesk's unattended Wayland build is Debian/Ubuntu only. KasmVNC has no Wayland support I could find | Free | Tailnet-only is safe | A 1500x920 desktop UI on a 6" screen. A usable fallback, not a daily driver |
| 6 | **Native / Capacitor / React Native** client | Yes | Yes | Yes | APNs | Yes | Everything in option 2 **plus** an app shell | $99/yr, or 7-day sideloads on a free account | Same server | Gains real APNs and background. Loses nothing else vs a PWA for this use. Not recommended |
| 7 | **Claude Code on the web / Channels (Telegram)** | Chat | Yes | Yes (Channels relays permission prompts) | Yes | No | Low | In subscription | Cloud sessions are separate VMs and **cannot reach your ORC ptys**. Channels is a research preview | Not a path to The ORC |
| 8 | **Second desktop (macOS/Windows build)** | N/A | N/A | N/A | N/A | N/A | macOS small, Windows a real project | Free | N/A | **Does not help.** State and ptys are host-local, so it would be a separate ORC. |

Cross-device state: **don't sync state**. Syncing the `~/.config/the-orc` directory is unsafe (live JSON/SQLite, absolute worktree paths, ptys cannot move between hosts). Keep **one always-on host** (this Linux box) and let every other device be a client. Share code between hosts only through git branches.

## 4. Recommended path

### Now: quick win (no code)
1. In the main session and each coordinator, run `/rc` (or `/config` → "Enable Remote Control for all sessions"). Open the Claude app → **Code** tab.
2. In `/config`, enable **Push when actions required** and **Push when Claude decides**. Open the app once so the phone registers.
3. Optional belt-and-braces: add a `Notification` / `Stop` hook that posts to a **self-hosted ntfy** topic reachable over Tailscale. This covers workers, which can't use `/rc`.
4. Install Tailscale on the phone and the host. Keep the host awake (Remote Control and the ptys die if the machine sleeps).

Limits to accept: you get chat views of the sessions, not the mission tree or worker terminals. Workers don't appear unless the `--disable-slash-commands` rule or an `--rc` launch flag is changed (code change, out of scope here). Each interactive process registers as a separate entry in the app.

### Long term: ORC Remote (PWA over Tailscale)
A remote server inside the Electron process, serving the built renderer plus an RPC/WebSocket API. The phone gets a purpose-built **inbox-first** UI, with the full terminal as an escape hatch. Reasons:
- It is the only option that shows ORC state: needs-you queue, review approvals, questions, feed, workers and the terminal.
- The architecture makes the transport cheap (one `send()` and one handler registry).
- Tailscale gives encrypted, authenticated reachability with no public port. `tailscale serve` also provides HTTPS, which Web Push, the clipboard and PWA install all require.

## 5. Phased implementation plan (for the long-term path)

**Phase 0: spike (1 day).** Answer the unknowns before building:
- Does `tailscale serve` pass WebSocket upgrades to a local Node server?
- Does `--remote-control` (or `/rc`) work in an ORC-launched `claude` (env, permission mode, `--disable-slash-commands`)?
- Can iOS Safari run xterm.js acceptably, and does a Home-Screen PWA receive Web Push?

**Phase 1: transport and auth (5-7 days).**
- Handler registry in front of the `ipcMain.handle/on` bodies, feeding both Electron IPC and `POST /rpc/<channel>`.
- `send()` fans out to the BrowserWindow and to all WebSocket clients, with a per-client throttle for `missions:changed`.
- New `remote-server.ts` on a configurable host (default: the tailnet interface or loopback behind `tailscale serve`), static serving of the renderer build, and a browser `window.orc` shim (`fetch` plus one WebSocket) with reconnect and an initial state fetch.
- **Auth is mandatory:**
  - Device pairing (a one-time code shown on the desktop) that issues a long-lived per-device token. Revocable from the desktop.
  - HTTPS only, Origin check, rate limits.
  - Role-split: a read-only device scope versus one that can start, merge or push.
  - Do not reuse the control-server tokens or loosen the loopback/Origin rules.
- Concurrency: each handler must treat a second action on an already-settled item as a no-op or an error. This is not verified per handler.

**Phase 2: phone inbox, v1 screens (4-5 days).** A bottom-tab layout (Needs you, Missions, Terminal, More). Hide desktop-only controls: the repo folder picker, self-update, Run app, path links, native theme. Replace shell opens with `window.open` and clipboard with `navigator.clipboard`. Ship the needs-you list, answering `ask_human`, approving a review, and the feed. Defer the rest.

**Phase 3: terminal for touch (2-3 days).**
- Replay with sequence numbers, plus a driver lock for input.
- Size policy: phone is read-mostly and never resizes the pty, or a "take over" mode that resizes and then restores.
- An on-screen key bar (Esc, Tab, Ctrl, arrows).

**Phase 4: notifications (1-3 days).**
- Add a second `Notifier` sink fed by `diffViews`.
- Fastest: ntfy or Pushover (0.5 day). Web Push (VAPID, subscription store, `web-push`) takes 2-3 days and needs the Home-Screen PWA.
- Suppress while a remote client is foregrounded, using a per-client selection state.
- Drop the "window hidden" gate that currently skips pushes (`index.ts:109-116`).

**Phase 5: PWA polish (1 day).** Manifest, service worker for the shell, install prompt, offline/reconnect states.

**Phase 6: later.** Full responsive parity (6-10 days in total across the layout). A headless `createApp` split of `index.ts` (3-4 days) only if the host must serve with the desktop window closed.

Rough total for v1 (phases 0-5): **12-16 days**; full parity plus headless: **25-30 days**. These are judgment estimates, not measured.

## 6. Risks
- **Security is the main risk.** The endpoint can start `bypassPermissions` sessions, merge and push, so it is effectively a remote shell. Stay on the tailnet, require paired device tokens, and keep a read-only scope.
- The desktop and the server must be the **same process**. Two writers on `missions.json` corrupt state, so a separate headless instance must never share the data dir with the desktop app.
- The host must stay awake. A sleeping laptop stops the sessions.
- Responsive layout is the biggest cost and is easy to under-scope: the renderer has almost no responsive code today.

## 7. Cost summary
Tailscale personal plan: free. Remote Control: included in the Claude subscription. ntfy: free if self-hosted. Pushover: $4.99 once. Web Push: free. Apple Developer: $99/yr (only for a native client, not recommended). Cloudflare Tunnel + Access: free tier.

## 8. Open questions / unverified
- Does `--remote-control` at launch work for roles launched with `--disable-slash-commands` (workers)? The research says the flag exists. The code audit says `/rc` is unavailable to workers. This needs a spike.
- Whether `tailscale serve` passes WebSockets, and whether wayvnc works with RealVNC Viewer using TLS or RSA-AES (not verified).
- Whether Remote Control is available on the owner's plan and on each `claude-accounts` configDir.
- Whether Web Push is available in the owner's region on iOS (not verified).
- Whether a Remote Control session's "no Bypass from the app" rule interacts badly with ORC missions that run in bypass mode.
