# github-link-fix: Accounts › GitHub Connect stuck on "Waiting for GitHub's one-time code…" · 2026-11-30

## Cause (verified)
`githubConnect()` (src/main/github-account.ts) spawns `gh auth login --web` with piped stdio and parsed the
code with `/code:\s*XXXX-XXXX/`. gh 2.102.1 with non-TTY stdio prints instead (stderr):
`! One-time code (61CF-BA7D) copied to clipboard` / `Open this URL to continue in your web browser: https://github.com/login/device`
and then just polls (no "Press Enter" prompt). The regex never matched, so no code was shown and no browser opened,
and nothing errored until the 10-minute kill. gh was on PATH (/usr/bin/gh); it was not a PATH or TTY problem.
Probed with `GH_CONFIG_DIR` set to an empty dir so the owner's real login was not touched.

## Fix (src/main/github-account.ts only)
- `parseCode`: the `XXXX-XXXX` token on any line that contains "one-time code" (old and new gh formats). It also takes the URL from the output, with the device page as fallback.
- The browser opens via `openExternal` (open-external.ts, allowlist + xdg-open fallback), loaded with a dynamic import so plain-node tests still load the file.
- Failure states set `lastError`, so the existing error box + Retry shows:
  - spawn error: "gh could not be started: …"
  - non-zero exit: "GitHub sign-in failed: <last gh line>"
  - no code in 30s: kill + "GitHub did not return a one-time code within 30s. Last output: …"
  - 10-min cap: "GitHub sign-in timed out."
- Cancel clears the timers and kills gh without setting an error.
- No renderer change: AccountsScreen already shows `error` + Retry once `connecting` clears.

## Verified
Plain-node script against the real gh with an isolated GH_CONFIG_DIR:
- The code was parsed in about 0.6s.
- Cancel left no gh process and no error.
- A fake gh that exits 1, a fake gh that sleeps (30s timeout) and an empty PATH each ended with the expected error.
- typecheck and tests/free.sh pass.

Not verified: the browser opening inside Electron, and a full login to completion (would change the owner's real gh login).
