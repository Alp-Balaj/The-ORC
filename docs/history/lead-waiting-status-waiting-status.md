# lead-waiting-status/waiting-status
- New AgentStatus 'waiting' = lead's own turn ended, background subagents (SubagentStart/Stop counter) still run. Never done: not in missionReady, not auto commit/merge (Stop skips afterDone while subagents>0), not idle-stop.
- `settledStatus()` in src/shared/types.ts is the one derivation (waiting > done > idle). Labels/colours: AgentCard.tsx maps (statusLabel, StatusDot) + token `--color-waiting` (teal) in app.css; tree glyph is an hourglass; summary bar has a "waiting" count; Badge variant 'waiting'. Import from AgentCard for other views.
- Transitions (missions.ts handleHook): SubagentStart when not in a turn (idle OR done) -> waiting; last SubagentStop -> done/idle (a task-notification UserPromptSubmit then makes it working); Stop with subagents -> waiting; SessionEnd of a waiting reported worker -> done.
- Subagent PreToolUse/PostToolUse (agent_id set) while the lead is not in a turn are ignored, so they no longer flip the lead to working/inTurn.
- Stuck counter recovery: reconcile() resets subagents to 0 and settles when status is waiting and no hook for 15 min (WAITING_STALE_MS); SessionEnd and restart already reset. Not detected: background Bash tasks (no hook exposes them).
- Replay: smoke-replay.ts puts 'tests' into waiting and back (screenshot-03-replay-waiting.png).
