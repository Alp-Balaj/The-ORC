# Mobile access to The ORC: external research

Checked 2026-12-06. Read-only research; no code changed. **[UNVERIFIED]** marks claims I could not
confirm from a primary source (from memory, a vendor blog, or a single user report).
Context: The ORC is an Electron app on Linux (Omarchy, Hyprland = wlroots Wayland). It owns node-pty
terminals that run interactive `claude`. Goal: view, type, approve and get notified from an iPhone.

## TL;DR (recommendation order)

1. **Claude Code Remote Control** covers view, type, approve and push notify with zero new infra, for
   any interactive `claude` (including ones inside ORC's ptys). Needs a claude.ai subscription login.
2. **ORC-served PWA over Tailscale** (`tailscale serve` + xterm.js + Web Push or ntfy) is the real
   "full ORC on the phone" answer. It is the only option that shows ORC's own UI (missions, workers).
3. **SSH + tmux (Blink/Termius/Moshi)** is a fallback terminal. It requires ptys that live in tmux,
   which conflicts with ORC owning the pty.
4. **VNC/RDP/Sunshine of the whole desktop** works but is poor on a phone screen, and Wayland makes it
   fiddly. Treat it as a last resort.
5. Notifications without Remote Control: **ntfy** (free, iOS instant via APNs relay) fired from
   Claude Code hooks.

---

## 1. Remote desktop over Tailscale (Wayland / Hyprland)

Tailscale base facts: Personal plan is free, up to 6 users, unlimited user devices, non-commercial
(https://tailscale.com/pricing, 2026-12-06). iOS app is in the App Store; "VPN On Demand" can
auto-start the tunnel, but any other active VPN disables it, and one iOS 26.2 bug report says it is
unreliable (https://tailscale.com/kb/1291/ios-vpn-on-demand, https://github.com/tailscale/tailscale/issues/18292).

| Option | Wayland/Hyprland | iOS client | Notes |
|---|---|---|---|
| **wayvnc** | Yes, wlroots only (Hyprland OK; GNOME/KDE/Weston not). Can capture a headless output. | Any VNC viewer: RealVNC Viewer, Jump Desktop | Best-fit VNC server for Hyprland. |
| **RustDesk** | Wayland "experimental" in stable; unattended/login-screen Wayland access is an Aug 2026 *preview* build, x86_64 Debian/Ubuntu only (Arch, Omarchy's base, promised later). | RustDesk iOS app | Not recommended on Arch/Omarchy yet. Sources disagree on version numbers. |
| **Sunshine + Moonlight** | KMS capture (needs `setcap cap_sys_admin+p` on the binary) or wlroots capture. Community scripts exist for a headless Hyprland virtual monitor. | Moonlight (iOS) | Low latency video, built for games. Overkill; touch input is awkward. |
| **KasmVNC** | No Wayland support found; it is an X11 stack (DRI3 mentioned). [UNVERIFIED: no explicit statement found] | Browser (no app) | Skip on Hyprland. |
| **noVNC** | Web client for any VNC server, so wayvnc + noVNC (websockify) gives browser access. | Safari | Works, but you host the proxy yourself. [UNVERIFIED on iOS Safari keyboard quality] |

**wayvnc details** (https://github.com/any1/wayvnc, https://man.archlinux.org/man/wayvnc.1.en):
- Listens on localhost by default. README says do not expose it to public networks; use SSH tunnel/VPN.
- Auth: VeNCrypt (TLS + user/password) or RSA-AES (trust-on-first-use, like SSH). DES is legacy and
  unencrypted. Choose TLS or RSA-AES and bind to the Tailscale IP only.
- Headless: `hyprctl output create headless` then `wayvnc -o HEADLESS-1`. A Hyprland forum post warns
  Hyprland will not fully start with no valid output
  (https://forum.hypr.land/t/remote-desktop-with-hyprland/270). If the monitor is off or DPMS'd, capture
  can stall. [UNVERIFIED: exact behaviour on current Hyprland]
- iOS clients: a Jump Desktop forum user reported it worked with wayvnc only after turning auth off
  (https://support.jumpdesktop.com/hc/en-us/community/posts/35250902512653). RealVNC says its viewer
  interoperates but I found no documented test (https://www.realvnc.com/en/blog/wayvnc-vs-realvnc/).
  **Test the exact viewer against RSA-AES/TLS before relying on it.**
- RealVNC's own *server* does not support Wayland on Linux
  (https://help.realvnc.com/hc/en-us/articles/4417193011857). Irrelevant for wayvnc + RealVNC *Viewer*.

**Covers:** view, type, approve (anything on screen). Notify: none.
**Setup effort:** medium (headless output, autostart, TLS/RSA keys, viewer config).
**Security:** safe if bound to the tailnet only (WireGuard plus VNC auth). You expose the whole desktop,
not just ORC, so a stolen phone means desktop access.
**iOS limits:** a 1920px desktop on a 6" screen means pinch-zoom and a tiny touch target. The iOS
keyboard has no Esc/Ctrl/Tab row in most VNC apps. Tailscale tunnel can drop in the background.
**Cost:** wayvnc, noVNC, RustDesk and Sunshine are free. Jump Desktop and RealVNC Viewer pricing was not
checked. [UNVERIFIED]

## 2. Serve a web app / PWA over Tailscale (or Cloudflare)

**Tailscale Serve** (https://tailscale.com/kb/1242/tailscale-serve): reverse-proxies a local port to
your tailnet only, with an auto-provisioned TLS cert on `<host>.<tailnet>.ts.net` and MagicDNS names.
`tailscale serve --bg 3000` (or `--https=443 localhost:3000`) persists across reboots. `tailscale funnel`
is the public-internet variant; **do not use Funnel** for a shell-equivalent service.
- Enable HTTPS certs and MagicDNS in the tailnet admin console first (one-time).
- HTTPS is required for service workers, Web Push and PWA install, so Serve's real cert solves that
  with no self-signed warnings.
- WebSocket: the Serve page does not mention it. In practice it is a plain TCP/HTTP proxy and WS works.
  [UNVERIFIED in docs; verify in a spike]
- Security: only tailnet devices can reach it; add Tailscale ACLs. The app should still require its own
  auth token (a leaked tailnet device should not equal a root shell).
- Cost: free (Personal plan).

**Cloudflare Tunnel + Access** (https://developers.cloudflare.com/cloudflare-one/policies/access/):
`cloudflared` makes an outbound tunnel to a public hostname; Access puts an IdP/one-time-PIN login in
front. Needs a domain on Cloudflare. Free tier covers up to 50 users [UNVERIFIED: not on the page I
fetched]. WebSockets are proxied by Cloudflare [UNVERIFIED here]. Trade-off: the service is internet
reachable behind Cloudflare's auth (bigger attack surface than a tailnet), but needs no VPN app on the
phone. Access service tokens are for scripts, not browsers.

**WebSocket on iOS Safari:** supported natively. Safari suspends background tabs and PWAs, so the socket
dies when you switch apps. The client must auto-reconnect and replay the terminal buffer. Server-side
scrollback per pty is required. [General knowledge, no single primary source]

**xterm.js on mobile Safari** (reports only, no official mobile support):
- README officially supports "latest evergreen browsers", including Safari, but mobile is not a target.
  Issue #5377 (Jul 2025) asks for touch support: selection handles, context menu
  (https://www.goodfirstissue.org/xtermjs/xterm.js/issues/5377).
- Input goes through a hidden helper textarea; iOS composition events can drop input (PR #5614,
  https://github.com/xtermjs/xterm.js/pull/5614).
- The iOS software keyboard has no Esc, Ctrl, Tab or arrows. You must add your own on-screen key bar
  (Esc, Tab, Ctrl-C, arrows, Enter, "1/2/3" for permission prompts).
- Resize on keyboard show/hide needs `visualViewport` handling (as ghostty-web does). Selecting and
  copying text needs workarounds; one open-source project (agentboard) documents iOS-specific fixes
  (https://deepwiki.com/gbasin/agentboard/7.3-ios-specific-features).
- Claude Code's TUI redraws heavily, so phone-width terminals (about 40-50 cols) wrap badly; consider
  sending a different pty size per client or a "read-only transcript" view instead.

**Covers:** whatever you build: view, type, approve, plus ORC's own UI. Notify via Web Push/ntfy (section 6).
**Setup effort:** high (a build), but all code you control. **iOS limits:** see PWA notes in section 5.

## 3. Claude Code's own mobile paths

Primary source: https://code.claude.com/docs/en/remote-control (fetched 2026-12-06),
https://code.claude.com/docs/en/mobile.

**Remote Control (RC)**: drives a Claude Code session running on *your* machine from claude.ai/code or
the Claude iOS/Android app (**Code** tab).
- **Requirements:** Pro, Max, Ultra, Team or Enterprise. **API keys are not supported**; `ANTHROPIC_API_KEY`,
  `apiKeyHelper` or `ANTHROPIC_AUTH_TOKEN` taking precedence causes "Remote Control requires claude.ai
  subscription auth". Login via `/login`. Team/Enterprise: an Owner must enable the toggle. Not available
  on Bedrock/Vertex/Foundry, or when `ANTHROPIC_BASE_URL` points off `api.anthropic.com`. Unavailable if
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` or `CLAUDE_CODE_DISABLE_FEATURE_FLAGS` is set. Off under
  ZDR/HIPAA orgs.
- **Which sessions:** three modes. (a) `claude remote-control` is a server that spawns sessions on
  demand (`--spawn same-dir|worktree|session`, `--capacity N` default 32). (b) `claude --remote-control`
  or `--rc ["name"]` starts a normal **interactive** session with RC on. (c) `/remote-control` (or `/rc`)
  inside an already-running interactive session turns it on. So **an interactive `claude` started by
  ORC in a node-pty works**: ORC can add `--remote-control` (`--rc`) to its launch args, or the user
  types `/rc`. The terminal shows an `/rc active` footer and the session URL/QR.
- **Per process:** each interactive process registers *one* remote session, so a mission with a
  coordinator and N workers shows N+1 entries in the Code list. Name them with `--name`, or set
  `--remote-control-session-name-prefix` / `CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX` (default is the
  hostname). "Enable Remote Control for all sessions" in `/config` auto-connects every interactive session.
- **What the phone gets:** the conversation, tool activity, subagent progress, in sync both ways.
  Send messages and attach photos/files. Approve or deny permission prompts and answer
  `AskUserQuestion` (forwarded prompts stay open until answered; some other dialogs expire after
  5 min, `dialogExpiry`). Switch among Manual/Accept edits/Plan/Auto; **Bypass permissions cannot be
  selected from the app**. Works: `/compact /clear /context /usage /model /effort /rename /mcp` etc.
  Local-only: `/plugin`, `/resume`. It is a chat view, not a terminal mirror, so it will not show
  ORC's xterm or non-Claude shell output.
- **Same-permission-mode rule:** ORC requires one permission mode per mission (CLAUDE.md). RC does not
  change the session's mode unless you change it from the phone. [Inference]
- **Security model:** outbound HTTPS only, **no inbound ports**; registers with the Anthropic API and polls;
  short-lived scoped credentials; all traffic through Anthropic over TLS. The **transcript is stored on
  Anthropic servers** while connected (retention per the data-usage policy). Execution and filesystem
  stay local. Optional **Trusted Devices** (enrolled phone/browser) can be required.
  `disableRemoteControl` setting turns the feature off.
- **Limits:** the local `claude` process must keep running; the machine must be awake. Reconnects after
  sleep or network drop. HTTP 403 retry for 3 min; server mode exits after about 10 min offline;
  interactive disconnects after about 30 min of failed heartbeats, then run `/rc`. Resuming with
  `/resume` or `/teleport` can disconnect it.
- **Cost:** included in the subscription (counts toward plan usage).

**Push notifications (official):** with RC active, run `/config` and enable **Push when Claude decides**
(proactive, e.g. long task done) and/or **Push when actions required** (permission prompts, questions).
Needs v2.1.110+ [from a secondary summary; the docs page names the toggles but I did not see the version
there], the Claude app signed in to the same account, and iOS notification permission. `/config` shows
"No mobile registered" until the app is opened once. Pushes are suppressed while you type in the
connected terminal; `CLAUDE_CLIENT_PRESENCE_FILE` skips pushes whenever you are at the machine. iOS
Focus modes can delay them. Beyond those two toggles there is no per-event configuration. You can also
say "notify me when the tests finish" in the prompt.

**Claude Code on the web (cloud sessions):** https://code.claude.com/docs/en/claude-code-on-the-web.
Runs in an Anthropic-managed VM (or an org's self-hosted environment), cloned from GitHub; Pro/Max/Ultra/Team/
Enterprise-with-premium-seat; no separate VM charge. It is a different session, not your ORC ptys,
so it cannot reach local files. Use it for detached tasks only.

**Channels (research preview):** https://code.claude.com/docs/en/channels. Telegram, Discord or
iMessage (macOS-only) plugin pushes your chat messages into a running local session, and replies come back.
Needs Bun, started with `--channels plugin:telegram@claude-plugins-official`, and a claude.ai login
(or Console key). Channel servers that declare "permission relay" can forward permission prompts, so you
can approve from Telegram. Sender allowlist and pairing code gate it. Only works while the session is
open. Flag syntax may change. Anyone allowlisted can approve tool use. Only for the first-party plugins on
Anthropic's allowlist.

**Hooks / Notification hook:** https://code.claude.com/docs/en/hooks. `Notification` fires with matchers
`permission_prompt`, `idle_prompt`, `agent_needs_input`, `agent_completed`, `elicitation_dialog` and
others (`|` combines). It cannot block, and its exit code is ignored. Stdin JSON has `session_id`, `cwd`,
`hook_event_name`, `message`. `Stop` fires when Claude finishes (input includes `last_assistant_message`).
`PermissionRequest` also exists. Hooks work for any session started by ORC, with no RC or Anthropic
service needed, so they are the right trigger for ntfy/Pushover/Telegram (section 6). Note ORC already
injects settings per session (`src/main/claude-launch.ts`), so hooks can be added there. [Not read; from
CLAUDE.md]

## 4. SSH + tmux on iOS

- **Clients:** Blink Shell (SSH + Mosh; roams across IP changes and "survives device reboot" per its
  listing), Termius (SSH/SFTP/Mosh, free tier), Moshi, meshTerm, SSHHIP, VVTerm, Secure ShellFish. Several
  advertise Tailscale SSH and tmux attach (App Store listings, vendor claims):
  https://apps.apple.com/app/blink-shell/id1594898306, https://apps.apple.com/app/termius-ssh-shell-console-terminal/id549039908.
  Pricing not checked. [UNVERIFIED]
- **Tailscale SSH** (https://tailscale.com/kb/1193/tailscale-ssh): `tailscale set --ssh` on the Linux host;
  needs an ACL `ssh` rule; no keys to manage; host keys are distributed by the control plane. Optional
  "check" mode re-auths via the IdP (default 12 h). The doc says "any device running Tailscale" can
  connect but does not name iOS explicitly. Port 22 only. Restarting `tailscaled` kills active sessions.
  Any OS user on the client can connect, so a stolen phone is a risk; use check mode.
- **Mosh** needs UDP 60000-61000 (works over the tailnet) [from general knowledge, UNVERIFIED here]. Plain
  SSH over Tailscale survives IP changes as long as the tunnel stays up.
- **Covers:** full terminal: view, type, approve, in any shell or `claude`. No ORC UI. No push.
- **The pty problem:** ORC's Electron main process owns the node-pty master. An SSH client cannot
  attach to an existing pty from outside. Options, with trade-offs:
  1. **Run each Claude session inside tmux** (ORC spawns `tmux new -A -s orc-<id> claude ...` in its
     pty; the phone does `tmux attach -t orc-<id>`). Simple and robust, and the session survives ORC
     restarts (a recovery bonus). Cost: two terminal layers (tmux's own keys/scrollback/escape handling inside
     xterm), tmux-set mouse and clipboard quirks, a window-size fight (smallest attached client wins, so the
     phone shrinks the desktop view unless `window-size latest` and `aggressive-resize` are set), and
     Claude Code's own terminal features (bracketed paste, OSC, images) are filtered by tmux.
  2. **dtach/abduco** instead of tmux: a thinner layer (just a socket, no windows or status bar), so better
     pass-through. Same ownership change: ORC would attach to dtach rather than own the pty directly.
  3. **ORC fan-out server:** ORC keeps the pty and also exposes it over its own WebSocket (the PWA in
     section 2). No tmux, but you must build it. This is the cleanest fit with "ORC owns the pty".
  4. `reptyr`/ptrace steal-the-pty tricks need `ptrace_scope=0`. Fragile, not recommended. [UNVERIFIED]
- **Security:** key-based or Tailscale-SSH auth over the tailnet is strong.
- **iOS limits:** keyboard has Esc/Ctrl via the app's key row (Blink/Termius have these); the TUI is small;
  the app is suspended in the background (Mosh and tmux hide that).

## 5. Native / Capacitor / React Native vs PWA

- **Apple Developer Program:** 99 USD per year (https://developer.apple.com/programs/whats-included/).
  TestFlight is part of App Store Connect (members only); builds expire after 90 days and the tester limits
  are 100 internal / 10,000 external [from general knowledge, the page did not state them].
- **Free Apple account sideloading** (Personal Team in Xcode, https://developer.apple.com/support/compare-memberships/):
  app and profile expire after **7 days**, max 3 devices, max 3 apps per device, max 10 App IDs. Needs a Mac
  with Xcode. Impractical for a daily tool. Alternative sideload stores (AltStore etc.) were not researched.
- **Native (Swift) / React Native / Capacitor:** needs a Mac plus Xcode to build and sign (Capacitor wraps
  the same web UI). Gains: reliable background push (APNs), a real keyboard accessory view, Keychain, and a
  background-safe WebSocket (still limited). Costs: $99/yr, a Mac, signing/review churn, and a second UI to maintain.
  An Electron-only developer on Linux cannot build iOS apps without a Mac (or a cloud Mac CI). [General
  knowledge]
- **PWA:** free, no Mac, no review, updates on deploy. Add to Home Screen gives a standalone window.
  Limits: no background execution (socket dies when suspended), storage may be evicted after inactivity
  [UNVERIFIED], Web Push only after Home Screen install (section 6), no custom keyboard bar below the
  system keyboard (build an in-page key bar above it).
- **Recommendation:** PWA first. Move to Capacitor only if push reliability or keyboard UX proves
  inadequate (then the $99 and a Mac are required).

## 6. Notifications

| Channel | iOS delivery | Cost | Notes |
|---|---|---|---|
| **Claude app push (RC)** | APNs via Anthropic | included | Section 3. Only for RC-connected sessions; also lets you answer. |
| **ntfy** | Instant via APNs relay: a self-hosted server sets `upstream-base-url: https://ntfy.sh`, which sends only a poll request (message ID plus hash of the topic) via Firebase/APNs; the phone then fetches the real message from your server. Without upstream, delivery can take 20-30 min to hours. https://docs.ntfy.sh/config/#ios-instant-notifications | Free (self-hosted, or ntfy.sh topic); ntfy.sh limits not confirmed [UNVERIFIED] | Hook: `curl -d "msg" -H "Title: ORC" ntfy.sh/<secret-topic>`. A public ntfy.sh topic is only protected by an unguessable name, so self-host and use access control for real use. The iOS app must reach your server (tailnet or public). |
| **Pushover** | APNs | 4.99 USD one-time per platform, 30-day trial, 10,000 messages/month free (https://pushover.net/pricing) | Simplest, with priority levels and acknowledgement. Message goes through Pushover's servers. |
| **Telegram bot** | Telegram's push | free | Create via BotFather; `curl https://api.telegram.org/bot<token>/sendMessage`. Also the base of the Channels plugin (two-way). Content goes through Telegram. |
| **Web Push (PWA)** | APNs via Apple | free | Needs: Home Screen web app (not a Safari tab), iOS 16.4+, HTTPS, web app manifest, `Notification.requestPermission()` from a user gesture, a service worker, and VAPID keys. https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/ Per vendor guides (secondary, not Apple): denying the prompt means no re-prompt; deleting the icon deletes the subscription; iOS 26 opens every Home Screen site as a web app by default; EU availability is [UNVERIFIED]. The standard `web-push` npm library handles VAPID. |

**Hooks to trigger:** configure `Notification` (`permission_prompt|idle_prompt`) and `Stop` hooks. The
script reads the stdin JSON (`session_id`, `cwd`, `message`) and POSTs to ntfy/Pushover/Telegram, or
better, POSTs to ORC's own local endpoint so ORC can decide (it knows the mission, worker name, and whether
the human is looking at the desktop). Hooks cannot approve anything; they only notify. A hook plus a tap
that opens the PWA at the right session is the closest equivalent to RC's flow.
Source: https://code.claude.com/docs/en/hooks.

## 7. Running The ORC on macOS / Windows; sharing state across machines

- **Electron** runs on Linux, macOS and Windows. **node-pty** supports all three: macOS needs Xcode CLT;
  Windows uses ConPTY (Windows 10 1809+/build 18309+; winpty removed) and needs Python, a C++ toolchain,
  the Windows SDK and Spectre-mitigated libs to compile (https://github.com/microsoft/node-pty). The repo
  already notes pnpm 12 `allowBuilds` for native modules.
- **Real porting risks** are in ORC code, not Electron: it spawns `claude` and uses shell, paths, git
  worktrees and `scripts/*.sh`. POSIX-only assumptions (bash scripts, `kill`, `/home` paths, signals,
  quoting) will break on Windows. macOS is likely a small lift, Windows a real project. [Inference, not
  audited here.] Claude Code itself runs on all three.
- **A Mac or Windows ORC does not help the phone goal.** It would be a second, separate host. State
  (`~/.config/the-orc`, mission worktrees, live pty sessions, Claude transcripts) is machine-local.
- **Sharing state across machines:** syncing the state dir or worktrees with Syncthing/Dropbox or git is
  risky: SQLite/JSON files being written by a live app, worktree `.git` links with absolute paths,
  two ORCs racing on the same mission, and session IDs/pty processes cannot move between hosts at all.
  [Inference from the architecture; standard SQLite-over-sync-folder warnings.]
- **Conclusion:** one always-on host (the Linux desktop) plus remote access (sections 2-4) is the
  sound design. If a second machine is wanted, give it its own missions and repos and keep Git as the
  only shared layer (push/pull branches), never the ORC state.

## Option comparison

| | View | Type | Approve | Notify | Shows ORC UI | Setup | Extra cost |
|---|---|---|---|---|---|---|---|
| Remote Control + Claude app | yes (chat view) | yes | yes | yes (official push) | no | very low | none (subscription) |
| ORC PWA over Tailscale Serve | yes | yes | yes | Web Push or ntfy | yes | high (build) | none |
| SSH + tmux + Blink/Termius | yes (terminal) | yes | yes | no | no | medium | client apps [UNVERIFIED pricing] |
| wayvnc + VNC client | yes (desktop) | awkward | yes | no | yes (tiny) | medium | none |
| Hooks + ntfy/Pushover | no | no | no | yes | no | low | 0 / 4.99 USD |
| Channels (Telegram) | chat | yes | yes (relay) | yes | no | low-medium | none |

## Open questions to settle by a spike (not researched here)

1. Does adding `--remote-control` to an ORC-launched `claude` keep working with ORC's launch env
   (`ANTHROPIC_BASE_URL`, API key, `DISABLE_NONESSENTIAL_TRAFFIC` unset) and with the mission's
   permission mode? Does the phone's "no Bypass" rule collide with ORC's bypass-mode missions?
2. Does `tailscale serve` pass WebSocket upgrades to Electron's local HTTP server?
3. Does the target VNC viewer authenticate against wayvnc with RSA-AES/TLS?
