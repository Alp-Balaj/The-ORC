# Usability debate: Advocate proposals (phase 1)

Author: `usability-debate/advocate`. Docs only. Sources: `docs/HANDOFF.md`, `docs/PLAN.md` (records, gating, Verifier), `src/main/claude-launch.ts` (coordinator/lead prompts, `SpeedRules`), `docs/history/` (ask-human-notes, first-notice-research, improve-token-usage-audit-prompts, known-gaps). Effort: S ≈ under a day, M ≈ 1–3 days, L ≈ a week+. Where I did not verify behaviour in code I say so.

Common thread: The ORC already *records* everything (briefs, splits, report_done summaries, Verifier reports, `ask_human` Q/A) but only ever *reads it back* through one channel: a coordinator that chooses to call `search_history`. Leads and subagents start every mission knowing nothing about Alp. Most proposals below close that loop or cut the number of times Alp has to repeat himself.

---

## P1. Taste & preferences archive (detailed section below) , size L, phased S→M→L
**Problem.** `coordinatorPrompt` and `workerPrompt` contain zero information about Alp. Corrections he types into a lead's terminal ("no, use the existing Button", "stop adding comments") are appended to a record at best, never generalised, and are lost to the next mission unless the coordinator happens to search for them. Past records are *what was done*, not *how Alp wants it done*.
**Proposal.** A small, curated, versioned "preferences" file per space plus one global, injected as a short digest into coordinator and lead prompts, with a candidate inbox that Alp approves. See the dedicated section.
**For.** Highest compounding value of anything on the list: every future mission starts closer to right; fewer corrections; less review time.

## P2. Acceptance criteria in the spawn brief (coordinator → lead → Verifier)
**Problem.** Leads get a free-text task. The Verifier "checks the combined diff against the coordinator's split and the original brief" (PLAN §8), but nothing forces the coordinator to state *what done looks like* per lead. Vague tasks produce "finished as soon as it works" results (SpeedRules) that need a second round.
**Proposal.** Extend `spawn_agent` input (or the coordinator prompt) with 2–4 acceptance bullets per lead + "files you own". Shown on the card, written into the record, handed to the Verifier as a checklist and echoed in the lead's `report_done` ("criteria met: y/n each").
**For.** Cheap, makes the Verifier concrete, and gives records a structured "why". Prompt-only version is S; schema + UI is M.
**Effort.** S (prompt) → M (structured).

## P3. Structured `report_done` and a one-screen review summary
**Problem.** `report_done` takes a "short summary". Alp reviews diffs in Merge/Review screens; he must infer risk, what was *not* done, and which decisions the lead made alone.
**Proposal.** Fixed report shape: `changed`, `not done / skipped`, `decisions I made without asking`, `risk / what to eyeball`, `how to try it`. Render it above the diff, record it verbatim.
**For.** Review is the human bottleneck in a "fast continuous delivery" tool; the "decisions made alone" field is also the best raw material for P1 (it is exactly where taste is exercised).
**Effort.** S.

## P4. "Request changes" as a first-class review action
**Problem.** In checkpointed review, Alp can merge or discard (`discardMerge` exists). The third, most common real outcome, "good, but change X", has no path: he must click into the lead's terminal and type, and the correction is only captured incidentally.
**Proposal.** A "Request changes" box on the review screen that sends `[The ORC] Reviewer feedback: …` to the lead (reopening it, which the prompt already supports) and records it as a typed event (`correction`). Also store merge/discard/request-changes verdicts as events.
**For.** Shortens the loop, and turns every review into labelled training signal for P1 without extra work from Alp.
**Effort.** M.

## P5. Answer `ask_human` in the UI, with the lead's options as buttons
**Problem.** Per `docs/history/capture-ask-human-answers-…`, the answer is whatever Alp next types into that terminal; capture hooks `UserPromptSubmit`. It works, but it is fragile (an unrelated first prompt becomes the "answer") and Alp has to find the right terminal. The amber banner (`question-banner`) already shows the question.
**Proposal.** Let `ask_human` take optional `options[]` + a recommended one; the banner shows buttons and a free-text field, and the answer is sent to the lead and recorded explicitly as a decision.
**For.** One-click answers when Alp is away from the terminal; clean decision records for P1.
**Effort.** M.

## P6. In-app history browser for mission records
**Problem.** Records live in `<userData>/records/…` as Markdown. Alp can read them only by finding the folder; `search_history` is for agents. HANDOFF lists "Not checked live" items precisely because nobody sees what was recorded.
**Proposal.** A "History" view per space: list of missions (date, brief, merge SHA, Verifier verdict, cost) with full-text search (the FTS5 index already exists) and an "open/continue this mission" action (resume with context).
**For.** Makes the archive auditable (prerequisite for trusting P1), and gives Alp answers to "when did we change X and why".
**Effort.** M.

## P7. Cost and time on the record and in the list
**Problem.** Tokens show on cards and plan usage pauses the queue, but the record does not appear to store per-mission token/time totals (I did not find it in the PLAN's record list: brief, split, summaries, Verifier, SHA, session ids). Alp cannot see which kinds of missions are expensive.
**Proposal.** Write tokens, wall-clock, lead count, and rework rounds (count of reopen/request-changes) into the record front matter; show them in P6 and sort by it.
**For.** Feeds decisions ("this type of task is cheap on Haiku subagents, that one needs two rounds"); small to add.
**Effort.** S.

## P8. Verifier findings go back to the lead automatically (one round)
**Problem.** The Verifier runs on its own once workers finish and produces a report, but acting on it is manual (the coordinator "notes concerns"). I did not verify in code whether a failed verdict messages anyone.
**Proposal.** On a "concerns" verdict with concrete file-level findings, send them to the owning lead once (cap at one round, behind a toggle) and re-run the Verifier after report_done.
**For.** Converts a report nobody has time to read into a fix; the cap bounds cost.
**Effort.** M.

## P9. Mission templates / presets per space
**Problem.** Alp runs missions daily; many are of the same shape (UI polish with Mobbin, "log silent catches", docs pass). The backlog queue holds tasks but each is free text, and there are dozens of near-identical history files named after one-liners.
**Proposal.** Named templates per space ("UI polish", "audit", "bugfix") that prefill the brief, gating, role models and acceptance criteria; the "new mission" form gets a template dropdown. Templates are the natural home for per-task-type preferences from P1.
**For.** Fewer keystrokes at the moment Alp is most impatient, and consistent briefs improve results.
**Effort.** M.

## P10. Stuck-lead detector
**Problem.** The status poller knows `busy/idle/waiting`; a lead that is busy for 20+ minutes with no token growth, or idle without `report_done`, looks identical to a healthy one until Alp opens the terminal.
**Proposal.** Amber "may be stuck" flag on the card/tree and a notification (notifications.ts exists) after N minutes of no tokens/tool activity, with a "nudge" button that SendMessages "status?".
**For.** Saves babysitting; targets the biggest silent time sink in unattended runs (queue/autopilot).
**Effort.** M.

## P11. Morning digest across missions
**Problem.** After an autopilot/queue night Alp must open each mission. `docs/OVERNIGHT-REPORT.md` exists as a hand-made file, which shows the need.
**Proposal.** A generated digest view: per mission, one line each for done/merged, blocked on you, Verifier concerns, cost; each links to the mission. Built from records and state, no LLM needed.
**For.** The single screen Alp wants first thing; reuses data already stored.
**Effort.** M.

## P12. Per-space "rules" file for team-wide conventions (the curated core of P1)
**Problem.** Project `CLAUDE.md` is loaded by every session already, but it is shared with other tools and Alp must hand-edit it; nothing in the app helps him add a rule at the moment he is annoyed.
**Proposal.** A one-click "Remember this" on any terminal selection or feed row, opening a pre-filled rule editor (scope: this space / everywhere). It writes to the preferences store of P1.
**For.** Lowest-friction capture; this is the hand-curated lane of the archive and ships before any automation.
**Effort.** S–M (it *is* phase 1 of P1).

---

# P1 in detail: the taste & preferences archive

## Goal
Make mission N+1 start with what Alp taught mission N, without Alp repeating himself, and without agents burning tokens on irrelevant history.

## What gets captured
Ordered by signal quality:
1. **Explicit notes (highest).** Rules Alp writes or confirms ("never use emoji icons", "no tests unless asked", "prefer small PRs per lead"). Via "Remember this" (P12) or the inbox.
2. **Corrections.** A human prompt typed into a lead/coordinator terminal after the agent has done something, plus request-changes text (P4). Already reaching the app via the `UserPromptSubmit` hook (the ask-human capture uses it); the app can tag human prompts that follow `report_done`/Stop as `correction` candidates.
3. **Decisions.** `ask_human` Q/A pairs (already recorded; P5 makes them structured) and plan-check approve/reject with the split edits.
4. **Merge outcomes.** Merged as-is, merged after request-changes, discarded, Verifier-concern overridden. A discard or heavy rework is a strong negative signal on that mission's approach.
5. **Verifier/reviewer feedback.** Findings that Alp upheld vs. dismissed.
6. **Lead "decisions made alone"** (P3): not preference yet, but the surface where preferences will be revealed.

## How: automatic collection, curated promotion
- **Collection is automatic and cheap**: append raw events (type, timestamp, mission, agent, text, linked diff/commit) to a per-space `events.jsonl`. No LLM, no tokens.
- **Promotion is curated.** Raw events are never injected. A periodic job (end of mission, or manual "Distill") makes one Haiku/Sonnet call: given new events + the current preferences file, propose *candidate* rule edits (add / merge / retire) into an **inbox**. Alp approves, edits or rejects in one pass (a list with accept/reject, like P6). Only accepted rules enter the injected file. This is the key defence against bloat, conflicting signals and a model hallucinating "preferences".
- Each rule: one line, `scope` (global | space | task-type), `evidence` (links to events/records), `added`, `last confirmed`, `confidence` (explicit > repeated correction > single correction).

## Where it lives
| Option | For | Against |
|---|---|---|
| Repo docs (`docs/…`) | versioned, reviewable, travels with the repo, other tools read it | private taste (and corrections' raw text) in a possibly shared repo; agents must never commit it, so the app would have to; merge noise |
| App state (`~/.config/the-orc/…`, beside records) | private, app-owned, no repo pollution, same place as records and the FTS index | not portable across machines (acceptable, solo owner); invisible to other Claude Code use |
| Claude Code auto-memory | free, loaded natively | not under The ORC's control; sessions launched with sanitised env/settings may not load it; per-cwd keyed so each worktree is a separate memory; can't be reviewed in the inbox flow |

**Recommendation:** two files in app state, next to records (`<userData>/preferences/global.md` and `<space-hash>/space.md`), plus `events.jsonl` raw log beside them. Optional per-space "export to repo CLAUDE.md" button for rules that are really *project conventions* (code style, test policy) rather than *Alp's taste*; that is a deliberate, committed-by-the-app step. Do not rely on Claude auto-memory as a source of truth; at most it is a second consumer.

## How agents consume it
- **Injected digest, small and bounded.** At spawn, `coordinatorPrompt` and `workerPrompt` get an appended "Alp's working preferences" block: global + space rules, hard-capped (e.g. ≤ 40 lines / ~600 tokens; highest-confidence first). Today's prompts are ~700 (coordinator) and ~330 (lead) tokens (audit-prompts), so budget matters; the cap enforces it.
- **Lead → subagents.** Subagents don't see system prompts (`SpeedRules` precedent). The lead prompt tells leads to copy the relevant rules into each subagent brief. Better: the app passes a `{{PREFERENCES}}` string leads include verbatim, as with `SpeedRules`.
- **Task-type rules are not injected**; they are fetched. Rules tagged `ui` / `docs` / `tests` live in the index and the existing `mcp__orc__search_history` (extend its indexed roots to include the preferences folder, kind `preference`) returns them when a lead searches "button component". Keeps the injected block small.
- **UI work:** global CLAUDE.md already mandates Mobbin/21st.dev research; the archive adds *which* apps/patterns Alp liked or rejected there.
- The Verifier gets the rules too and can flag violations ("introduced emoji icon, violates rule R7").

## Relationship to what exists
- **Mission records**: what happened. Archive: what to do differently. Records stay append-only truth and *evidence* for rules; archive rules link back to them. Don't merge them: different lifecycles (immutable vs. edited).
- **`search_history`**: transport for the long tail (already role-gated and instructed in both prompts). Reuse it; no new tool.
- **CLAUDE.md**: shared project conventions, hand-curated; archive is personal and app-curated. Promote a rule to CLAUDE.md by explicit export only.
- **Claude auto-memory**: unreliable here for the reasons above; treat as out of scope, don't depend on it.

## Risks and mitigations
- **Staleness / drift:** each rule carries `last confirmed`; rules unconfirmed for N missions drop to the fetch-only tier, then to an "archive" section; "Distill" proposes retirement. Alp's taste changes: a newer explicit note beats older corrections.
- **Bloat / token cost:** hard cap on the injected block; everything else fetch-only; the distiller proposes merges, not just additions.
- **Conflicting signals:** distiller must surface conflicts to the inbox as a question ("accepted dense tables in M12, rejected in M31: which?") instead of picking silently; scope (task-type) resolves many apparent conflicts.
- **Privacy:** app state is local; events may contain code and secrets pasted in prompts, so raw `events.jsonl` is never injected or sent anywhere except to the distiller call, and the distiller input is scrubbed of long code blocks. Nothing is written to the repo without the explicit export.
- **Overfitting / false lessons:** one correction in a weird context becomes a rule. Mitigated by the approval inbox and the confidence tier (single correction = candidate only, expires if not confirmed again).
- **Prompt-injection through captured text:** events originate from the human's own prompts, but distiller input also includes agent text; the distiller must be instructed to treat event text as data, and Alp approves the result.

## Phasing
1. **S: manual lane.** "Remember this" + `global.md`/`space.md` + injection with cap + `search_history` indexing. No automation. Probably 80% of the value.
2. **M: event log.** Capture corrections, request-changes (P4), ask_human decisions (P5), merge outcomes as `events.jsonl`; view in P6.
3. **L: distiller + inbox + Verifier consumption + confidence/decay.**

Each phase is useful alone; stopping after phase 1 is fine.

## Open questions for the critic
- Is injection worth the tokens vs. fetch-only for everything?
- Is the distiller necessary, or is "Remember this" enough?
- Should preferences be global-only first (simplest) rather than per-space?
