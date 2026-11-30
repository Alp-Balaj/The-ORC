# Usability debate: final deliverable

Advocate (`usability-debate/advocate`) vs critic (`usability-debate/critic`), two rounds, then Alp's answers. Docs only. Full original proposals: `docs/history/usability-debate-advocate.md` (P-numbers below match it). Effort: S under a day, M 1–3 days, L a week+.

Alp's answers: he uses **one Claude account**; he **curates rules himself** and wants the coordinator to *suggest* edits. Unanswered: repeated corrections, global vs per space, size cap, worst pain (see Open questions).

## Ranked list

### 1. P2. Acceptance criteria in the spawn brief — PURSUE (S prompt-only, M structured)
- **Problem:** leads get a free-text task; the Verifier checks against "the split and the brief" (PLAN §8) but nothing states what done means per lead.
- **Proposal:** coordinator prompt asks for 2–4 acceptance bullets + owned files per lead, echoed in the lead's `report_done` and handed to the Verifier. Structured `spawn_agent` fields later.
- **For:** cheap, makes the Verifier concrete, improves records.
- **Critique:** fine prompt-only; structured schema only if prompt-only works.
- **Verdict:** pursue, prompt-only first.

### 2. P3. Structured `report_done` — PURSUE (S)
- **Problem:** a "short summary" hides risk, skipped work and decisions the lead made alone; review is the human bottleneck.
- **Proposal:** fixed shape: changed / not done / decisions made without asking / what to eyeball / how to try it. Rendered above the diff and recorded.
- **For:** faster review; "decisions made alone" is also where taste shows (feeds the archive).
- **Critique:** none material.
- **Verdict:** pursue.

### 3. Archive phase 1 (P1/P12), no-code — PURSUE-REDUCED (S)
See the archive section. One shared global rules file that Alp curates, reachable by his account's CLAUDE.md; coordinator suggests edits; "Corrections" section in records.

### 4. P7. Tokens and time on the record — PURSUE (S)
- **Problem:** records list brief, split, summaries, Verifier, SHA, session ids but (as far as I found) not cost or time.
- **Proposal:** write tokens, wall-clock and lead count in the record front matter.
- **For:** small, and lets Alp see which mission types are expensive.
- **Critique:** keep to tokens/time; "rework rounds" needs typed events we are not building.
- **Verdict:** pursue (tokens/time only).

### 5. P4. "Request changes" button — PURSUE-REDUCED (S–M)
- **Problem:** review offers merge or discard; "good, change X" means finding the lead's terminal.
- **Proposal:** a button on the review screen that sends the text through the existing steering path to the lead (reopening it). No new typed-event store.
- **For:** shortens the most common review outcome.
- **Critique:** typed events and verdict labelling are noisy; keep it a button.
- **Verdict:** pursue-reduced.

### 6. P9. Per-space brief preamble — PURSUE-REDUCED (S)
- **Problem:** many missions have the same shape (UI polish, audits, docs passes).
- **Proposal:** a per-space preamble text prefilled in new missions, instead of full templates.
- **Critique:** templates (models, gating, criteria) are heavier than the need.
- **Verdict:** pursue-reduced; full templates deferred.

### 7. P11. "Since you were away" line — PURSUE-REDUCED (S)
- **Problem:** after a queue/autopilot night Alp opens each mission (`docs/OVERNIGHT-REPORT.md` is a hand-made digest).
- **Proposal:** one summary line (merged / blocked on you / Verifier concerns) instead of a new screen.
- **Verdict:** pursue-reduced.

### 8. Verifier findings → lead — PURSUE-REDUCED as a button (S)
P8 auto-send and re-verify is **dropped**: unbounded cost, unverified that failed verdicts currently notify anyone. A "send findings to lead" button gives the manual path.

### Deferred
- **P5 ask_human answer buttons (M):** answers are already captured via the next human prompt; revisit if mis-capture is observed.
- **P6 in-app history browser (M):** wait until records are actually missed; `search_history` serves agents.
- **P10 stuck-lead detector (M):** `idleStopMinutes` and `notifications.ts` already exist.
- **P9 full templates (M):** see above.
- **App-owned prompt injection of preferences (M):** moved to defer by Alp's single-account answer; see below.

## The taste/preferences archive: agreed design

**Goal:** mission N+1 starts with what Alp already taught, without repeated corrections and without token bloat.

**Where it lives (phase 1, no code):**
- **Global taste** in one file Alp curates. With one Claude account, his `~/.claude/CLAUDE.md` is already loaded by ORC sessions, so this is zero-code. (If he adds accounts: `sessionEnv()` in `claude-launch.ts:65-69` sets `CLAUDE_CONFIG_DIR` per account, so a non-default account does not load `~/.claude/CLAUDE.md`; then symlink each account dir's `CLAUDE.md` to one shared file.)
- **Space rules** (code style, test policy, repo conventions) in that repo's `CLAUDE.md` or `docs/`.
- Not Claude auto-memory (opaque, per cwd so each worktree differs, can't be told to consult it) and not an event log.

**What gets captured:** only what Alp writes or accepts. Rules are one line, dated, with a why and a source mission. Soft cap about 10 lines for the global file (open question).

**How it grows:**
1. **Corrections section** added to the mission record template: the coordinator lists corrections Alp made during the mission.
2. **On-demand suggestion step:** when Alp asks ("read the last N records and propose rule edits"), the coordinator proposes add/merge/retire edits. Alp accepts or rejects; nothing is written automatically.
3. **"Remember this"** (P12) is a suggestion for Alp to accept (a prefilled rule he confirms), not an automatic write.

**How agents consume it:** global `CLAUDE.md` and project `CLAUDE.md` are loaded natively by the coordinator and leads. Subagents do not see them; leads pass relevant rules in the brief (the `SpeedRules` pattern). Everything long-tail stays in records via `search_history`. The preamble must say: **the brief overrides these rules**.

**Risks and mitigations:** staleness (date each rule, revisit on suggestion runs); bloat (10-line cap, merge rather than append); conflicts (the suggestion step must ask instead of choosing silently); privacy (nothing personal in repo files; global file stays in Alp's home); over-fitting (single correction is a candidate only, one-off steering notes don't count).

**Deferred phases:** automatic event capture, a distiller and an approval inbox (my original phases 2–3) are dropped for now; app-owned injection of a global digest is deferred until Alp uses multiple accounts. Build the event log later only if he reports repeating corrections.

## Open questions for Alp
1. Which three corrections does he repeat across missions? (If none, the archive has little payload; P1 phase 1 stays but costs almost nothing.)
2. Global file only, or also per-space rules files? Default used: global file plus repo `CLAUDE.md` for space rules.
3. Is about 10 lines / 1KB for the global file acceptable?
4. Which of P2/P3/P4 hurts most day to day (sets build order)?

## Remaining disagreements
- **Auto-learning (Alp's seed idea):** advocate and critic both argue against "archive everything / learn automatically": records plus `search_history` already capture what happened (`docs/history` is ~176 files), tagging a post-`report_done` prompt as a correction is noisy (it is usually a new task), and auto-rules drift and get obeyed over the fresh brief. Alp chose curated rules with coordinator suggestions, which matches this. The advocate would still build an event log if Alp reports many repeated corrections.
- **App-owned injection vs symlink:** the advocate argued injection (needed once a second account is used); with one account Alp's answer settles it for now. Residual advocate position: revisit when accounts change.
- **Usability credit:** the critic holds the archive counts as a usability win only if it removes a correction Alp actually repeats; the advocate holds it is a cheap bet worth phase 1 regardless. Unresolved pending open question 1.

## Alp's decisions (2026-11-30)

These supersede the ranking and deferrals above where they conflict.

- **Worst pain: lack of communication.** Being asked for feedback, not knowing whether things have finished, not knowing what he is waiting for.
- **New top priority: the "communication package"**, ranked above P2 and P7:
  - P3 structured `report_done`;
  - P11 "since you were away" line;
  - P5 `ask_human` answer buttons (un-deferred);
  - P10 stuck-lead detector (un-deferred);
  - one clear waiting-on-you / running / done status on every mission and lead.
- **Archive:** one global rules file, hard cap of 10 lines. When it is full, the coordinator proposes a merge or drop to add a rule. Every account's `CLAUDE.md` points at it; space rules stay in each repo's `CLAUDE.md`. Alp curates, the coordinator suggests edits. First rule: "always tell me what you're waiting on and whether you're done."
- **New P13: the main session becomes Alp's primary session**, with app-run MCP tools `merge_to_main` and `push` (reusing `pushBranch`/`pushRemote` in `mission-git.ts`), one in-app confirmation each, and no raw git access (the git deny stays).
- **Scope:** "go all out, exclude nothing." Work starts in waves; the rest, including the deferred items (P6, P9 templates, etc.), is queued.
