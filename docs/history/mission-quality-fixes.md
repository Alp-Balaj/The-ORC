# Mission quality fixes (2026-12-01)

Diagnosed from `~/.config/the-orc/hooks.jsonl`, which timestamps every hook of every session.
Since the flat design landed (11-30 21:05), about 12 missions ran. They took about 23 model-minutes
and 9 tool-minutes in all, and workers finished in 25-50 s. So the problem was quality, not speed.
On the current design, 6 of 10 Verifier verdicts were CONCERNS or FAIL.

## Causes found

- **Low effort.** Workers ran at `--effort low` (1,990 of 1,994 status-line samples). `defaultEffort` gave
  low to everything that wasn't the coordinator.
- **Screenshots never reached workers.** Claude Code saves a pasted image to
  `/tmp/claude-<uid>/<project>/<session>/images/N.png`, and the coordinator sees
  `[Image: source: <path>]` (an isMeta entry). No such file was found on disk afterwards. The
  transcript does hold the image itself, under `imagePasteIds`. `spawn_agent` was text only, so workers and the Verifier never saw
  the image. Four of the 10 recent verdicts said "I couldn't see the attached image".
- **No visual check.** Nobody looked at visual changes: workers were told not to test, and the
  Verifier is Read/Grep/Glob only.
- **CONCERNS auto-integrated** queue missions. Example: "fix external links" (CONCERNS) needed a
  follow-up mission, osc8.
- **Fresh worktrees have no node_modules**, but a `pnpm install` there takes about 2 s from the
  store. The 130 s coordinator check was `free.sh` and the build, not the install. Not a cause.
- **hooks.jsonl grew without limit** (226 MB). This is log hygiene, not a stall: hook round-trips
  are about 0.1 s and message delivery has a median of 0 s.

## What changed

- `defaultEffort(sessionName, role)`: coordinator and worker get medium; merger and main stay low.
  `LaunchSpec.agentRole` carries the role.
- `spawn_agent images: string[]` ("#1", or a path) → `mission-images.ts` copies them to
  `<repo>/.orc/images/<mission>/`, named by content hash. A paste number, or a gone temp path from
  the caller's own session (its sessionId is in the path), is read from the coordinator's
  transcript (`imagePasteIds` + base64 image blocks). Checked on real transcripts, including one
  with 4 pastes: each #N mapped to the right picture. The
  folder is cleared when a mission starts, because names get reused. The worker's task lists them. Every mission session gets a
  Read rule for that folder.
- `report_done screenshots: string[]` → copied to `.../images/<mission>/after/`.
- The Verifier prompt lists both sets of screenshots and gets `--add-dir` for the folder. It says
  when nobody checked visually.
- `SpeedRules`: one visual look for visible changes (a build is allowed for it). Coordinator
  prompt: pass screenshots as "#N", add a visual Done-means item for UI work, and don't build
  what the human hasn't decided.
- `afterVerdict`: only PASS auto-integrates. CONCERNS goes to the coordinator with "Not
  integrated yet", and its next `integrate_mission` integrates (the Verifier still runs once).
- Tried and dropped: symlinking the main checkout's node_modules into worktrees. pnpm 12 then
  re-installs into the shared folder on `pnpm <script>`: it rewrites `.pnpm-workspace-state`,
  points the `.bin` shims at the worktree and rebuilds node-pty. Parallel worktrees would race
  on it, and it saves only about 2 s.
- `hooks-log.ts HooksLog`: rotates to `hooks.jsonl.1` past 50 MB.

Test: `tests/mission-quality.test.ts` (in `tests/free.sh`).
Replay check "tree node coordinator is idle" (failing on main since 11-30 21:06): broken by the
clickable-workers mission (1aaaf3f). Bisected with the hidden replay: 1d8385c passes and 1aaaf3f fails.
That mission rewrote the scenario to spawn real workers and changed the coordinator's expected
status from needs-you to idle. But the question-modal steps earlier in the replay leave mission 1's
coordinator with an unanswered question, so needs-you is correct. The app was right; the test was
wrong. Fixed the expectation, and all of tests/free.sh passes. Replays must run one at a time: they
share orc-sandbox, and parallel runs fail the Integrate checks.

Found while checking: the fix-the-repo-tree coordinator's free.sh showed this FAIL on 11-30, and
the mission was integrated anyway (the read-only Verifier said PASS).
The crash/quit tests write into the owner's `~/.config/the-orc/hooks.jsonl`, so the first test
run on this branch rotated the owner's 226 MB log to `hooks.jsonl.1`.
