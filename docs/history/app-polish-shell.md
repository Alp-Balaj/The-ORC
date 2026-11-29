# app-polish / shell

Round 1 skipped research; see round 2.

Done: type tokens (text-2xs..xl) swapped into all owned files; title= tooltips on truncated text (App, AgentCard, MissionScreens, Feed, CommandPalette); fixed-width tabular status/time columns; keyboard-selectable agent cards; "Loading the diff…", crashed/removed worker wording; "ended" badge in terminal header; plan usage loading/unavailable states; settings menu arrow-key nav; palette combobox aria-activedescendant; icons size-3.5.


## Round 2: research, new states, replay
Mobbin brief (web): empty states in Webflow https://mobbin.com/screens/610cc1e5-e875-4d3a-8418-0c2b0d44b888, Braintrust https://mobbin.com/screens/98f11083-abe9-424a-8ac8-6b1072c66abd, Subframe https://mobbin.com/screens/d7ca7ff8-b0a7-4866-af82-bca079eacdc6, Stripe https://mobbin.com/screens/8a43e4d4-3bdd-4e55-a0c0-d0632a602759: small icon, one-line title, one-line explanation, one primary button. Failed process: Vercel build failed https://mobbin.com/screens/ff81f1e9-25b1-46f9-8448-31fa40a77e4b: red panel, title, exact error in mono, Redeploy button. Direction: centered icon/spinner + title + mono detail + one primary action; no card grids.
Built (App.tsx, EmptyState.tsx): Run app failure (banner `app-error` + "Couldn't start the app" panel with Retry `app-retry`); "Starting the app…" panel; run-command-not-configured tooltip says where to set it; EmptyState "Select a mission" variant (rare: `mission` falls back to last mission); "Starting the coordinator…" panel (proxy: coordinator status 'starting').
Replay (merged tokens used temporarily, app.css restored): shows the coordinator-starting state only; the fake sessions never leave it. NOT reachable by replay: run app failed/starting, select-a-mission, first-run, exited sessions, diff/review screens.
