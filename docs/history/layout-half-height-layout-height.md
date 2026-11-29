# layout-half-height: layout fills only top ~45%

Root cause: `src/renderer/src/App.tsx` shell grid used rows `44px auto 1fr` whenever `showBand && mission`,
but the ready band itself only renders when also `!mainSelected && !dashRoot`. With the Main session selected
(the state after a resume) the band was absent, so sidebar/main/aside auto-placed into the `auto` row and
shrank to content height; the `1fr` row was empty.

Fix: row template now uses the same condition as the band render. No window/terminal sizing was involved.
