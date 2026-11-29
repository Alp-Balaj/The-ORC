# app-polish / tokens

Tokens live in `src/renderer/src/app.css` `@theme` (reference comment there).
Type: text-2xs 10.5/14, xs 11.5/16, sm 12/17, base 13/18, lg 15/21, xl 20/26 (overrides Tailwind defaults).
Mapping px -> token: 10,10.5 -> 2xs; 11,11.5 -> xs; 12,12.5 -> sm; 13 -> base; 14,15,16 -> lg; 17,20 -> xl.
Radius: sm 4 (chips/kbd/badge; old rounded, rounded-sm, rounded-[5px]), md 6 (controls), lg 8 (panels), xl 12 (dialogs), full (pills).
Spacing: Tailwind default 4px scale. Transitions default 150ms, ease-out curve; duration-100 for active.
Globals: one :focus-visible outline (2px --color-ring, offset 2) on a/button/input/select/textarea/[tabindex]; thin scrollbars via scrollbar-width + webkit; reduced-motion rule.
ui/*: all button variants have hover/active/focus-visible/disabled; badge/kbd/field/input moved to tokens.
Side effect: existing text-xs (was 12px) is now 11.5; text-sm (was 14) is 12; text-base (was 16) is 13. Visual replay not run.
