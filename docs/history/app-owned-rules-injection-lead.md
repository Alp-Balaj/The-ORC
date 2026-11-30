# App-owned global rules injection (lead notes)

`src/main/global-rules.ts`: `withGlobalRules(systemPrompt, configDir)` appends `~/.claude/CLAUDE.md` (read fresh each launch, symlink followed, 16 KB cap with truncation note) under "Owner's global rules" when the session's config dir is non-null. Skipped for Default (null), when `<configDir>/CLAUDE.md` realpaths to the same file, or when the file is missing/unreadable (warns once, never fails). Wired at the launch call site in `missions.ts` (all coordinator and lead sessions).
