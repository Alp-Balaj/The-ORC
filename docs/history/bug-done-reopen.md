# bug/done-reopen
- Agent.subagents counts SubagentStart/SubagentStop hooks (added to HookEvents in claude-launch.ts); AgentView.inTurn = inTurn || subagents>0, so missionReady stays false while subagents run.
- Stop with subagents>0: status stays 'working', no afterDone commit/merge.
- UserPromptSubmit on a reported worker from a cross-session message or the human (not task-notification, not [The ORC] hand-backs, not conflict): doneSummary and merge cleared, status working; it must report_done again. Worker prompt says so.
