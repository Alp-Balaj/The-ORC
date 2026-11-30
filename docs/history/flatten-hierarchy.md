# Flatten the hierarchy (mission flatten-hierarchy)

The team-lead layer is removed. The hierarchy is now human → Main session → mission coordinators → the coordinator's own Claude Code subagents (Agent tool). All subagents write in one shared mission worktree. Plan: `docs/PLAN.md` § Hierarchy.

## What changed

- **Removed:** team-lead sessions; the `spawn_agent` and `stop_agent` MCP tools; `workerPrompt` and `mergerPrompt`; per-worker merges into the integration branch; the worker conflict hand-back; lead status `waiting` and `settledStatus`; the stuck-lead and idle-stop detectors (`checkIdleStops`, `idleStopMinutes`); the `lead` model role.
- **Mission branch:** each mission gets branch `mission/<name>` and worktree `<repo>/.orc/worktrees/<mission>/_mission`, stored on the mission record. The coordinator's cwd is that worktree.
- **Kept:** the short-lived ORC-branch conflict merge agent (role `merger`, still uses `report_done`, `orcMergerPrompt`). It now runs on the coordinator's model.

## New flow

1. The coordinator splits the work into subagents with disjoint files. They run in the foreground with no isolation, in the mission worktree.
2. The coordinator runs the free checks itself and fixes what they find.
3. The coordinator calls `integrate_mission`. The app commits the mission worktree (an app-owned commit) and starts the Verifier on the mission diff. The verdict arrives as a `[The ORC]` message.
4. The coordinator calls `integrate_mission` again. On a checkpointed mission, `mission.review` goes pending and the human reviews the mission diff (`approveReview` or `requestChanges`). Otherwise it proceeds.
5. The app merges `mission/<name>` into the ORC branch. A conflict goes to the merge agent.
6. The coordinator reports to Main with `SendMessage`.

The human's Integrate button also commits, but it skips the review. Queued non-checkpointed missions auto-integrate after a Verifier PASS or CONCERNS. "Ready to integrate" (`renderer lib/ready.ts`) means: coordinator idle, mission running, no hold, `integrationCommit` set and not already integrated, and no pending review.

## Compatibility

- Saved agents with role `worker` or `lead` are dropped on load.
- A saved `waiting` status becomes `idle`.
- The `lead` model key and `idleStopMinutes` are ignored.
- Old feeds' `spawn` and `waiting` kinds are filtered out.
- Missions made before this change keep `integration/<name>` and `_integration`. Their old coordinators resume with their saved cwd, the repo root, not the mission worktree.

## Judgment calls

- **Checkpointed** means the human reviews the mission diff once, before it merges into the ORC branch. Before, it was one review per worker.
- **`waiting` is removed.** The coordinator stays `working` while background subagents run.
- **The merge agent runs on the coordinator's model.**
- **The Verifier is triggered by `integrate_mission`,** not by "all teams merged".
- **Plan check is enforced by the prompt only.**

## Unverified

- No live run with a real coordinator and its subagents.
- The billed tests `tests/e2e.sh` and `tests/resume.sh` were not run.
- Legacy worker worktrees and branches are no longer cleaned up.
- The replay PNG review is pending. Renderer changes have not been checked on screen.

## Stale docs (not edited)

Found with `grep -rl -i -E "\blead\b|team.lead|spawn_agent|stop_agent|_integration|integration/" docs/`. Owners: HANDOFF is the owner's file, and ADRs are not edited here.

- `docs/HANDOFF.md`: lines 6-7 (team leads write notes), 11-12 (workers), 15 (`integration/<mission>`), 21 (team leads), 22 (`stop_agent`), 24-25 (tree stacks workers under leads), 26 (`_integration`), 32 (`lead` model), 43 (leads fanning out, not checked live).
- `docs/OVERNIGHT-REPORT.md`: lines 9 (`spawn_agent`) and 32 (`integration/<mission>`). A dated report, so it can stay as is.
- `docs/adr/0001-unattended-merges-into-integration.md`: `integration/<mission>` (lines 13, 60), and per-lead merges.
- `docs/adr/0002-gate-command-per-space-setting.md`: lines 30-31, the `_integration` worktree.
- `docs/DECISIONS-PENDING.md`: line 46, a conflict goes back to the worker (hand-back, now removed).
- `docs/history/*.md`: about 150 per-mission notes match. They are dated records of the team-lead and worker era and are not edited. The most relevant are `2026-11-20-team-leads-and-speed.md`, `2026-11-19-coordinator-stop-agent.md`, `lead-waiting-status-waiting-status.md`, `workflow-improvement-loop-and-models.md`, `allow-agent-to-handle-merges-merge-agent.md`, `improve-token-usage-audit-mcp.md`, `2026-11-19-m3-git.md`, `2026-11-20-run-app.md` and `mission-tree-*.md`. Many other hits are just the older "lead: <name>" note headers.
