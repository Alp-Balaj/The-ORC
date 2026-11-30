# Usability debate: Critic review (round 1)

Author: `usability-debate/critic`. Docs only. Reviews `usability-debate-advocate.md` (12 proposals).
Evidence checked: `HANDOFF.md`, `search_history` (records, ask-human-notes, token audit), `claude-launch.ts:233`
(coordinator prompt gets record paths + "search_history first"), `missions.ts` (Verifier auto-runs when all
teams merged; `idleStopMinutesFor`), `notifications.ts`, `records.ts`. The decisive test for each item: does it
remove something Alp does *repeatedly, daily*?

## Verdicts

| # | Proposal | Verdict | Reason in one line |
|---|---|---|---|
| P1 | Taste archive | **pursue-reduced (phase 1 only)** | See dedicated section. |
| P2 | Acceptance criteria in brief | **pursue (prompt-only)** | Cheap, no schema. Defer structured UI. |
| P3 | Structured report_done | **pursue** | S effort, helps the real bottleneck (review). Keep fields to 4. |
| P4 | Request changes action | **pursue-reduced** | Button that types into the lead's terminal; typed event store is not needed. |
| P5 | ask_human buttons | **defer** | Works today; fragility is theoretical until observed. |
| P6 | History browser | **defer** | Alp can read md files; value arrives only if P1 events exist. |
| P7 | Cost/time in record | **pursue** | S, but check `records.ts` first: tokens are in `tokens.ts` already. |
| P8 | Verifier to lead auto | **drop (for now)** | Cost spiral risk; Verifier is only advisory, PASS/CONCERNS/FAIL. |
| P9 | Mission templates | **pursue-reduced** | Space-level default brief prefix, not a template system. |
| P10 | Stuck-lead detector | **defer** | `idleStopMinutes` + notifications exist; only a "no tokens N min" flag is missing. |
| P11 | Morning digest | **pursue-reduced** | Real need (OVERNIGHT-REPORT.md hand-made), but start as the existing queue/mission list with a status line, not a new view. |
| P12 | "Remember this" | **pursue** | This is P1 phase 1; the lowest-friction piece. |

## Per-proposal challenges

**P2.** The coordinator prompt can already ask for "done when" lines in each lead brief. The Verifier already
checks against the original brief. Do the prompt change first and look at whether Verifier reports improve.
`spawn_agent` schema changes carry migration cost for restored `missions.json` snapshots. Cheaper: nothing but prompt text.

**P3.** Good, but the "decisions I made without asking" field depends on the lead being honest and self-aware;
expect "none". Keep it as free text sections, not a schema. Risk: more tokens at report time, which is small.

**P4.** Overlap: a reopened lead already takes any typed text; steering notes are already recorded. The real
gap is *discoverability and a diff-adjacent box*, which is a UI-only change that sends the existing message.
The typed `correction` event is only worth it if P1 phase 2 happens; don't pay for it now. Cheaper alternative:
the box just uses the existing steering path and tags the record line "Reviewer feedback".

**P5.** Capture via `UserPromptSubmit` is fragile in the edge case only; the amber banner exists. Options
buttons need `ask_human` schema change and agents that supply good options. Defer until the fragility is seen in practice.

**P6.** Records in `<userData>/records` are indexed by FTS5 already, and the coordinator reads them. A browser is
UI surface to maintain (Windows, themes, shortcuts, smoke replay) for an owner who can ask a coordinator
"when did we change X". Defer; revisit if Alp says he goes digging.

**P7.** Advocate says it "did not find" cost in records: true, `records.ts` has no token fields (I grepped).
S effort is right. Rework-round count needs a reopen counter that doesn't exist; drop that part, keep tokens and time.

**P8.** Auto-sending Verifier findings to leads spends billed tokens with no human gate, on a check whose
verdicts are advisory. Cheaper: one "Send findings to lead" button on the Verifier report. Alp decides. Also
the lead is typically already stopped after merge (`stop_agent`), so this means restarts. Drop auto; button maybe later.

**P9.** The backlog queue plus the free-text brief covers most of it. Templates add a CRUD UI, storage, and
per-space settings migration. Cheaper: a per-space "brief preamble" textarea in `SpaceSettingsModal` (like gate
command, ADR 0002), prepended to every brief. That is also where P1's per-space rules could initially live.

**P10.** `idleStopMinutes`, status poller, and `notifications.ts` already exist. A "no token growth for N min"
badge is small, but "nudge" button and auto-notifying are extra. Only worth it after Alp reports a silent stall.
I have no evidence in the history of one; ask Alp.

**P11.** Strongest candidate after P1. But build as the existing sidebar/queue state plus a "since you were away"
line (counts: merged, blocked on you, Verifier concerns). Not a new screen.

## P1 taste archive: rigorous critique

Agreed already with the advocate: manual lane first, size cap, brief beats file, never inject raw events.

**Where I still disagree:**

1. **Location: app state vs repo.** The advocate's privacy argument is weak: Alp is a solo owner, preferences
   like "no emoji icons, no tests unless asked" are not secrets, and the user's global `~/.claude/CLAUDE.md`
   already holds exactly this kind of taste (UI rules). Honest comparison:
   - *Global taste* (applies to all spaces) is best in `~/.claude/CLAUDE.md`, which every session already loads
     with zero code, zero injection, and which Alp can edit now. Check whether `sessionEnv()` strips it
     (advocate says sessions may not load config; verify before building anything).
   - *Space/project rules* belong in the project's `CLAUDE.md` (already loaded by every worktree session;
     worktrees check it out) or `docs/` (indexed by `search_history`).
   - App state wins only for rules the owner doesn't want in git. Weak case; offer it only if Alp wants it.
   Net: the new store duplicates two existing channels. The residual gap is *capture friction*, i.e. P12.
2. **Injection into prompts.** Adds tokens to every coordinator and lead start (`improve-token-usage-audit-context`
   shows this is measured as cost, and the prompts are ~700/~330 tokens). A 600-token block nearly doubles a lead
   prompt. A 5-line pointer ("read X if the task touches UI") costs ~30. Preferences loaded through CLAUDE.md are
   cached by Claude Code and also count, so size cap still applies either way. My position: inject only
   globally-true, ≤10 lines; everything else is fetched.
3. **Event log + distiller (phases 2-3): drop.** Reasons:
   - A human prompt after `report_done` is mostly a *task* ("now also do Y"), not a correction. Tagging by
     position will be noisy; the inbox then becomes chores for Alp ("review 40 candidate rules"). A solo owner
     who runs missions daily will stop reviewing it within a week, and the unreviewed inbox is dead weight.
   - A distiller is an LLM call per mission over private transcripts: a billed, non-deterministic feature that
     needs its own prompt, tests and a failure mode (hallucinated preferences).
   - Raw `events.jsonl` can contain pasted secrets; scrubbing code blocks isn't a guarantee. New attack
     surface for no certain payoff.
   - Confidence/decay/last-confirmed metadata is a database in a Markdown file. Rules at this scale (tens) are
     maintained by hand in one sitting.
   Cheaper: when Alp types a correction, the existing records already hold it. A monthly manual "ask a coordinator
   to read the last N records and propose edits to the rules file" gives the distiller with zero new code.
4. **Subagent propagation.** Advocate suggests a `{{PREFERENCES}}` string leads paste. Leads paraphrase and
   drop things; the `SpeedRules` precedent works because it is a few short rules. Longer lists will not propagate.
5. **Over-fitting.** Agents obey written rules literally. "Prefer small PRs per lead" applied to a mission that
   needs one big refactor is harmful. Each rule needs a *scope sentence* and the preamble must say
   "the brief overrides these". Without it, the file silently steers all missions.
6. **Verifier consuming rules.** Nice, but it risks false-positive CONCERNS on style; defer until phase 1 lives.
7. **auto-memory.** Advocate dismisses it; I'd verify rather than assume. It is free, loaded natively, and per
   cwd-keyed (worktrees get different keys), which is the real weakness. Fine to ignore for leads; for the
   coordinator and the owner's own sessions it is already working.

**What I would build (P1-reduced):**
- P12 "Remember this" writing one line to a chosen target: *global* (`~/.claude/CLAUDE.md`, confirm), or *this
  space* (project CLAUDE.md or a `docs/PREFERENCES.md`, committed by the app like other docs, never by agents).
- Coordinator prompt gets one line: "Owner's rules: <path>. Read before splitting. The brief overrides them."
- A short record-template section "Corrections from the owner" so records tag them (answers the advocate's real
  complaint that records don't mark corrections) at zero infra cost, searchable via `search_history`.
- Revisit event log/distiller only if Alp reports repeating the same correction across 3+ missions.

## Proposals the critic adds

- **A1. Per-space brief preamble** (see P9): textarea in space settings, prepended to briefs. S.
- **A2. "Since you were away" status line** on the sidebar/queue (see P11). S.
- **A3. Make the cost visible before starting**: nothing exists that shows a mission's expected spend;
  skip unless Alp asks (plan usage pause already guards the budget). Not recommended.
- **A4. Known-gaps from HANDOFF "Next/open" are probably higher value per hour than new features**:
  Run app not restored after restart; sub-worker message labelled "last instruction: coordinator". Small
  daily papercuts beat large new systems for a solo owner.

## Points to discuss with Alp

1. Which corrections do you give repeatedly across missions? Name three. (If none, P1 is premature.)
2. Do you want preferences visible in git (project) or private (app)? Is the existing global `CLAUDE.md` enough?
3. Do you review a rules inbox, or only add rules yourself when annoyed?
4. How often do you read old records yourself (P6) versus asking an agent?
5. Have you seen a lead stall silently (P10)? How often?
6. Is the morning "what happened" view (P11) your top daily pain?

## Where we disagree with Alp (argued)

1. **"Archive taste automatically"**: records plus `search_history` already carry the evidence; an automatic
   layer adds a second store whose accuracy nobody checks. Curated beats automatic at this scale.
2. **"Agents should always know my taste"**: always-loaded text costs tokens in every session, including
   throwaway subagents, and stale rules can override fresh briefs. Load a few global rules; fetch the rest.
3. **A new subsystem vs the daily papercuts**: HANDOFF's open items and P11/P3 touch more of Alp's day than a
   preferences pipeline does. Sequence: P3, P2 (prompt), P11/A2, P12, then maybe more.
4. **Corrections ≠ preferences**: a one-off "make it smaller" is not a taste. Needs human judgement, which
   is why only explicit "Remember this" should create rules.

## Still disagreeing with the advocate (end of round 1)

- Repo/CLAUDE.md vs app-state location; event log and distiller (I say drop, they say phased); injection size;
  P8 auto-send; P5/P6 timing.
- Needs verification before building: whether `sessionEnv()` / launch flags still let sessions load
  `~/.claude/CLAUDE.md` and project CLAUDE.md (likely yes for project, check global).

---

# Round 2: convergence with the advocate

Advocate conceded: P8 auto-send dropped (button instead); P5/P6/P10 deferred; P4 = button over the existing
steering path; P9 = per-space brief preamble; P11 = "since you were away" line; P7 tokens/time only; P2 prompt-only
first; P1 phases 2-3 (event log, distiller, inbox) dropped, replaced by a "Corrections" record section plus an
on-demand "read last N records and propose rule edits".

Critic conceded: `sessionEnv()` (`claude-launch.ts:63-72`) sets `CLAUDE_CONFIG_DIR` to the active Claude account's
dir, so `~/.claude/CLAUDE.md` is not loaded for sessions on a non-default account. A short global digest therefore
needs an app-owned source to work across accounts.

Agreed shape of P1: one app-owned global file, ≤10 lines, injected into coordinator and lead prompts only (not
subagents); space rules stay in project CLAUDE.md / docs; preamble says "the brief overrides these rules".

Remaining disagreement: if Alp uses a single account, a symlink of each account dir's CLAUDE.md to one file does
the same job with zero code; the injection is worth building only with several accounts in real use. Ask Alp.

Awaiting Alp's answers to the discussion points before final.

# Final (after Alp's answers)

Alp uses ONE Claude account, so the disagreement resolves in favour of no code: archive phase 1 is global
`~/.claude/CLAUDE.md` plus the repo `CLAUDE.md`; app injection deferred. Alp curates rules himself; the
coordinator only suggests edits. Open (unanswered by Alp): how often he repeats the same correction, global vs
per-space split, size cap, and his worst daily pain. Positions converged; advocate's final doc is
`usability-debate.md` in its worktree.
