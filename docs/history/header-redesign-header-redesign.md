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

## Follow-up fixes
- Integrate is the filled button while the mission is ready to integrate (`integrateReady`); Merge to main is filled only when the ORC branch has something to merge and Integrate is not filled, so never both.
- Removed unused `working`, `doneCount`, `runningCount` from App.tsx. The menu's Stop app item now has testid `stop-app-menu` (bar keeps `stop-app`).
- Replay: `header-ready-to-integrate` is shot in the ready state before the merge screen opens; the Integrate check text is back to its original wording.
- **ask-human-modal reopen path:** `QuestionModal` (on `orc-integration`) reopens through a document-level capture click listener matching `[data-testid=waiting-chip], [data-testid=question-banner]`. Both testids still exist in App.tsx (waiting chip in the header, question banner above the terminal), so the path works unchanged. It is still testid matching, not an explicit hook; a future cleanup could pass an `onReopen` prop instead.
