# HANDOFF papercuts pass (2026-11-30)

- Fixed: `launch()` in `src/main/missions.ts` set `lastInstructionBy: 'coordinator'` for every worker. It now uses `a.parent` (the spawner's name; the coordinator for leads, the lead for sub-workers), falling back to 'coordinator'. Restore goes through `launch()`, so it can't revert. AgentCard renders any string name.
- Verified already fixed, removed from HANDOFF and known-gaps: `ask_human` answers in mission notes (missions.ts ~1025), Run app restore (`app:restore-start`, index.ts ~425), smoke.ts "worker done again" accepting 'exited'.
