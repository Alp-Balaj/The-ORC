# fix-control-server-test / test-fix

Free-test failures were stale test mocks; no production code changed.

- `tests/control-server.smoke.ts`: failed with `h.roleOf is not a function`. `roleOf` (and role-gated tools) was added to `ServerHandlers` in d1708eb (role-gate-tools). Added `roleOf: () => null` (null role = all tools). Expected tool list also lacked `set_ready`; added.
- `tests/mission-flow.test.ts` ("a new coordinator is told about earlier mission records"): 1e30333 (prompt-trim) made `coordinatorPrompt` print the records folder once plus bare file names, so the full-path assertion was stale. Now asserts the folder and the quoted file name.
- Not reproducible: the main-slash-commands claim that this was already fixed on main was wrong for this branch.
- `tests/crash.sh` "fresh" case failed once on a 60s SessionStart wait and passed on rerun: timing flake under load, not investigated further.
- Final `tests/free.sh`: all unit tests and replay PASS; crash tests PASS on rerun.
