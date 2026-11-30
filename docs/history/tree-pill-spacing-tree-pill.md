# tree-pill-spacing: StatusPill in tree nodes

- `StatusPill` got a `tree` prop: fixed 14px height, 10px text, 12px line-height, no vertical padding (the default pill is unchanged, so sidebar and agent-card pills are untouched).
- `MissionTree.tsx` passes `tree` in both node variants (compact row and card). The pill is `min-w-0 max-w-full` and the token count is `shrink-0`, so a long reason ellipsises first. Full label stays in the `title` tooltip.
- Checked with the hidden replay (screenshot-03-replay-mission-1.png, screenshot-22-replay-main-tree.png).
