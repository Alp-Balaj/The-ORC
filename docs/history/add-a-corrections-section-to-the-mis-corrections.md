# Curated Corrections section in mission records

- `records.ts`: `correctionsBody(items)` (same name/signature as on `integration/usability-debate`): one line each, max 12, 300 chars, null when empty (section omitted).
- `integrate_mission` takes optional `corrections: string[]` (coordinator-written). `missions.integrateMission` writes it via `this.record(mission, 'Corrections', ...)` before integrating.
- If `corrections` is omitted and the feed has steer / "sent back:" / "requested changes:" messages from the human, the first call is refused once (`mission.correctionsAsked`) and returns those raw lines for the coordinator to curate. The app never writes raw feed items to the record.
- Prompts: coordinator prompt (claude-launch.ts) explains the field; `proposeEditsPrompt` (rules.ts) points at each record's "## Corrections". history-index already indexes `##` sections.

## Merge agent, when `integration/usability-debate` integrates
Keep this mission's curated wiring. Drop usability-debate's automatic call in missions.ts (~l.934-938): the `rx.correctionsBody?.(m.feed.filter(...))` line and `if (corr) this.record(m, 'Corrections', corr)`. Keep its Usage lines. Keep a single `correctionsBody` in records.ts (identical; drop the duplicate).
