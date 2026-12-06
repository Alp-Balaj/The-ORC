# Repo identity (repo-identity mission)

## Research brief (written before the code)

**What most apps do.** Workspace identity is a small square icon or monogram on a flat color, shown only in the switcher or sidebar: [Microsoft Loop](https://mobbin.com/screens/3bb7483b-1fe2-4fe0-828c-56ef34807109), [Slite](https://mobbin.com/screens/79180e0d-5db0-4888-84b3-68db3bbc8e09), [Expensify](https://mobbin.com/screens/fe702d41-2c6b-470c-a94d-39b6758b2658) (workspace avatar with a letter on a tinted square). Color is a manual pick from a short swatch row, as in [Productboard](https://mobbin.com/screens/9096f1d9-9cb9-4b4e-8af5-1998c736fd41) (two rows of round swatches, the chosen one ringed). The identity rarely follows you into the work area, which is the gap here: many terminals from many repos look identical.

**What the best does differently.** Editors with window/profile colors (VS Code workbench colors, Arc/Chrome profiles, iTerm tab colors) carry the color to the *edge* of the work surface and the title, not just the switcher, and assign one automatically so nothing needs setup.

**Direction.** One identity (color + 2-letter monogram + name) per repo, derived from a hash of the repo path with collision probing, overridable in Space settings. It shows as: a 3px strip on the terminal pane edge, a dot on session rows, the active terminal's focus ring, a tinted name badge in the pane header, a monogram on the sidebar repo row, `[TO]` in OS notification titles, and the repo name in the window title. A 12-hue flat palette with separate dark and light values (text on the color is AA in both). Swatch picker modeled on Productboard's round swatches. No gradients, no emoji. The main session (repo-level) deliberately keeps its own look; coordinator and worker sessions get the treatment.

**21st.dev.** Used for badge structure only (small pill, dot + label variant): [Badge, Fluid Functionalism](https://21st.dev/@micka_design/components/badge-fluid-functionalism) (dot variant), [Badge Variants](https://21st.dev/@sean0205/components/badge-variants). No code fetched; the pill is a few lines of the app's own Tailwind tokens.

## Notes
### What was built
- `src/shared/repo-identity.ts`: pure `computeIdentities()`; 12 palette ids, FNV-1a hash of the repo root, probing to the next free slot; auto initials from name words with fallback candidates (The-ORC `TO`, The-ORB `TB`; then digits). Overrides claim their slot first. Order = space list order, so an auto color can shift if an earlier repo is added/removed; overrides never shift.
- Persistence: `colorOverride` / `initialsOverride` on each space in the spaces JSON (`src/main/spaces.ts`, `SpaceView`, `SpacePatch`). null = derived; only written when the user changes them (Space settings -> Identity: swatches, 2-char initials, Reset to auto).
- Colors: `--repo-<id>` / `--repo-<id>-fg` in `app.css`, dark and light values; text on the color is AA (>= 4.9:1 light, >= 6.5:1 dark).
- Renderer: `components/RepoIdentity.tsx` (context, monogram, dot, badge, picker). Strip (3px, left edge), badge and focus ring (`TerminalView` wrapper, `focus-within` inset ring in `--repo`) live in the agent pane in `App.tsx`. Sidebar: monogram on repo rows, dot leading each mission row; quick switcher rows also get the dot.
- Scope: coordinator and worker panes get the treatment; the main session pane, repo dashboard and app view do not (per the human).
- Window title: `(N) Repo — mission/session · The ORC` while a worker/coordinator pane is on screen; otherwise `The ORC`. The `(N)` needs-you count behavior from title-count is kept.
- Notifications: text prefix `[TO] <mission>` on single notifications (`Notifier.deps.repoTag`). A generated icon was not done: Electron main has no cheap canvas/PNG encoder, and Linux notification icons are unreliable. Batched "N updates" notices stay unprefixed.
- Replay: `smoke-replay.ts` ends with an identity block (The-ORC, The-ORB, a long name; dark + light, coordinator pane, main session, settings editor) with checks.

### Facts
- Mission names are globally unique across spaces (replay fixtures must not reuse a name).
- Replay needs `ORC_SMOKE_SCENARIO=replay` (plain `ORC_SMOKE_OUT` runs the short smoke).

