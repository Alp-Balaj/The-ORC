# main-tree-workers (coordinator-tree-workers)

## Brief (Mobbin research, before code)
- Nested trees in shipped apps use a disclosure chevron on the parent row, children indented under it, and the collapsed row keeps a count. Notion's sidebar shows a small triangle per page with children hidden until opened (https://mobbin.com/sites/sections/0e62a6af-02d5-4189-a53b-d432df4ba438).
- Jasper's collapsible sections use a labelled "Show / Hide Content" toggle on the parent card, with children inside it (https://mobbin.com/sites/sections/d6bb28c1-4ee0-4d1e-b66e-6db7c2f77198).
- Contra's sidebar nests sub-items under a section with a chevron on the header (https://mobbin.com/screens/4a2cf582-ecda-4f13-8b16-be79fd90aa05). Productboard's rows fold with a chevron per section (https://mobbin.com/screens/5e5f4ee5-ba3a-4fce-a641-af01951d7c18).
- Direction: keep the existing stacked tree (no new layout). Each coordinator card gets a chevron (Notion/Jasper), and its workers stack under it as rows. A folded card shows a "N workers" count instead of the progress bar. Nothing new is invented: no extra panels or colours.
- Building blocks: none from 21st.dev; the existing MissionTree, StatusDot and status colours are reused.

## What changed
- `App.tsx` `mainGraph`: each mission's shown workers (`shownAgents`, the same filter the mission tree uses) are added under their coordinator. Keys are `sessionName`, since short agent names repeat across missions. A worker whose parent is no longer shown hangs off its coordinator.
- `App.tsx` `mainCollapsed`: a coordinator is folded by default when its mission is not running (`state !== 'running'`). A click on the chevron records the user's choice in `mainFolds` and overrides the default until the app restarts.
- `App.tsx` empty state: with no missions in the space, the Repo coordinators aside shows "No missions in this repo yet..." instead of a lone `main` node.
- `MissionTree.tsx`: new opt-in prop `collapse` (`TreeCollapse`). Only the Main tree passes it. Agents under a folded node are left out of the graph; the folded node's card gets a chevron button (stops propagation so the click does not select) and a "N workers" badge. A top-level card with no children says "no workers yet". The Mission tree passes no `collapse`, so its behaviour is unchanged.
- `smoke-replay.ts`: new final step in `runReplay` (Main selected, after the mission-1 stop and dismiss). It checks that the stopped mission folds by default with "1 worker", that Show brings the worker back, that a running coordinator with no workers says so, and that clicking a worker opens its terminal.

## Verification
- `pnpm typecheck`: clean.
- Hidden replay (`ORC_SMOKE_SCENARIO=replay`, free): all checks ok, including the four new Main-tree checks. Screenshots: `/tmp/claude-1000/-home-alpi-Documents-Projects-The-ORC--orc-worktrees-main-tree-workers-coordinator-tree-workers/05c20327-19f4-4d00-9662-f97cc35957cc/scratchpad/replay/screenshot-12-replay-main-tree.png` (expanded) and `.../screenshot-11-replay-main-tree-folded.png` (folded).
- Not covered by the replay: the empty state (a space with no missions). Long mission names truncate on the narrow card; the hover card shows the full name.

## Facts
- The default is folded for stopped missions and open for running ones. The replay confirms the folded default for a stopped mission; the open default for a running one is only confirmed by the expanded screenshot after the user Show click.
