# ask-human-modal: question modal (ask-modal lead)

## What was built
`src/renderer/src/components/QuestionModal.tsx`, mounted by one line in `App.tsx` (`<QuestionModal missions={missions} />`). It derives pending questions from `missions` (running missions, agents with `status === 'needs-you'` and a `question`, not dismissed) and shows them in a centred `alertdialog` (existing `dialogPanel`, `needs` tokens; no new palette).

- Shows mission name, asking session, full question, the option buttons and a free-text field. Both answer paths call the existing `window.orc.answerQuestion(missionId, agent, text)`.
- Several questions: "1 of N" with prev/next (and ←/→ when the panel itself is focused).
- Esc, the X, "Later" or a click on the backdrop snoozes all queued questions (kept in a local set keyed by terminal+question text). Nothing is lost: the header "N waiting" chip and the question banner still show. A click on either (`waiting-chip`, `question-banner`, caught by a capture-phase document listener, so the header code is untouched) reopens the modal ignoring snoozes.
- Answered/expired elsewhere: the queue is recomputed from mission state, so the modal advances or closes by itself. Answering from the modal snoozes that question immediately.
- A snoozed key is forgotten once its question is gone, so a repeated question opens the modal again.

## Typing / focus decisions
- A capture-phase `keydown` listener records the last keystroke anywhere (terminals included). The modal only opens after 1.5 s without typing (`TYPING_PAUSE`), re-checked by timer.
- On opening, focus goes to the dialog panel, never the text input, so Esc/arrow keys work and no stray text lands in the field. Esc is handled only when focus is inside the panel, so it never reaches the terminal's Claude when the modal is not focused.
- Window unfocused: no new mechanism. The existing OS notification, badge and `flashFrame` in `src/main/index.ts` already cover needs-you; the modal is simply there when the window is next shown.

## Replay
`src/main/smoke-replay.ts`: the coordinator question gets options and post-api asks a second one. The replay sets `localStorage['orc.questionModal']='off'` (the modal honours it) so its other clicks are not blocked, then turns it on for: open "1 of 2" (screenshots `ask-modal-open-1-of-2`, `-2-of-2`), snooze leaves the chip, chip click reopens, answered-elsewhere advances. Run: `ORC_SMOKE_OUT=<dir> ORC_SMOKE_SCENARIO=replay node_modules/.bin/electron .` (`ORC_SMOKE_FAKE` alone does not run the replay).


## Research brief (Mobbin + 21st.dev, done after the first build)
**What most examples do.** Question modals are small centred cards with a bold title, a short source line, the question, and a right-aligned Cancel + primary footer; the "queue" is a step indicator (dots or "1 / 3") with Back/Next. Permission prompts name the requester first ("Okta is requesting permission…") and offer Allow / Cancel.
- Dribbble confirm dialog (icon + title, right-aligned Cancel/Remove): https://mobbin.com/screens/04252e8e-db16-401b-aef1-8c1519875a34
- Gorgias one-question step (full-width stacked answer buttons, Back link): https://mobbin.com/screens/9c27752f-c050-480e-8bd2-ee67553791ee
- Wrike quick-questions modal (step dots, Next, selectable option tiles): https://mobbin.com/screens/a9c0b0d0-3b5a-4fb0-a854-814d89bb16c6
- Dovetail/Okta "is requesting permission" prompt (requester named in the title): https://mobbin.com/sites/sections/ebe1287a-44a2-4c64-8ffb-b08a3453cafe
- Beside approval cards (a free-text-less A/B choice with a one-line consequence): https://mobbin.com/sites/sections/8c952434-ed6c-48de-9701-9b6136816782
- Framer "1 / 3" Back/Next pager: https://mobbin.com/sites/sections/34b01d8c-b4f6-4707-96d0-90ded5ae33cb

**What the best did differently.** Gorgias/Wrike give each option a full-width, left-aligned target (long answers stay readable, easy to hit); Okta puts who is asking in the title.

**Direction chosen.** Title "Question from <session>" with the mission as the source line; options stacked full-width and wrapping (previously a wrapping row); the snooze button is worded "Answer later" (says the question is kept) beside Send; "1 of N" with prev/next kept (compact, fits a header, Esc/arrows). No step dots: N is the number of unrelated questions, not a flow.

**21st.dev.** Free `search` only: Modal Dialog https://21st.dev/@boardui/components/modal, Alert Dialog https://21st.dev/@shadcn/components/alert-dialog, Stepper https://21st.dev/@originui/components/stepper. Nothing fetched: the app already has `dialogPanel` + `Button` in the same shadcn style, so these confirm the structure but add no code.

## Follow-up: focus restore and per-question snooze
- On open the modal remembers `document.activeElement` (e.g. the terminal) and restores it on every close path (answer, snooze, dismiss, answered elsewhere) if still in the DOM.
- Esc, X, backdrop click and "Answer later" snooze only the question shown; the modal moves on to the next unsnoozed one or closes. "Snooze all (N)" is a separate text link shown only when N > 1. Reopening from the chip/banner clears all snoozes (so there is no separate "forced" mode).
- Replay checks: snooze-all control present with 2 pending; one snooze leaves the other showing (no pager); second snooze closes; chip reopens.
