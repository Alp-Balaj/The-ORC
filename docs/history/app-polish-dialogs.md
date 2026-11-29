# App polish: dialogs and settings (mission app-polish, lead dialogs)

Brief (Mobbin, Linear settings/customize-sidebar modals): grouped rows with label+hint left and control right, switch rows, secondary-left footer. Existing form polish kept (forms-dialog-forms, forms-settings-forms).

Fixed (ranked by visibility):
1. Type tokens (text-2xs..xl) in all 12 owned files; no ad-hoc rounded-[..] existed.
2. Pickers (Accent, Background, Theme): radiogroup/radio, roving tabindex, arrow/Home/End keys, aria labels, titles.
3. ClaudeAccountsSection: load-failure Retry, empty state, Esc cancels add form, tooltips on truncated text.
4. OnboardingDialog/AccountsScreen: focus in and back on close, Enter advances/enrolls, description under title.
5. LoopSetupDialog: focus return, full-path tooltip, generic error wording. SpaceSettingsModal: records-path tooltip, checkbox focus rings.
6. DiffView: >4000 rows collapsed behind "Show all"; path tooltips.
7. Focus-visible rings on toggles/switch/links.

Left: LoopSetup has no Save/Cancel (applies on change) and no focus trap; radius tokens not changed (none ad-hoc). Not verified visually: hidden replay not run (typecheck only). Note: text-2xs etc. were NOT in this worktree's app.css when checked; needs the tokens branch merged.

## Mobbin brief
Apps: Linear settings General https://mobbin.com/screens/fea37c46-ab06-4d46-86c7-333ffb0db455 , Notifications https://mobbin.com/screens/fbb07294-5214-4769-97e0-f2bd9f8cb36a , Customize-sidebar modal https://mobbin.com/screens/f81c0f0b-aaf3-45a0-9985-d79c9b0c0cca . Convention: label + hint left, control right, grouped rows, switch rows, quiet footer. Direction: keep existing step layout, add keyboard/state polish rather than restyle. 21st.dev skipped (no component needed). Only Linear was searched (one query).

## Follow-up
LoopSetupDialog applies changes live, so the footer is "Changes save as you make them" + primary Done (no Cancel: nothing to cancel). Added Tab focus trap and Enter-on-checkbox = Done; Esc and focus return already existed.
Replay (integration app-polish app.css swapped in temporarily, restored): SMOKE PASS, but it only shows the main window; it opens NO dialog (not Loop setup, Space settings, Onboarding, Accounts, Diff, pickers). Dialogs are visually unverified.
