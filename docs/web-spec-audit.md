# Web app against docs/ui-spec.md

A check of the built web app (web/src) against docs/ui-spec.md, done on 2026-12-11 in the
built-in browser against `wrangler dev`, at 1440, 1280 and 375 px, light and dark. Values
marked "measured" were read with `getComputedStyle`, not by eye. This file covers looks and
layout; docs/web-states.md covers what each screen shows in each state.

## Matches the spec (measured)

| Spec item | Spec | Built |
| --- | --- | --- |
| Top bar | 48 px | 48 px |
| Navigation / inspector | 260 / 300 px | 260 / 300 px (1024 px and wider) |
| Shift + \\ | Hides both panels | Hides both panels |
| Panels and cards | Flat, 1 px border, 10 px radius | Flat, 1 px `--border`, 10 px, no shadow |
| Floating toolbar | Glass, 14 px radius | 14 px; 72% surface, `blur(20px) saturate(1.8)`, `0 8px 32px rgb(0 0 0 / 0.12)` |
| Top bar | (not in spec) | Same glass, so content scrolls under it |
| Headline | 20 / 26 / 600 | 20 / 26 / 600 |
| Body (app) | 14 / 20 / 400 | 14 / 20 / 400 |
| Label | 12 / 16 / 500 | 12 / 16 / 500 |
| Button | Pill, 32 px | Pill, 32 px |
| Icon button | 28 px | 28 px (icon 20 px, the top bar size) |
| Panel section | 12 px label, collapse chevron, 12 px padding | Same; chevron has `aria-expanded` |
| Colour tokens | Table in the spec | Same values, except the three below |
| Shock colours and icons | One colour and one icon per shock | Same, on bands, chips and the legend |
| Gains and losses | Sign and arrow, not just colour | ↑ +158.51 / ↓ −709.48; zero shows no sign |
| Focus | Visible 2 px ring | 2 px `--accent` ring on every control |
| Reduced motion | Fade only | Transitions off under `prefers-reduced-motion` |
| Narrow screens | No sideways scrolling | Every page 375 px wide at 375 px; wide tables scroll inside their card |

## Changed in the spec after this check

The owner accepted these on 2026-12-11 and docs/ui-spec.md now says them. Each was first
built differently from the spec, for the reason given.

1. **`--accent` light: #0066CC, not #0071E3.** #0071E3 on `--bg` #F5F5F7 measures 4.31:1, under
   the 4.5:1 the same spec requires for text. #0066CC measures 5.11:1.
2. **`--gain` light: #1E7D36, not #248A3D.** #248A3D on #F5F5F7 measures 4.04:1. #1E7D36
   measures 5.20:1.
3. **Primary button text in dark mode is black, not white.** White on #2997FF measures 3.02:1.
   Black measures 6.96:1.
4. **Numbers use JetBrains Mono (the owner asked for this).** The spec says the system font with
   `tabular-nums` for numbers and JetBrains Mono only for code. Now every amount, percentage,
   count, id, clock and chart axis uses JetBrains Mono with tabular and slashed-zero figures,
   at 0.93 of the text around it so it looks the same size as the words next to it.
   Proposed wording: "Numbers: JetBrains Mono, tabular, slashed zero, 0.93 em".
5. **Metric tile value: 20 px, not 24 px.** At 24 px in a monospaced face, "↓ −709.48" does not
   fit a 300 px inspector tile and wraps. 20 px fits on one line and stays the largest text in
   the inspector after the headline.
6. **Font loading.** JetBrains Mono is bundled (`@fontsource-variable/jetbrains-mono`, latin
   file, 40 kB; other scripts load only when a page uses them) so it looks the same on every machine and is not fetched from a
   third party.

## In the spec, not built yet

| Spec item | Where | Note |
| --- | --- | --- |
| Resizable side panels that remember their width | Shell | Fixed widths |
| 1024–1279 px: icon-only nav, inspector over the canvas | Screen sizes | Panels stay full; under 1024 px they stack |
| Feed status and "Feed delayed" badge | Top bar | No live runs in the app yet |
| Notification bell and inbox | Top bar | Inbox not built (server side too) |
| Wallet in the top bar | Top bar | Wallet only on sign-in |
| Shock icon at the top edge of each band | Timeline chart | Icons are in the legend and chips |
| Sticky, sortable table headers; row selection fills the inspector | Data table | Plain tables |
| CodeMirror JSON editor with validation | Strategies | Read-only rules, JSON toggle |
| Command palette | Everywhere | — |
| Toasts | Everywhere | Inline messages instead |
| Add / remove runs and scenario switcher in the Compare toolbar | Compare | Picked on Runs |
| Pool inspector (mini chart, reserves, Solscan links) | Pools & tapes | Table only |
| "Record tape" toolbar | Pools & tapes | Tapes come from the recorder CLI |
| Home demo clip and link-column footer | Home | Illustration and one-line footer |
| Studies, Findings, notification settings | Screens | Not started |
| Scenario builder: editing a saved scenario (next version), presets as a starting point, chips that change pool by dragging between lanes | Scenarios | New scenarios only; pool is changed in the inspector |
| Scenario builder: "Open on a larger screen" under 1024 px | Screen sizes | It works on small screens instead (lanes scroll) |
