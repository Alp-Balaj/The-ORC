# integrate-diff-empty / diff-fix

**Root cause.** The Integrate screen (`MergeScreen`, `missions:diff` -> `missionDiff` -> `combinedDiff`) diffed
`baseBranch...integration/<mission>`, and `baseBranch` is `orc-integration`. Once the mission is merged into the ORC
branch, the integration branch is an ancestor of it, so the three-dot range is empty: 0 files, +0 −0, 0 commits, "No changes."

**Fix.** `combinedDiff(repo, mission, base, firstIntegration?)` (src/main/mission-git.ts): when the mission has integrations,
the base becomes `<first integration commit>^1` (the ORC branch just before the mission first landed). Its merge-base with the
integration branch is the fork point, so the diff is the mission's whole work, before and after integration and after later
merges or other missions landing. `missionDiff` and the Verifier pass `mission.integrations[0]?.commit`.

**Refresh.** `useDiff` deps in MergeScreen now include `integrated.commit`, `integrations.length` and `merged.length`
besides `integrationCommit`, so it reloads after lead merges and integrations (no cache in main: every call runs git).

**Integrations (N).** `diffIntegration` was already correct (previous integration commit, else first parent of the merge, to
this integration's commit); no change.

**Test.** tests/mission-git.test.ts "Integrate screen keeps showing..." with real git.
