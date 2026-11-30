# usability-debate reconcile

Worktree was already at main (06f834c); our integration/usability-debate changes were ported on top by hand (`git diff main...integration/usability-debate -- src | git apply --reject`, then fixed rejects).

**Overlapping files** (both sides changed): claude-launch.ts, control-server.ts, index.ts, missions.ts, records.ts, preload/index.ts, App.tsx, shared/types.ts.

**Dropped (main already does it):**
- our coordinator/main-session prompt lines on the global rules file and the "Corrections" note (main has rules injection, `suggest_rule`, and curated `integrate_mission(corrections[])`).
- our `correctionsBody` in records.ts and the auto-Corrections write in `mergeToMain` (main's curated version in `integrateMission` stays).
- the `recordsApi as unknown` shim in mergeToMain.

**Kept / adapted on main's code:** status pills, SinceAway, header "waiting on you" chip, structured report_done (done/left/needs_from_human), ask_human options + answer buttons, stuck detector (`StuckIdleMin/StuckWaitingMin` constants re-added), Request changes, Verifier-findings button, Done-means + communication prompt lines in the lead prompts, `usageBody` (records.ts) now imported directly and written in `mergeToMain`; tokens.ts formatters. index.ts control handlers pass the new args through.

**Test fixes:** smoke-replay "names tree" check now matches `/waiting on leads/i` (status pill capitalises). The header running-count text hides below 1600px so it doesn't crowd the breadcrumb.

**Verified** in a scratch export of main + our files: typecheck, build and the hidden replay (`ORC_SMOKE_SCENARIO=replay`) pass; screenshots show the pills, tree and header chip. `tests/control-server.smoke.ts` fails on main already (stale tool-name list). The replay doesn't seed SinceAway, ask_human options or Request changes, so those are not checked visually.
