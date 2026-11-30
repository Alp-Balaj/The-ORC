# Usability debate: communication package (comms lead)

- **Status:** `src/shared/comms.ts` derives waiting-on-you / running / done (+reason) for agents and missions; `StatusPill` shows it on leads and sidebar missions; header chip "N waiting on you" and `SinceAway` strip (last-seen in localStorage).
- **report_done** gains `done`, `left`, `needs_from_human` (summary kept) -> `AgentView.report`, shown on cards and the review screen, written into the record.
- **ask_human** gains `options` (max 6) -> `questionOptions`; buttons call `answerQuestion` (types the answer into the session as the human).
- **Stuck detector:** `Missions.checkStuck` (60 s tick): idle without report >= 10 min, needs-you >= 20 min -> `AgentView.stuck`, notification kind `stuck`.
- **Request changes:** `requestChanges` (falls back to `sendBack` in review; else delivers to the lead). **Verifier -> lead:** `sendVerifierFindings` button, to the coordinator, never automatic.
- Records lead's Usage/Corrections are called at Merge to main via a namespace import (works once records.ts exports usageBody/correctionsBody).
- Not checked visually (no hidden replay run). AgentCard component is currently unused in JSX.
