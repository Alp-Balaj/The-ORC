# modal-typing-fix: QuestionModal fixes (modal-fix lead)

## Bug 1: typing pause
The open effect set one timer; if the owner was still typing it called `setShown(false)` (a no-op) and never re-armed, so the modal stayed closed until some unrelated state change. It now uses a self-rescheduling `arm()`: while `lastKey + TYPING_PAUSE` is in the future it re-arms for the remaining time, and opens (`setShown(true)`) once the pause has elapsed. Cleanup clears the pending timer. Keystroke tracking, focus restore and per-question snooze are unchanged.

## Bug 2: answer path
`answerQuestion` returns a Promise (IPC). `answer()` now snoozes the question only in `.then`; on rejection nothing is hidden, so the question stays visible. Note: the main-process handler returns void and silently ignores unknown/exited agents, so only an IPC rejection counts as failure.

## Replay
`src/main/smoke-replay.ts`: after the "answered elsewhere" block, a `keydown` is dispatched, a new question arrives, another keydown 1 s later; the check "modal stays closed while the owner is typing" runs 1 s after the last key, then "modal opens once typing has paused, with no other state change" ~1.1 s later (screenshot `ask-modal-after-typing-pause`). Run: `ORC_SMOKE_OUT=<dir> ORC_SMOKE_SCENARIO=replay node_modules/.bin/electron .`.
Two unrelated replay checks fail in this worktree ("the Integrate puts the mission on the ORC branch", "…merged mission is cleared out"); they concern Integrate/git worktree setup, not the modal.
