# History browser (mission history-browser-for-past-missions, lead history-browser)

From usability-debate P6. A screen to browse and search a space's past mission records.

## What was built
- **Entry:** a "History" button in the RepoDashboard header (`onOpenHistory`); `App.tsx` keeps `historyRoot` and renders `HistoryBrowser` in place of the dashboard (Dashboard button goes back). No command-palette entry.
- **Main side:** `src/main/history-browser.ts` (`registerHistoryBrowserIpc`, called from `index.ts`): `history:list`, `history:read`, `history:search`. Types in `src/shared/history-types.ts`; preload `historyList/historyRead/historySearch`.
- **Sources:** the space's records dir (`spaces.recordsPath`, files `YYYY-MM-DD - name.md`) plus `<repo>/docs/history/*.md`; newest first. A missing records dir is "no records"; any other readdir error is shown as the unreadable-folder state.
- **Search:** the existing `HistoryIndex`; `search(o, collect?)` got an optional `collect` array that receives the ranked rows, so no second engine and the text output is unchanged.
- **Parsing (defensive):** `sections()` splits on headings outside code fences. Summary = first paragraph of a `Brief` / `Mission brief` section, else the first prose paragraph. Stats = body of a heading matching tokens/time/usage/duration/cost (also frontmatter `tokens:`/`time:` keys); absent means the box is simply not shown. Corrections = every `Corrections` section. `history:read` only reads `.md` files under the records dir or `<repo>/docs`.
- **Rendering:** tiny in-component markdown (headings, lists, fences, bold, code); no markdown dependency.
- **States:** loading skeleton, empty, no hits, search pending, unreadable folder, read error.
- **Replay:** `smoke-replay.ts` seeds two records after the dashboard shot and checks list, stats/corrections and search; screenshots `replay-history-browser`, `replay-history-search`.

## Mobbin references
Midday (list + document pane split), PandaDoc (search results with matched text), Craft (docs list with preview line).
