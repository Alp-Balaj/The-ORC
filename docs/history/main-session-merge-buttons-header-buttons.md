# Main session header: Integrate + Merge to main

- New `src/renderer/src/components/MainSessionActions.tsx`, rendered in the main-session header in `App.tsx` (before Stop/Start). Mission/coordinator headers untouched.
- Integrate: dropdown picker of missions in the repo that are ready (`readyToIntegrate`: not merged to main, has merged workers, not already integrated at current integration commit, gate ok, Verifier status `done`). Per-mission Integrate or "Integrate all" (sequential) via existing `window.orc.integrate`. Empty state gives the reason; spinner while `integrating`; conflicts list points to the mission's Integrate screen (existing merge-agent flow).
- Merge to main: enabled when `orcDiff(repo)` has commits/files; always confirms in an in-header dialog, then `window.orc.mergeToMain`. Failure shows message + files + existing "Update orc-integration from main" (`updateFromMain`). Success sets the existing merge notice.
- No new IPC, no git logic. Typecheck passes; not visually checked via hidden replay.
