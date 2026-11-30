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

## Mobbin / 21st.dev
Not consulted: the MCP tools were not usable in this session, and the modal reuses the app's existing dialog panel, buttons and tokens. Note this gap if a design review is wanted.
