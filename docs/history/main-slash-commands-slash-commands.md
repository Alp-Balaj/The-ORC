# main-slash-commands: slash commands in the main session

`--disable-slash-commands` (claude-launch.ts) was added by launch-effort to cut skill-listing tokens for
non-coordinators. It also removed `/remote-control` (`/rc`) from the owner's main session.
Now `LaunchSpec.role: 'main'` (set in main-session.ts) skips the flag; leads, workers, mergers, audit agents keep it.
The coordinator check is still name-based (unchanged).

Applies only to newly launched or resumed main sessions (flags are fixed at process start): an already-running
main session needs a relaunch/resume to get `/rc`.

Tests: `tests/free.sh` typecheck passes; its unit-test step fails with `h.roleOf is not a function`. That failure is already on main: `src/main/control-server.ts:90` calls `h.roleOf`, and `tests/control-server.smoke.ts` has no `roleOf` mock. Not caused by this change; smoke test left untouched (out of scope).
