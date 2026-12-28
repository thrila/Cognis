# Cognis — UI Spec

Companion to `docs/mvp-spec.md`. Feature behaviour and invariants live in `SPEC.md`; this file covers look, layout and interaction only.

## Design direction

Cognis looks like Apple on the outside and works like Figma on the inside: a calm, product-first marketing page, then a canvas-first workspace where the market timeline is the canvas and everything else is a panel.

- **From Apple:** restraint. Neutral surfaces, one accent colour, big confident headlines, short copy, pill buttons, translucent bars, and the same pattern repeated until it feels obvious.
- **From Figma:** the workspace model. The work sits in the centre, navigation on the left, properties of the selected thing on the right, tools in a floating bottom bar, and a one-key way to hide the panels.
- **Ours:** trading data needs density and honesty. Numbers use tabular figures, gains and losses never rely on colour alone, and every simulated result is labelled "Simulated".
- **Icons:** Feather, everywhere, at one stroke weight.

## From Apple

Apple's site and Human Interface Guidelines supply the marketing page's look and three rules for the whole app: clear hierarchy, harmony between layers, and consistency.

| Pattern seen | Where Cognis uses it |
| --- | --- |
| Slim sticky top nav, translucent so content shows through when scrolling | Marketing nav and the workspace top bar (blurred, semi-opaque) |
| One product per section: big centred headline, one-line subline, two actions | Home page sections, one feature each |
| Paired pill buttons: filled blue primary ("Learn more") beside an outlined secondary ("Buy") | Primary and secondary buttons app-wide |
| Light neutral grey page, white surfaces, product imagery carries the colour | Neutral UI; the charts and shock colours carry the colour |
| Full-bleed colour-blocked sections to change pace | One dark full-bleed band on Home for the "rug pull" demo |
| Same module repeated down the page, a predictable rhythm | Every screen built from the same panel section and table components |
| Multi-column link footer | Home footer, with the "Data by Coingecko API" credit |
| HIG: once a behaviour or look is set, apply it everywhere | One component library; no one-off styles |
| HIG materials: layered translucency creates depth between foreground and background | Floating toolbar, popovers and the inbox use a blurred glass material; panels stay flat |

## From Figma

Figma's UI3 redesign supplies the workspace layout; its own rule is that the work stays at the centre of the canvas and speed is a feature.

| Pattern | Where Cognis uses it |
| --- | --- |
| Canvas-first: the work fills the centre, UI clears out of its way | The market timeline (prices, shocks, fills) is the canvas |
| Left navigation panel: file, then pages, then layers, in one linear list | Left panel: Pools, Tapes, Scenarios, Strategies, Runs |
| Right properties panel shows only what the selection needs | Inspector shows the selected shock, fill, pool or run |
| Toolbar floats at the bottom centre | Run controls and shock tools in a floating bottom bar |
| Panels fixed but resizable (floating panels were tested and reversed: they cramped the canvas) | Fixed side panels, drag to resize, widths remembered |
| Minimize UI (Shift + \\) collapses both panels; selecting something brings the properties back temporarily | Same shortcut and behaviour |
| Icons with labels available; a hidden control that slows people down gets shown inline instead | Icon + label in toolbars; tooltips name every icon-only control |
| Common settings as clear inline controls (Figma went back to a plain checkbox for "Clip content") | Plain checkboxes, inputs and segmented controls; no clever widgets |
| Marketing site: left-aligned headings with a black lead and a grey continuation, black buttons, underlined text links with an arrow | Section headings inside the app and docs pages |

## Visual system

Every value is a token in `web/src/styles/tokens.css`, the only file that may hold a colour, a pixel text size or a pixel corner; `styles.test.ts` fails when a screen writes its own. A new look is a change to that file. `/app/ui` shows every shared part in every state and lets the sizes be tried on the whole app.

**The look (approved 2026-12-26).** Dark first: a new visitor gets dark, and light and "system" are there to pick. The market is grey (`--bar-up`, `--bar-down`); colour is kept for the user's own trades, limits and results. One big picture per screen with its figure on top, glass cards (`.glass-card`) under it, little text.

- **Landscape** (`components/landscape.tsx`): a strategy's 144 tested neighbours. One ridge per stop, targets along it, height is the return, lime where it made money. Every test is a dot to hover, tap or reach with the arrow keys. Ridges rise from the back as they fill in; untested ground is flat and dim. It never draws higher or lower than the tests on either side (MN-WEB-6).
- **Stage** (`components/stage-chart.tsx`): Home's main run at full width. The open trade is filled between its entry and the price, its stop and target are dashed with a tag at the edge, and the line under it says how much is left before we stop it.
- **Rail**: 92 px of icon and label on the left from 1024 px up, tabs along the bottom below that.

**Colour tokens**

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | #F5F5F7 | #08090A | Page and canvas background |
| `--surface` | #FFFFFF | #0F1112 | Panels, cards, tables |
| `--surface-2` | #ECECEF | #16191B | Bands and wells inside a panel |
| `--border` | #D9D9DE | #262B2D | 1 px dividers and panel edges |
| `--text` | #1D1D1F | #F3F5F4 | Primary text |
| `--text-2` | #65656A | #A0A8A5 | Secondary text, labels |
| `--accent` | #AEF244 | #AEF244 | The logo's lime: a fill, never text on light |
| `--accent-text` / `--accent-line` | #4F7000 / #5F8A00 | #C9F77A / #AEF244 | The accent as words / as a drawn line |
| `--gain` | #187030 | #AEF244 | Positive P&L (always with + sign and ↑) |
| `--loss` | #C4261D | #FF7264 | Negative P&L (always with − sign and ↓) |
| `--warn` | #9A5B00 | #FF9F0A | Warnings, "Live" |

Every word colour is at least 4.5:1 on all three surfaces, and every line that identifies a control at least 3:1, in both themes. A test measures them.

**Shock colours** (used for timeline bands, chips and legend; each also has its own Feather icon so colour is never the only cue): liquidity drain orange #FF9500, price wick purple #AF52DE, rug pull red #FF3B30, fake volume yellow #FFCC00, stale feed grey #8E8E93.

**Type**

- Font: Geist (`@fontsource-variable/geist`), for words, headings and numbers. Numbers have digits of one width (`tabular-nums`) so columns line up. The main figure of a screen is huge and light (`.hero-figure`, weight 300), with its cents quieter.
- Code and JSON: `"JetBrains Mono", ui-monospace, monospace`, 13 px.
- Both faces are bundled with the app (`@fontsource-variable/geist`, `@fontsource-variable/jetbrains-mono`), never fetched from a third party; the browser downloads only the scripts a page uses (latin only for most).

| Role | Size | Used for |
| --- | --- | --- |
| `micro` | 11 | Badges, chart axes |
| `small` | 12 | Labels, column heads |
| `note` | 13 | Notes under a control |
| `body` | 14 | Panels, tables, forms |
| `lead` | 15 | A row's name |
| `large` | 17 | Section heads, large buttons |
| `head` | 20 | Panel heads |
| `sum`, `big`, `figure`, `giant` | 22, 24, 28, 32 | Figures and heads, by weight on the page |

The public site's own heads (`text-display`, `text-title`, `text-headline`) scale with the window.

**Space, shape, depth, motion**

- Spacing on a 4 px grid: 4, 8, 12, 16, 24, 32, 48, 64, 96 (96 only between Home sections).
- Corners, by role: `mark` 4, `input` 6, `item` 8, `card` 10, `tile` 14, `panel` 18, `stage` 28, `button` 999.
- Depth: panels are flat with a 1 px border. Only floating things (toolbar, popovers, inbox, toasts) get the glass material: 72% opaque surface, `backdrop-filter: blur(20px) saturate(180%)`, shadow `0 8px 32px rgb(0 0 0 / 0.12)`.
- Motion: `--dur-fast` (150 ms) for hovers and toggles, `--dur-slow` (600 ms) for things that draw themselves. Respect `prefers-reduced-motion` (no slide, fade only).

**Icons**

Feather icons via `react-feather` (or `lucide-react`, which keeps Feather's style and adds more icons; check maintenance status before adding either, per `AGENTS.md` section 11). 16 px in panels and tables, 20 px in the toolbar and top bar, stroke width 1.75, colour `currentColor`.

| Meaning | Feather icon |
| --- | --- |
| Pools | `droplet` |
| Tapes | `film` |
| Scenarios | `zap` |
| Strategies | `git-branch` |
| Runs | `activity` |
| Compare | `columns` |
| Liquidity drain | `trending-down` on an orange chip |
| Price wick | `bar-chart` on a purple chip |
| Rug pull | `alert-octagon` |
| Fake volume | `bar-chart-2` |
| Stale feed | `wifi-off` |
| Play / pause / step | `play`, `pause`, `skip-forward` |
| Notifications | `bell` |
| Agent | `cpu` |
| API keys | `key` |
| Devnet proof | `external-link` with `check-circle` |
| Minimize UI | `sidebar` |

## App shell and navigation

> Since 28 December 2026 the menu has seven places: Home, Strategies, Markets, Scenarios, Agents, Venues and Leaderboard.
> Markets holds what were Assets, Market data, and Pools & tapes, with one page per asset. Scenarios holds the what-if
> tests for strategy files, with the recorded-pool shocks behind "Recorded pools". Baskets and recorded-pool strategies are
> under Strategies. A phone shows the first four and "More". The drawing below is the older recorded-pool workspace.

Every workspace screen uses one shell: a 48 px top bar, a 260 px left navigation panel, a 300 px inspector on the right, the canvas between them, and a floating toolbar over the canvas.

```
+------------------------------------------------------------------------------+
| Cognis   Tape / Scenario / Run          feed status   bell  Connect  wallet  |  top bar 48 px
+----------------+------------------------------------------+------------------+
| Navigation     |                 Canvas                   | Inspector        |
|  Pools         |   price lanes, shock bands, fills,       |  selected shock, |
|  Tapes         |   equity curve, event log                |  fill, pool or   |
|  Scenarios     |                                          |  run             |
|  Strategies    |            [rug pull band]               |                  |
|  Runs          |                                          |                  |
|                |   ( Toolbar: play, speed, shock tools )  |                  |
| 260 px, resize |                                          | 300 px, resize   |
+----------------+------------------------------------------+------------------+
  Shift + \ hides both side panels; the canvas then fills the window
```

The top bar holds the logo, a breadcrumb of what is open, the feed status, the notification bell, "Connect agent" and the wallet. Selecting anything on the canvas fills the inspector; nothing opens in a modal unless it is destructive.

## Components

Fifteen components build every screen; each has default, hover, focus, active, disabled and loading states unless noted.

| Component | Spec |
| --- | --- |
| Button | Pill, 32 px tall in the app, 44 px on Home. One recipe for the whole product (`components/ui/recipe.ts`). Primary: `--accent` fill, `--accent-ink` text. Secondary: 1 px `--accent-line` outline. Ghost: no border, for toolbars. Destructive: `--loss` text, confirm on click |
| Icon button | 28 px square, 16 px Feather icon, tooltip with name and shortcut after 400 ms |
| Input / Select | 32 px, 6 px radius, 1 px `--border`, focus ring 2 px `--accent` at 40%; inline error text under the field |
| Segmented control | Apple-style pill track; used for Replay / Live, Light / Dark, chart ranges |
| Checkbox / Toggle | Checkbox for settings in panels; toggle only for on/off that applies instantly |
| Panel section | Figma-style: 12 px label header in sentence case with a collapse chevron and optional "+" action; 12 px padding |
| Data table | Sticky header, sortable columns, tabular numbers right-aligned, 32 px rows, row hover, selection syncs with the inspector |
| Metric tile | Label (12 px), value (20 px JetBrains Mono, one line), delta with sign and arrow; used in reports |
| Timeline chart | TradingView Lightweight Charts; shock windows as coloured bands with their icon at the top edge; fills as ▲ / ▼ markers; crosshair shows tick, price, equity |
| Shock chip | Coloured chip with Feather icon and name; draggable along the timeline; resize handles set duration |
| Badge | Small pill: "Simulated", "Approximate", severity (info, notable, urgent), track status |
| JSON editor | CodeMirror 6 with validation errors from the same zod schema the server uses; errors underlined and listed in the inspector |
| Inbox item | Icon by source, title, one-line body, time, unread dot; click opens its run or pool |
| Command palette | ⌘K / Ctrl K: jump to any pool, run or strategy, or run an action ("Start run", "Add rug pull") |
| Toast | Glass material, bottom right, 4 s, one action at most ("View run") |

**Numbers on screen.** Amounts arrive from the API as `bigint` minor units (see `SPEC.md`, shared representation decisions). The UI formats them with a single `formatAmount(minorUnits, decimals)` helper; it never converts amounts to floating point for arithmetic, only for chart plotting.

## Screens

Home is the only Apple-style page; every other screen lives inside the workspace shell, changing only what the canvas and inspector show.

**Home (marketing)**

What Cognis is must be clear at a glance to someone who trades crypto but has never heard of it: a simulator that stress-tests their trading strategy, with their AI agent doing the testing so it takes minutes. Apple-style: one plain headline (no gradient text, no badge above it), short copy, one large picture per section, plenty of space (112 px between sections), sections alternating `--bg` and `--surface`. Section titles are 48 / 52, weight 600, with a full stop. (Owner direction, 2026-12-11.)

1. Hero, left: "Trade the one that holds up" (approved 2026-12-26) over a landscape of 144 real tests of one of our own starters, with a primary "Build a strategy" and a secondary "See how it works". The line under it says how many made money and that none beat luck, and carries "Simulated". Then twelve starter runs against the account's limits.
2. "Pilots crash in simulators, not planes." One line on why: the market is real, disasters are on demand, losing costs nothing.
3. "How it works." Three columns, each a small picture over a title and two lines: a recorded market (one-second bars), shocks on purpose (the five shock chips), a result you can check (stress score and report hash on devnet).
4. "Your agent does the grind." An example MCP tool-call log next to a chart of stress score by strategy version, ending with a held-back test bar.
5. "Same strategy. Two worlds." Calm vs Rug storm equity curves, with the stress scores.
6. "Questions." Real money, coding, why a wallet sign-in (a signature only, no transaction), why trust the results, and whether it finds a winning strategy (no promise of profit).
7. "Test your first strategy today." The MCP config to copy and "Connect your agent".
8. Footer: the simulated / devnet / "Data by Coingecko API" line, then link columns.

Every illustration is labelled as an example and says so in its accessible name. Motion stops under `prefers-reduced-motion`, showing the finished frame.

**Workspace screens**

| Screen | Canvas (centre) | Inspector (right) | Toolbar (bottom) |
| --- | --- | --- | --- |
| Pools & tapes | Pool table: pair, DEX, price, liquidity, 24h volume, approximate flag; tape list below | Selected pool: mini price chart, reserves, fee, mint addresses with Solscan links | "Record tape" (pick pools, tick length) |
| Scenario builder | Timeline of the chosen tape, one lane per pool; shock chips dragged onto lanes | Selected shock's parameters as inputs; preset picker; JSON view toggle | Shock tools 1–5 (drain, wick, rug, fake volume, stale feed), undo, "Save scenario" |
| Strategies | Strategy list with versions; selected one opens in the JSON editor | Validation errors and warnings; version diff; "Created by" agent name | "Validate", "Run under…" scenario picker |
| Run view | Price chart per pool (stacked), shock bands, fill markers; equity curve under it; event log at the foot | Live: equity, open positions, last fills. Done: report tiles, behaviour checks, shock reactions, devnet proof | Play / pause, speed 1× to 50×, step one tick, jump to next shock |
| Compare | Overlaid equity curves (up to 4, one colour each, legend with names) over shared shock bands | Metric table, best value per row highlighted; stress scores | Add / remove runs, scenario switcher |
| Connect an agent | Three cards: Claude Desktop, Cursor, OpenAI-compatible; each a copyable config with the MCP URL and key | API keys list, create and revoke | — |
| Studies | Study list (question, status: tuning / testing / published); a study opens on its pre-registered criteria, then tuning runs and test runs in two clearly separate groups | Frozen criteria with pass / fail; search-effort counts; "In-sample" and "Out-of-sample" badges on every number | "Run test" (enabled only once per strategy version), "Publish findings" |
| Findings (client view) | Read-only report page in Home styling: answer paragraph first, criteria table, out-of-sample chart with the range across test tapes, "what broke it", limits of the simulation, evidence links | — (no panels; printable, PDF export) | — |
| Inbox and notification settings | Inbox opens as a glass popover from the bell (380 px wide, newest first, filter by severity); settings is a normal page | Settings: channel × severity grid, quiet hours, Telegram link code, webhook URL and secret | — |

## States, accessibility and responsiveness

Every screen ships with its empty, loading and error states, meets WCAG 2.2 AA, and works by keyboard alone.

**States**

- Empty: one line of what goes here, one primary action ("No runs yet. Start one from a strategy."), a 48 px Feather icon in `--text-2`.
- Loading: skeleton rows and chart outlines, never a spinner for more than 300 ms of content.
- Error: inline in the panel that failed, with the reason and a retry; the rest of the screen keeps working.
- Live data stale: a yellow "Feed delayed 42 s" badge in the top bar when CoinGecko updates stop.

**Accessibility**

- Contrast at least 4.5:1 for text and 3:1 for icons and chart lines, in both themes.
- Gains and losses carry a sign and an arrow, not just colour; shock types carry an icon and a name.
- Visible 2 px focus ring on every control; logical tab order: top bar, left panel, canvas, inspector, toolbar.
- Charts get a text summary for screen readers ("Equity fell 61% during the rug at tick 302") and a data table view.

**Keyboard shortcuts**

| Keys | Action |
| --- | --- |
| Space | Play / pause run |
| → | Step one tick |
| N | Jump to next shock |
| 1–5 | Pick shock tool in scenario builder |
| Shift + \\ | Minimize UI |
| ⌘K / Ctrl K | Command palette |
| ⌘Enter / Ctrl Enter | Start run from the open strategy |

**Screen sizes**

- 1280 px and wider: full shell, both panels open.
- 1024–1279 px: left panel collapses to icons; inspector slides over the canvas when something is selected.
- Under 1024 px: read-only. Run view and Compare stack vertically; panels become bottom sheets. Scenario builder shows "Open on a larger screen".
- Phones: Home, inbox, run reports and notification settings only.

## Sources

- [apple.com](https://www.apple.com/), reviewed 10 Dec 2026
- [Apple Human Interface Guidelines: Design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles)
- [Apple: Liquid Glass overview](https://developer.apple.com/documentation/technologyoverviews/liquid-glass)
- [figma.com](https://www.figma.com/), reviewed 10 Dec 2026
- [Figma: Our approach to designing UI3](https://www.figma.com/blog/our-approach-to-designing-ui3/)
- [Figma Help: Navigating UI3](https://help.figma.com/hc/articles/23954856027159)
- [Feather icons](https://feathericons.com/)
