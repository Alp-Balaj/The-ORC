# Header redesign (header-redesign lead)

Owner feedback: Integrate / Merge to main felt out of place in the header, the status line duplicated the sidebar and tree, and the buttons had no frequency order.

## Brief (approved)
Refs: Devin (https://mobbin.com/screens/1a6ad6ee-a724-4fe4-bfb8-0fcb80f98aeb), Replit (https://mobbin.com/screens/a72098df-885f-42d0-8abf-6427d5368413), Lovable (https://mobbin.com/screens/8ec16a72-4bc4-40e2-9c47-426f4d0ab638), Railway (https://mobbin.com/screens/13f218e8-bd5c-4c9e-b7a0-3e88ad2effb0). Thin top bar; status lives in lists; actions sit next to what they act on.

## What was built
- Header (`header`): sidebar toggle, title, paused / needs-you badges, waiting chip, plan usage, settings, `…` menu. No Integrate, Merge, Pause, progress summary, running count.
- Action bar (`action-bar`) between the tree and the feed (`App.tsx`): mission = Integrate (`open-merge`), Merge to main (`open-main-merge`, only filled button, `orc-count`), Run app (`run-app`, becomes `stop-app` while running). Main session = Integrate picker + Start/Stop. None on the dashboard. Labels hide under 22rem of strip width (container query, not window width).
- `…` menu (`mission-menu`): Pause/Resume mission, Open app, Stop app, Stop mission.
- Smoke replay: `viaBar` helper; new shots header-mission-paused, header-paused-menu-open, header-ready-to-merge; 1000px no-overflow check includes the bar.
- Merge screen text now says "Merge to main (under the tree)".
