# QA sessions: renderer side (mission qa-sessions, worker qa-ui)

Built on the current architecture (one coordinator per mission). Contract: `docs/history/qa-sessions-qa-backend.md`.
Nothing tied to gating or leads was ported from `integration/new-feature` (9d243c1): no QA-before
setting, hold, override, focus popover or Run QA on agent cards.

## What was built
- `components/QaControls.tsx`
  - `latestQa(mission)`: the last entry of `qaRuns` (newest last).
  - `QaRunButton`: "Run QA" calls `window.orc.runQa(mission.id)`. It is disabled with a spinner ("QA running…") while
    the latest run is running, while starting, and when the mission isn't running. If `ok: false`, it shows a small error popover.
  - `QaBadge`: a chip (running / passed / failed / error, with the finding count). Clicking it opens a panel with
    the state, short commit, trigger (Run QA / coordinator), focus, summary, and findings (severity pill, title, detail).
    It closes on Escape or an outside click.
  - `useQaSkipConfirm(repo)` returns `{ guard(proceed), dialog }`. `guard` calls `qaSkips(repo)`. If the list is empty it
    proceeds; otherwise it renders `QaSkipDialog`, "Are you sure you want to skip QA?", which lists each mission
    with its reason (no QA run / QA running / QA failed / QA error). No cancels, Yes runs the merge.
    If `qaSkips` itself throws, the merge proceeds (the check never blocks a merge the human asked for).
- App header (mission selected, not merged to main): `QaRunButton` and `QaBadge` (`data-testid=header-qa`).
- Merge to main, from both entry points, goes through the guard:
  - MainSessionActions: after its own "Merge … into main?" confirm.
  - OrcMergeScreen: the "Merge to main" button.

  Integrate never touches QA.
- QA sessions (`role: 'qa'`) get a "QA" label in the MissionTree card and the AgentCard. The tree aria label says "QA session".
- ModelFields `roleLabel.qa = 'QA'`, so the QA row shows wherever the per-role models are edited.
- `lib/ready.ts`: a live QA session's `merge` state no longer blocks "ready to integrate". A QA session mid-turn
  still does (the inTurn check).

## Replay (src/main/smoke-replay.ts)
- Seeds `qaRuns` on the first mission (m1) directly on the Missions map:
  - one running run: `qa-header-running`;
  - then a passed run (1 finding) and a failed run (3 findings), with the badge clicked open: `qa-header-badge-expanded`.
- Merge to main from OrcMergeScreen: waits for the skip dialog (`qa-skip-dialog`), checks that No cancels, then the
  existing retry loop clicks Yes.
- Space settings: opens "Per-role models" and checks for the `model-qa` field (`qa-model-settings`).

## Visual check
The replay was run with `ORC_SMOKE_SCENARIO=replay`. Every QA check passed: Run QA disabled while running, the badge
expands to 3 findings, Merge to main asks, No cancels, Yes merges (space-b's merge then completes), and the model QA row exists.
Screenshots:
- `qa-header-running`: "QA running…" disabled button plus the green running chip.
- `qa-header-badge-expanded`: the failed run panel with summary, focus, commit and HIGH/MEDIUM/LOW findings.
- `qa-skip-dialog`: on OrcMergeScreen, m3 listed as "no QA run".
- `qa-model-settings`: Space settings, Per-role models with the QA row.

Two non-QA replay checks failed: "overview git graph lists real commits" and "clicking a commit opens its detail".
The reason: `~/Documents/Projects/orc-sandbox` had lost its git repo. With the owner's OK it was re-created
with a single initial commit, so the overview graph fixture has too little history. These failures are not caused by this change.

## Not verified
- A real QA session (billed) and `runQa` returning `ok: false` (the error popover was not shown).
- The skip dialog from the MainSessionActions entry point was not captured. It uses the same hook and dialog as
  OrcMergeScreen, after the existing "Merge … into main?" confirm.
