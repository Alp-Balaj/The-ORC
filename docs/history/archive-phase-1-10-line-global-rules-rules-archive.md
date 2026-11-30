# Global rules: renderer panel (rules-archive lead)

## Brief (Mobbin + design direction)

Looked at comparable "custom instructions / memory" and "suggested change" screens on Mobbin:

- Intercom, Instructions list with a modal editor: https://mobbin.com/screens/27729667-8560-41a4-babc-571271ed45e5
- Canva, Core Memories cards: https://mobbin.com/screens/2eeef057-b42e-4bf6-a2a9-ce87f3eea792
- Spellbook, Personalization with a custom-instructions box and a character count: https://mobbin.com/screens/f94cd82d-10c1-431d-9daa-365c6cbe8090
- Base44, Agent Memory modal with a scope choice and instructions field: https://mobbin.com/screens/23967c60-3a98-48dc-8037-59e9cdca8a01
- Gumloop, agent settings side panel: https://mobbin.com/screens/d99fb42a-c93e-4171-a906-bb78c71eb0be
- AirOps, Edit Copilot Instructions modal (single textarea, Save): https://mobbin.com/screens/da61dfc0-c478-43aa-ab48-0f0e5b512f1e
- incident.io, Suggestions settings (AI suggestions as on/off rows): https://mobbin.com/screens/a1b83a72-7043-464e-b00f-401a3a46f14d
- Replit, Change Deployment Type confirm dialog (red confirm for destructive): https://mobbin.com/screens/127d3198-577c-485f-af00-803ed08cd268

What most do: a plain list or one textarea, a save/cancel footer, a counter for limits, and a
destructive confirm in red. Suggested changes are shown as a list with a clear accept step.

Direction chosen: one dialog (lg, the ShortcutsDialog pattern) with four stacked sections: the
numbered list with the n/10 counter and per-line edit/delete; suggested changes with a red-minus and
green-plus before/after and the `why`; "Remember this" plus a mission picker; and "Link to Claude"
with copy buttons. Destructive delete asks inline ("Delete rule n" / "Keep") because the viewer
never shows confirm(). Components used: `dialogPanel` (ui/dialog), `Button`, `Input`, `NativeSelect`,
`Field`, `FormSection` (ui/field). No new colors; tokens only (bg-working, bg-destructive, text-faint).

Not used: 21st.dev (not searched, time budget); the mobbin screens above are the only references.

## What was built

- `src/renderer/src/components/RulesPanel.tsx` (new). `RulesPanel({open, onClose, missions,
  currentMissionId})` renders nothing when closed; the body mounts on open, calls `rulesGet()`,
  and subscribes via `onRules(cb)` (cleanup = returned unsubscribe). Escape closes.
- States: loading, load error with Try again, empty rules, 10/10 (hint: merge or drop first),
  pending suggestions, accept error inline per suggestion, action errors in a role=alert line,
  brief status flash (2.5 s) for saved / deleted / accepted / dismissed.
- Link to Claude: lists `configLinks`; each shows the exact `importLine` in a code block with a
  Copy button (navigator.clipboard, fallback `window.orc.copyText`). Plain text, writes nothing.
- Mount (tiny, additive):
  - `HeaderSettingsMenu.tsx`: new `onRules` prop and a "Rules" entry above Accounts.
  - `App.tsx`: import, dialog union gets `'rules'` (state + `openDialog` param), `onRules` prop, and
    `<RulesPanel ... />` next to `AccountsScreen`.

## Backend contract assumptions (confirm with the backend agent)

- `rulesEdit(line, text)` and `rulesDelete(line)`: `line` is the 1-based position in `rules`
  (rule 1 = first line). Same for `RuleSuggestionView.line` on replace/drop. If the backend uses
  0-based or a file line number, change `line = i + 1` in `RulesBody` only.
- `onRules(cb)` gets a full `RulesView` on each change.
- `rulesDismiss`, `rulesAccept`, etc. may return `{ok, error?}` or nothing; both are handled.
- `rulesRemember(missionId, text)` and `rulesProposeEdits(missionId)` take the picked running mission
  (default: the current mission when it is running, else the first running one).

## Design deviations

- "Remember this" on feed items / steering notes: NOT added. Only the free-text field in the panel.
  Feed.tsx is shared with other missions and the brief asked for a tiny edit only if available.
- No separate "Accepted" / "Dismissed" screen; a status line flashes instead.
- Missions with `state !== 'running'` are not offered in the picker; "no running mission" disables
  Remember, Propose and the picker with a hint.

## Verified facts (Claude Code docs, fetched 2026-11-30)

Sources:
- Memory: https://code.claude.com/docs/en/memory (sections "Import additional files", "Where AGENTS.md
  differs from CLAUDE.md", and the external-imports warning under the import section)
- Environment variables: https://code.claude.com/docs/en/env-vars.md (CLAUDE_CONFIG_DIR row)

(a) User-level import of a file outside the project
- CONFIRMED: CLAUDE.md imports `@path` accept relative and absolute paths; relative paths resolve
  against the importing file. Max depth four hops.
- CONFIRMED: `~` expansion works. The docs' own example is `@~/.claude/my-project-instructions.md`.
  So `@~/.config/the-orc/rules.md` is a documented form.
- CONFIRMED: imports from user-scope memory files (`~/.claude/CLAUDE.md`, `~/.claude/rules/`) load
  WITHOUT the external-imports approval dialog, "trusted like the rest of your personal
  configuration". The dialog is for project-level memory files only (once per project,
  interactive session).
- CONFIRMED exception: in Cowork desktop sessions, user-scope imports resolving outside the session
  working directory are SKIPPED (the rest of the file still loads). ORC does not run Cowork
  sessions, so this does not apply, but it is a documented difference.
- NOT CONFIRMED: behaviour of a project-level external import in `claude -p` / non-interactive
  runs (the docs only say the dialog appears "at the start of an interactive session"). Not needed
  here, since the ORC import is user-level.
- NOT CONFIRMED: whether the ORC's background sessions count as Cowork. They are plain interactive
  `claude` processes (node-pty), so the normal rule should apply. Check once live.

(b) CLAUDE_CONFIG_DIR (sessionEnv in src/main/claude-launch.ts)
- CONFIRMED (env-vars page): "Override the configuration directory (default: `~/.claude`). All
  settings, session history, and plugins are stored under this path."
- NOT STATED in the fetched docs: that it moves the user-level CLAUDE.md. The memory page lists the
  user file as `~/.claude/CLAUDE.md`. INFERRED (not confirmed): with CLAUDE_CONFIG_DIR set, the user
  CLAUDE.md is `<CLAUDE_CONFIG_DIR>/CLAUDE.md`, i.e. each such account loads its own file and needs the
  import line in it. The brief said this too; it is consistent with the docs but is not stated.
- Action for Alp (per account whose sessions set CLAUDE_CONFIG_DIR): add the line from the Rules
  panel's "Link to Claude" section to `<that config dir>/CLAUDE.md`. Accounts on the default
  `~/.claude` need the line in `~/.claude/CLAUDE.md`. Verify once by running a session and checking
  it sees the rules (e.g. `/memory` shows the loaded files).

## Status

- Typecheck: my files compile except the `window.orc.rules*` calls and `RulesView` /
  `RuleSuggestionView` imports, which need the preload and shared types from the backend agent.
  The implicit-any `v` on `onRules` clears when those types land.
- Not built or run (per the rules: typecheck only). No tests written.
