# fix/ready-hold
Coordinator-only orc MCP tool `set_ready {ready, reason?}`. `ready:false` sets `Mission.readyHold {reason, at}` (persisted, on MissionView); `ready:true` clears it. `missionReady()` (renderer/lib/ready.ts) returns false while held. A successful integration (`integratedOk`) clears the hold; otherwise it stays until the coordinator clears it. Registered in control-server.ts, allowed in claude-launch.ts, mentioned in the coordinator prompt. No UI for the reason (kept minimal).

## Done lead still working
AgentView now has `inTurn`; missionReady() is false while any agent is mid-turn (a 'done' lead keeps status 'done' during PreToolUse). Before this, post-report_done edits were never committed: commit+merge ran only inside reportDone. Now the Stop hook re-runs afterDone for a worker with a doneSummary whose merge is merged/nothing (commitAll is a no-op when clean).
