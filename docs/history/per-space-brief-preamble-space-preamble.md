# Per-space brief preamble

`briefPreamble` (string, default '', capped at 1000 chars via `BriefPreambleMax` in `src/main/spaces.ts`) is a per-space setting like `autoIntegrate`; older saved spaces load as ''.
`Missions.withPreamble` (missions.ts) prepends `Space notes:\n<text>\n\n` at launch time to the coordinator system prompt (both launch paths) and to the worker firstPrompt in `spawnAgent`. Empty = prompts unchanged. Edits apply to new/resumed sessions.
UI: textarea + counter under Gate command in SpaceSettingsModal; helper text says CLAUDE.md remains the main home for rules.
