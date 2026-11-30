# away-banner-layout: half-height layout under the "Since you were away" banner

Cause: `App.tsx` shell grid used rows `44px minmax(0,1fr)` unless the ready band showed. `SinceAway` (a `col-span-full` grid child) was not counted, so it took the `1fr` row and sidebar/main/aside auto-placed into an implicit row below. Same class as layout-half-height.

Fix: the shell grid is always `44px auto minmax(0,1fr)`. The ready band and `SinceAway` sit in one `col-span-full row-start-2` wrapper (`data-testid=banner-row`); empty it is 0px tall. Any new in-flow banner goes in that wrapper. The resumed-missions and app-restore banners are `absolute`, so they never take a grid row (checked, not changed).

Replay (`src/main/smoke-replay.ts`): simulates returning after 10 min (localStorage `orc.lastSeen` + blur/focus with shifted `Date.now`). States with `checkFills`: away banner collapsed, expanded (Main selected), expanded together with the ready band, dismissed (ready band, then Main). Screenshots `replay-away-banner-*`. The resumed banner needs a real restart, so it has no replay state.
