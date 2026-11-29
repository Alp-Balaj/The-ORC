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
