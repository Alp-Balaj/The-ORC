# Header UI rework (header-ui lead)

## Brief
**What most examples do.** Linear ([screen](https://mobbin.com/screens/f71cec1e-a119-485b-9164-969169030e1a), [project header](https://mobbin.com/screens/f63720fa-32c2-42da-aa5a-9c8d2083053d), [issues](https://mobbin.com/screens/ef923b0e-9a40-4fdd-80f2-f3aafb4f36ce)): breadcrumb on the left, one or two icon buttons on the right, and everything secondary behind a single `…` menu (move, duplicate, favorite, delete). Status is quiet text, not chips.

**What the best one does differently.** Linear never shows a destructive or rarely used action in the bar; the primary action is the only filled control, and the `…` menu carries shortcut hints.

**Direction.** Title left; one quiet status line; right side: [waiting chip] [Pause/Resume icon] [Integrate] [Merge to main (primary)] [`…` menu] [plan usage] [settings].
- Mission variant: the App/Run app/Stop app segment, and Stop (mission) move into a `…` menu (`mission-menu`). Pause/Resume stays a visible icon button. Integrate and Merge to main stay visible (the main flow; Merge to main is the only filled button). Needs-you chip, progress summary (`N working · M done`) and paused/stopped badges stay next to the title; the progress summary is hidden below 1200px. Running count stays only at >=1600px.
- Main-session variant: title, Integrate picker, Merge to main, Start/Stop stay (already four items); no change besides spacing.
- Repo dashboard / no mission: title only (+ global waiting chip, usage, settings).
- Disabled states keep the same button, dimmed, with an explanatory title; menu items disable the same way (Run app with no run command).
- Narrow (~1000px): labels collapse to icons, usage and progress hidden, nothing wraps.

**21st.dev picks (adapted to our tokens, not dropped in).** [Menubar Compact](https://21st.dev/@uiable/components/menubar-compact) (single overflow trigger + dropdown), [Dropdown Menu](https://21st.dev/@originui/components/dropdown-menu) (item layout with icons). Built with our own popover pattern from HeaderSettingsMenu (no new dependency).

## What was built
- `components/HeaderOverflowMenu.tsx`: `…` trigger (`mission-menu`) + popover; items only in the DOM while open.
- Mission header: `open-app`, `run-app`/`stop-app`, `stop-mission` moved into `mission-menu`. Pause/Resume is an icon button. Integrate, Merge to main stay visible. Labels collapse under 1200px.
- Smoke replay: `viaMenu(testid)` helper opens the menu before clicking those testids; new shots `header-*` (no-mission, mission, menu-open, main-session, waiting, narrow at 1000px) and a no-overflow check. Replay passes.
