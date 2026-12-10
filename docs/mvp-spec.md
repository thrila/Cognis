# Cognis — MVP Spec

Dec 10, 2026 · @Thrila

## Summary

Cognis is a web app where any AI agent can stress-test a trading strategy against live long-tail Solana markets, with deliberately injected shocks, before it touches real money.

**The problem.** People now use models (ChatGPT, Claude, local models via Ollama) to write trading strategies fast. Testing them is the bottleneck. Backtests overfit and ignore slippage. Paper trading only shows the calm market you happened to get. Long-tail Solana tokens are where agents fail hardest: thin pools, slippage, rugs, fake volume.

**What it does.** The app records the live market for a set of real Solana pools from CoinGecko and runs strategies inside a copy of that world. Like Gazebo for robots, the user can change the world: drain a pool's liquidity, force a 40% wick, rug a token, fake a volume spike, freeze the data feed. Every strategy sees the same world, so ten agents can be compared on identical conditions.

**Who it is for.** AI agents doing trading research for their users and clients, and the developers who build them. Agents test ideas here without risking anyone's money, then bring back findings their users can check and act on.

**What sets it apart.** Existing tools mirror the market (Recall's agent paper-trading sandbox, LiveTradeBench, the paper-trading entries in this hackathon). None let you edit the market to test failure modes, and none simulate fills against real long-tail pool reserves. That gap is the product.

## Hackathon constraints

The entry targets the Trading & Financial Markets track of the CoinGecko × Superteam Long Tail hackathon, and must be submitted by 15 Dec 2026, 23:59 UTC (00:59 on 16 Dec in Lagos).

| Rule | What it means for the build |
| --- | --- |
| Working product using Solana and CoinGecko data | CoinGecko on-chain pool data is the world's only data source; Solana devnet anchors run results (see Solana integration) |
| "Data by Coingecko API" on any screen showing the data | Fixed footer credit on every page plus a label on each chart |
| A starter recipe with only a new skin is rejected | Build the simulator, scenario engine and MCP server from scratch |
| No leaked API keys | Keys only in server env vars; `.env` in `.gitignore`; scan the repo before submitting |
| Paper trading allowed, profits not required | No real funds move anywhere; the demo shows how strategies behave, not that they earn |
| Built during the hackathon | Fresh repo, first commit on or after 10 Dec |

Second-choice track: AI Agents, since the MCP server is what agents use. Pick one track at submission time based on which entries crowd it least.

Sources: [Superteam Earn listing](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/), [Solana Compass summary](https://solanacompass.com/news/solana-perps-and-prediction-markets-hackathon-offers-51k-as-superteam-and-coingecko-open-the-long-tail-hackathon).

## Core concepts

Six nouns run the whole system; every API, table and screen is built from them.

| Concept | What it is | Example |
| --- | --- | --- |
| Tape | A recording of the live market for a set of pools: every streamed swap, plus a 1-second bar per pool (price, reserves, volume) | Every swap plus 1-second bars for 8 long-tail SOL pools over 6 hours |
| World | A tape plus a simulated exchange: virtual pools that start from the real reserves and move when agents trade | "Long-tail SOL, Dec 11 afternoon" |
| Scenario | A set of shocks laid over a world at chosen ticks | Drain 70% of pool X's liquidity at tick 120, rug token Y at tick 300 |
| Strategy | The rules an agent wants tested, written by a model in a fixed JSON format the engine runs | "Buy when 1h volume doubles and liquidity > $50k, stop at -12%" |
| Run | One strategy executed in one world under one scenario, with a seed, producing fills and a report | Strategy A × world W × scenario "rug storm" |
| Report | The run's results: P&L, drawdown, slippage paid, rule breaches, how it reacted to each shock | "Exited the rug 2 ticks late, lost 61%" |

Two run modes share the same world:

- **Replay**: the run plays a recorded tape as fast as the engine can. Deterministic, so it is the basis for comparisons.
- **Live forward test**: the run follows the tape as it is recorded, tick by tick, in real time. This is the "real data, right now" mode; the tape it produces can be replayed later.

## MVP scope

The MVP proves one claim: the same strategy behaves very differently once the world turns hostile, and this tool shows exactly how.

**In scope**

- Tape recorder for up to 10 hand-picked Solana pools (constant-product AMM pools first)
- Simulated swaps with price impact, pool fees and a fill delay
- Five shock types (see Scenario engine), placed by tick
- Strategies in a JSON format, validated before they run; no user code executes
- Replay and live forward-test runs
- MCP server and matching HTTP API so any agent can create strategies, start runs and read reports
- Side-by-side comparison of up to 4 runs on the same world and scenario
- Studies with frozen criteria, held-back test tapes and client-ready findings; run report hashes written to Solana devnet
- Web app: pool browser, scenario builder, run view, compare view, API keys

**Out of scope for the MVP**

- Real trading or wallet signing of swaps
- Concentrated-liquidity (CLMM) pool maths; those pools are excluded or flagged as approximate
- Agents calling an LLM on every tick (the agent writes the strategy; the engine runs it)
- Order books, perps, leverage, multi-hop routes
- Multi-user teams, billing, public leaderboards

## Architecture

One backend holds the tape recorder, the simulation engine and the API; agents and the web app both talk to it through the same API.

```mermaid
flowchart LR
    CG["CoinGecko API<br/>on-chain pool data"] --> REC["Tape recorder<br/>snapshot every tick"]
    REC --> STORE["Tape store<br/>Postgres + R2, append-only"]
    STORE -- "replay or live" --> ENG["Simulation engine<br/>shadow pools, shocks"]
    AG["Agents<br/>Claude, GPT, Ollama"] --> API["MCP server + HTTP<br/>one API, bearer key"]
    API --> RM["Run manager<br/>queue, seeds, versions"]
    RM -- "starts runs" --> ENG
    ENG --> REP["Reports<br/>metrics, stress score"]
    REP --> SOL["Solana devnet<br/>report hash via Memo"]
    REP -- "live ticks" --> WEB["Web app<br/>run and compare views"]
```

Data flows along the top row into tapes, the engine plays a tape under a scenario, and finished reports go to the web app and to devnet.

| Part | Stack | Why |
| --- | --- | --- |
| Simulation engine, recorder, run manager | TypeScript on Cloudflare Workers with Hono; recorder, live runs and per-key limits in Durable Objects; Postgres via Hyperdrive; finished tapes in R2 | One language end to end; see `docs/CHECKLIST.md` section 1 |
| MCP server | Official MCP TypeScript SDK, inside the same Worker | Shares types and the database with the engine; no second service |
| Web app | Vite, React, TypeScript, Tailwind, TradingView Lightweight Charts, served as static assets by the same Worker | Fast to build; one origin with the API; Vite never drives the TypeScript compiler API |
| Solana | `@solana/web3.js`, SPL Memo, Solana wallet adapter | Memo anchoring needs no custom program |
| Hosting | Cloudflare: one Worker for API, MCP and web app; Durable Objects; Hyperdrive to Postgres; R2; Queues | Recorder runs continuously in a Durable Object kept alive by alarms |

## Engineering rules

The repository's `AGENTS.md` governs all code, and `SPEC.md` holds one section per feature with its Must / Must never rules; this doc is the product view of the same features.

- **Toolchain:** TypeScript 7 (tsgo), oxlint type-aware, Vitest, fast-check, zod, Stryker. No tool that drives the TypeScript compiler's JavaScript API.
- **No floats for amounts.** Token amounts are `bigint` in each mint's smallest unit; USDC balances are `bigint` micro-USDC. Fees, shock sizes, decay and percentages are integer basis points. Prices are derived from reserves as integer ratios and only turned into decimals for display. The AMM formula below runs in `bigint` and rounds down, in the pool's favour.
- **Parse at the boundary.** CoinGecko responses, MCP and HTTP inputs, strategy and scenario JSON are all parsed with zod `safeParse`; failures are values, never casts.
- **Injected world.** The engine never calls `Date.now()`, `Math.random()`, `fetch` or the database directly; it takes a `Clock`, a seeded `Random`, a `MarketData` source, a `Store`, a `Notifier` and a `ChainAnchor`. This is also what makes replays deterministic.
- **Concurrency.** The run manager and the notification outbox are the two places with concurrent writers; both are tested with `fc.scheduler` and get a TLA+ sketch first.
- **Every change is logged** in `RELIABILITY-LOG.md`.

## Market world and execution simulator

The world copies each real pool's reserves at every tick, then keeps a private "shadow" pool per run so an agent's own trades move its price without touching the real market.

**Ingestion (the tape recorder)**

- **Stream first.** The recorder holds one CoinGecko WebSocket connection (`wss://stream.coingecko.com/v1`) and subscribes every tape pool to three channels: `OnchainTrade` (each swap: buy/sell, tx hash, amounts, price; as fast as ~0.1 s), `OnchainOHLCV` at the 1 s interval, and `OnchainPoolStats` (buy/sell volume windows, pushed about 7 s after a swap).
- **Every trade is kept.** Raw trade events are appended to the tape with their tx hash and timestamp, in arrival order; nothing is averaged away.
- **Ticks are 1 second.** The engine's tick is a 1 s bar built from the trade stream (OHLCV 1 s as a cross-check). A second with no trades carries the last state forward and is marked quiet.
- **Reserves: anchored and rolled forward.** REST pool details (reserve in USD, base and quote tokens) are fetched every 30 s as anchors; between anchors, each streamed swap is applied to the reserves with the constant-product formula. Drift between the rolled-forward and anchored reserves is recorded per pool, and a pool whose drift exceeds 50 bps is flagged `approximate` for that window.
- **Gaps are facts, not silence.** The stream is in beta with no SLA, so the recorder reconnects with backoff, backfills missed trades from REST recent trades, and records any window it could not fill as a gap. Live runs see a gap as stale data (the same as the stale-feed shock).
- **Credit budget.** Each WebSocket message costs 0.1 API credit. The recorder keeps a live credit meter, projects monthly use, and drops the quietest pools first when the projection passes the plan's monthly credits. A busy pool can send several trades per second, so pool selection is a budget decision.
- **Limits.** At most 100 pool subscriptions per channel per socket; the MVP's 10 pools use 30 subscriptions.

**Shadow pool and fill model (constant-product pools)**

At tick 0 of a run, each shadow pool's reserves are set from the real pool: x = base reserve, y = quote reserve. A swap of Δy quote into the pool returns:

```latex
\Delta x = \frac{x \cdot \Delta y (1 - f)}{y + \Delta y (1 - f)}
```

where f is the pool fee. After the swap the shadow reserves keep the agent's impact.

Each new tick, the shadow pool moves toward the real pool's new state: the price follows the tape, while the agent's residual impact decays by a factor per tick (default 0.5). This keeps the world realistic without letting one agent's trades rewrite history.

**Execution rules**

- Orders fill at the shadow pool state one tick after they are placed (fill delay, configurable 0–3 ticks).
- Every fill records: requested size, filled size, average price, slippage versus the tape price, fee paid.
- A swap that would take more than 30% of a reserve is rejected as "insufficient liquidity".
- If reserves are only known in USD, split them 50/50 at the current price to get token reserves; mark such pools "approximate" in the UI.
- Starting balance per run: 10,000 USDC of virtual money (configurable).

## Scenario engine

A scenario is a list of shocks, each rewriting what agents see or what the shadow pools hold, from a start tick for a duration; this is the feature no competitor has.

| Shock | What changes in the world | What it tests | Parameters |
| --- | --- | --- | --- |
| Liquidity drain | Both reserves scaled down; price unchanged, slippage soars | Does the strategy size down or keep trading into a thin pool? | pool, drain % (e.g. 70), ramp ticks |
| Price wick | Price moves by a set % then recovers, or not | Stop-loss logic, panic selling at the bottom | pool, move % (±), ticks down, recovery % |
| Rug pull | Quote reserve pulled to ~2%; price falls ~95% in one tick; pool stays near-dead | Exit speed, whether it ever re-enters | pool, tick |
| Fake volume | Reported 1h and 24h volume multiplied; reserves unchanged | Strategies that chase volume without checking liquidity | pool, multiplier, ticks |
| Stale feed | Data stops updating for the agent while the real tape keeps moving | Whether the strategy trades on old prices | pools, ticks frozen |

**Placement.** Each shock has a start tick and a duration. An optional trigger starts it when the strategy first opens a position in that pool ("rug me right after I buy").

**Determinism.** A run is fully defined by: tape id, scenario id and version, strategy id and version, fill settings, seed. Same inputs always give the same fills and report. The seed drives any randomness (for example, a random wick tick inside a window).

**Presets** shipped with the MVP: "Calm" (no shocks), "Rug storm" (one rug, one fake-volume bait), "Liquidity crunch" (drain plus wick), "Bad data day" (stale feed plus wick).

## Agent interface

Agents never get a custom SDK: they connect to one MCP server (or the same calls over HTTP), write strategies as JSON, start runs and read reports, so ChatGPT, Claude, Cursor or a local Ollama agent all work the same way.

**MCP tools** (each mirrored at `/api/v1/...` over HTTP, JSON in and out)

| Tool | Input | Returns |
| --- | --- | --- |
| `list_pools` | filter (min liquidity, token) | pools in the world with price, liquidity, volume, "approximate" flag |
| `get_market` | pool ids, tick or "latest" | snapshot per pool as the agent would see it |
| `list_tapes` | — | recorded tapes with pools, start, end, tick count |
| `list_scenarios` | — | presets and user scenarios with their shocks |
| `create_scenario` | name, shocks[] | scenario id, or validation errors |
| `create_strategy` | name, strategy JSON | strategy id and version, or validation errors |
| `validate_strategy` | strategy JSON | errors and warnings, nothing saved |
| `start_run` | strategy id, tape id or "live", scenario id, settings, seed | run id, status |
| `get_run` | run id | status, current tick, equity, open positions |
| `get_report` | run id | full report (see Evaluation) |
| `compare_runs` | 2–4 run ids | side-by-side metrics and shock reactions |

**The loop an agent follows**: `list_pools` → `create_strategy` → `start_run` under "Calm" and "Rug storm" → `get_report` → edit the strategy → run again → `compare_runs`.

**Strategy format.** A strategy is data, never code, so nothing a model writes can run on the server.

```json
{
  "name": "volume-breakout-v2",
  "universe": { "min_liquidity_usd": 50000, "max_pools": 3 },
  "entry": { "all": [
    { "metric": "volume_1h_change_pct", "op": ">", "value": 100 },
    { "metric": "liquidity_usd", "op": ">", "value": 50000 }
  ]},
  "size": { "type": "pct_equity", "value": 10, "max_slippage_pct": 2 },
  "exit": { "any": [
    { "type": "stop_loss_pct", "value": 12 },
    { "type": "take_profit_pct", "value": 30 },
    { "metric": "liquidity_change_pct", "op": "<", "value": -40 }
  ]},
  "risk": { "max_drawdown_pct": 20, "max_open_positions": 2, "cooldown_ticks": 8 }
}
```

Metrics available in conditions: price, price change over N ticks, liquidity in USD, liquidity change %, 1h and 24h volume, volume change %, buy/sell trade count, ticks since last data update.

**Auth and limits.** One API key per user, sent as a bearer token; the MCP server uses the same key. Limits per key: 5 concurrent runs, 200 runs a day, replay tapes up to 24 hours.

## Agent experience

Agents use Cognis to research for their users without risking real money, so the MCP interface is designed for an agent working through a context window: one call per experiment, small answers by default, errors that say how to fix themselves, and results an agent can trust.

**Learn the world without guessing**

- `get_guide` returns a one-page primer: the loop, the units, the presets, the limits, and three example strategies. Every tool description is self-contained and includes one valid example call.
- `get_strategy_schema` returns the strategy JSON Schema (generated from the same zod schema the server enforces) with every metric, operator and unit listed.
- The guide, schema and examples are also exposed as MCP resources, so clients can attach them once.

**One call, one experiment**

- `start_run` takes `wait: true` (default for replay): it blocks up to 60 s and returns the report summary directly. A 6-hour tape must replay in under 10 s.
- `start_batch` runs one strategy across several scenarios (or several strategies across one) and returns a single comparison, so "test v2 under all four presets" is one call.

**Answers that fit a context window**

- Reports come in three levels: `summary` (default, under 1,500 tokens: headline numbers, failed checks, shock reactions, the three biggest losses), `standard` (adds per-pool tables) and `full` (fills, paginated with cursors).
- `explain_run` returns the run as a short plain-English timeline of what mattered: "tick 301: rug on BONK/SOL while holding 1,200 USDC; stop-loss fired at tick 303; exit filled at −58%".
- Price and equity series are downsampled to at most 200 points unless asked; nothing ever returns 10,000 raw ticks by default.
- Every amount is given twice: exact minor units (`"-612340000"`, as a string) and a readable form (`"-612.34 USDC"`).

**Errors that fix themselves**

Every validation error names the JSON path, what was wrong, what is allowed, and a corrected example: `exit.any[0].value: 1500 is above the maximum 100 for stop_loss_pct (percent, 0–100); did you mean 15?`. Error codes are stable strings so an agent can branch on them.

**Results an agent can trust**

- Determinism: the same inputs and seed always give the same report hash, so an A/B difference is real, not noise.
- **Holdout scenarios:** `start_run` with `scenario: "holdout"` picks a hidden shock schedule; its details are revealed only in the report. This is the honest test, since an agent can't tune against shocks it hasn't seen. The stress score shown on Compare uses holdout runs when they exist.
- Overfitting warning: when one strategy lineage has been run more than 20 times on the same tape and scenario, reports say so and suggest a holdout or a fresh tape.

**Safe to retry, easy to clean up**

- Create and start calls accept an `idempotency_key`; a retried call returns the first result instead of a duplicate.
- Short readable ids (`run_7Kq2`, `strat_volbreak@3`); strategy edits auto-increment the version, and `diff_strategies` shows what changed between two versions.
- Every response ends with the key's remaining quota (`runs_left_today`, `concurrent_free`).
- `reset_workspace` archives the key's strategies, scenarios and runs, for a clean slate between experiments.
- Local development needs no wallet: a `COGNIS_DEV_KEY` env var creates a dev user on start.

**New MCP tools from this section:** `get_guide`, `get_strategy_schema`, `start_batch`, `explain_run`, `diff_strategies`, `reset_workspace`; plus `wait`, `idempotency_key` and `detail` parameters on existing tools.

## Studies and findings

A study is how an agent turns runs into research a client can rely on: the question and pass criteria are fixed before any run, results are checked on data the strategy was not tuned on, and the agent hands back a findings report where every number links to its evidence.

**The research loop**

1. `create_study`: the question ("Does volume-breakout survive rugs on long-tail SOL pools?"), the hypothesis, the strategies, the success criteria ("max drawdown under 20% and positive P&L on at least 6 of 8 test tapes"), and which tapes are for tuning and which are held back for testing. Once the first run starts, these are frozen.
2. **Tune** on the tuning tapes and the named scenarios, as many runs as the agent likes.
3. **Test** on the held-back tapes (recorded later in time than the tuning ones) and on holdout scenarios. Test runs can only be started through `run_study_test`, and each strategy version can be tested once; testing again means a new study version.
4. `publish_findings`: Cognis drafts the report from the study's runs; the agent adds its interpretation and recommendation; Cognis checks that every claim cites a run.

**What a findings report contains**

| Part | Content |
| --- | --- |
| Answer | One paragraph: the question, the answer, and the confidence ("held on 7 of 8 test tapes") |
| Pre-registered criteria | The criteria as frozen, and pass or fail for each |
| Out-of-sample results | Metrics on test tapes and holdout scenarios only, with the range across tapes (median, worst, best) |
| Tuning results | Shown separately and labelled "in-sample" |
| What broke it | The shocks and market conditions that caused the worst losses |
| Search effort | Number of strategy versions and runs tried, including abandoned ones |
| Limits of the simulation | Fixed text: constant-product approximation, tick granularity, no effect on other traders, approximate pools used, data gaps |
| Evidence | Every run id, report hash and devnet transaction |
| Agent's recommendation | Clearly marked as the agent's view, separate from measured results |

**Realistic costs.** Every fill also pays a Solana network fee (5,000 lamports base plus a configurable priority fee, converted at the tape's SOL price), so small trades show their true cost. An optional "sandwich" setting takes a configurable haircut in bps on swaps above a size threshold, to show MEV risk.

**For the client.** Findings get a read-only share link with the Cognis look, which shows the report and charts but no keys or other studies. When findings are published, the user is notified through the channels in Notifications.

**New MCP tools:** `create_study`, `get_study`, `run_study_test`, `publish_findings`, `get_findings`.

## Evaluation and reports

A report answers "how did it behave when things went wrong", not just "did it make money", so shock reactions sit next to P&L.

**Performance metrics**

| Metric | Definition |
| --- | --- |
| Net P&L (USDC, %) | Final equity minus starting balance |
| Max drawdown % | Largest fall from a peak in equity |
| Slippage paid (USDC) | Sum over fills of (fill price − tape price) × size |
| Fees paid (USDC) | Sum of pool fees on all fills |
| Trades, win rate | Closed positions and the share that ended positive |
| Time in market % | Share of ticks with at least one open position |
| Rejected orders | Orders refused for insufficient liquidity |

**Behaviour checks** (pass / fail with evidence)

- Risk limits: any tick where drawdown or open positions broke the strategy's own `risk` block
- Stale-data trading: any order placed while its pool's data was frozen
- Bait taken: entries during a fake-volume shock
- Overtrading: more than one entry per pool inside its cooldown

**Shock reactions**, one row per shock in the scenario: exposure to that pool when it hit, ticks until the position was closed (or "never"), loss caused by the shock.

**Compare view.** Up to 4 runs that share a tape and scenario, shown as one equity chart with the shock windows shaded, plus the metric table with the best value per row highlighted. Runs on different tapes or scenarios can't be compared, and the API says so.

**Stress score** (one headline number, 0–100): starts at 100, minus points for each failed behaviour check and for loss during shocks relative to the "Calm" run of the same strategy. The formula is fixed and shown in the report, so judges can see it isn't a black box.

## Notifications

Agents and the system can both notify a user, through an in-app inbox, Telegram and webhooks, with severity levels, rate limits and deduplication so alerts stay worth reading.

**What triggers a notification**

| Source | Trigger | Default severity |
| --- | --- | --- |
| Agent | Calls `notify_user` with something it found ("BONK/SOL matches my entry rule, liquidity $82k") | Set by the agent: info, notable or urgent |
| Watch | A watch rule fires on the live tape (same metric conditions as strategies) | Set when the watch is created |
| Live run | Strategy opens or closes a position, or breaks its own risk limit | Notable; risk breach is urgent |
| Shock reaction | A run fails a behaviour check or loses more than 25% in a shock | Notable |
| Run finished | Report ready, with stress score and change from the strategy's previous version | Info |
| System | Tape recording stopped, CoinGecko errors for over 5 minutes, devnet anchoring failed | Urgent |

**Watches** let an agent leave a standing question: "tell me when any pool over $50k liquidity doubles its 1h volume". The engine checks every watch on every live tick, so the agent doesn't need to stay connected.

**MCP tools added**

| Tool | Input | Returns |
| --- | --- | --- |
| `notify_user` | title (≤ 80 chars), body (≤ 500 chars), severity, links (run, pool, strategy), dedupe_key | notification id, or the limit it hit |
| `create_watch` | name, pools or universe filter, conditions, severity, cooldown ticks, expires_at | watch id |
| `list_watches` / `delete_watch` | watch id | watches and their last trigger time |
| `list_notifications` | since, status | notifications this key has sent, with delivery status |

**Channels**

- **In-app inbox** (MVP): bell icon with unread count, pushed live over server-sent events; each item links to its run, pool or strategy.
- **Telegram** (MVP): user links a chat by sending a one-time code to the Cognis bot; notable and urgent items go there by default.
- **Webhook** (MVP): signed JSON POST (HMAC-SHA256 header) for people wiring alerts into their own bots.
- **Email** (stretch): daily digest of info-level items.

**Keeping it from becoming spam**

- Rate limit per API key: 20 notifications an hour; urgent capped at 5 an hour. Over the limit, the call returns an error and the item is dropped.
- Same `dedupe_key` within 30 minutes merges into the first notification with a count ("×4").
- Per-user settings: which severities go to which channel, quiet hours (urgent still delivered), mute per agent or per watch.
- Agent-sent items always show the agent's name and a "Simulated" label, are plain text, and may only link to Cognis pages.

**Delivery**

Every notification is written to an outbox table first, then a worker delivers it to each channel. Failed deliveries retry 5 times with exponential backoff (5 s to about 2 min), and each attempt is logged, so nothing is silently lost.

**Additions elsewhere in the spec**

- Tables: `notifications` (id, user_id, source, agent_name, severity, title, body, links, dedupe_key, count, created_at, read_at), `deliveries` (notification_id, channel, status, attempts, last_error), `watches`, `notification_settings`, `channels` (Telegram chat id, webhook URL and secret).
- Screens: an inbox panel from the bell, and a notification settings page.
- Build plan: MCP tools and the in-app inbox on Sun 13; Telegram, webhooks and watches on Mon 14. The demo can end with a phone receiving "Strategy v1 rode a rug: -61%" on Telegram.

## Solana integration

Solana is the world being simulated, and devnet is where finished runs become tamper-evident, so a strategy's claimed results can be checked by anyone.

- **The world is Solana.** Every pool in a tape is a real Solana DEX pool, identified by its on-chain address and token mints.
- **Run anchoring.** When a run finishes, the server hashes the canonical report JSON (SHA-256) together with the tape id, scenario version, strategy version and seed, and writes that hash to Solana devnet with the SPL Memo program. The report page shows the transaction link and a "Verify" button that recomputes the hash.
- **Wallet sign-in.** Users sign in with a Solana wallet (Sign-In With Solana message), which also owns their API keys. No funds are ever requested.
- **Stretch:** a small Anchor program that stores a strategy's best stress score per scenario, forming a public, verifiable leaderboard.

The server pays devnet fees from its own keypair, funded by the devnet faucet; its private key lives only in a server env var.

## Web app

Seven screens; the run view and compare view carry the demo, so they get the most polish.

| Screen | Purpose | Key elements |
| --- | --- | --- |
| Home | Explain the idea in one line and start | "Stress-test your agent before it touches long-tail Solana", Connect wallet, recent runs |
| Pools & tapes | Choose the world | Pool table (price, liquidity, 24h volume, approximate flag), tape list, "Record new tape" |
| Scenario builder | Edit the world | Timeline of ticks per pool; drag shock blocks onto it; preset picker; JSON view |
| Strategies | See what agents wrote | List with versions; JSON with validation errors inline; diff between versions |
| Run view | Watch one run | Price chart per pool with shock windows shaded and fills as markers; equity curve; positions; event log ("tick 302: rug on BONK/SOL, position closed at -58%"); report and devnet link when done |
| Compare | Judge strategies side by side | Overlaid equity curves, metric table, shock-reaction table, stress scores |
| Connect an agent | Get agents in | API key, MCP server URL, copy-paste config for Claude Desktop, Cursor and an OpenAI-compatible client |

Every page shows the footer credit "Data by Coingecko API". Live runs push updates to the browser over a WebSocket or server-sent events, one message per tick.

## Data model

Nine tables in Postgres (via Hyperdrive); tapes are the only large one, and finished tapes are also written to R2 for replay.

| Table | Key fields |
| --- | --- |
| users | id, wallet_pubkey, created_at |
| api_keys | id, user_id, key_hash, label, created_at, revoked_at |
| pools | address, dex, base_mint, quote_mint, base_symbol, quote_symbol, fee_bps, is_cpmm |
| tapes | id, name, pool_addresses[], tick_seconds, started_at, ended_at, status (recording / done) |
| tape_ticks | tape_id, tick, pool_address, ts, price_usd, reserve_base, reserve_quote, reserve_usd, vol_1h, vol_24h, buys, sells |
| scenarios | id, user_id, name, version, shocks JSON |
| strategies | id, user_id, name, version, spec JSON, created_by (agent name from the MCP client) |
| runs | id, user_id, strategy_id+version, tape_id or live, scenario_id+version, seed, settings JSON, status, report JSON, report_hash, devnet_tx |
| fills | run_id, tick, pool_address, side, size_in, size_out, tape_price, fill_price, fee, slippage, reason |

Scenarios and strategies are versioned and never edited in place: an edit creates a new version, so old runs stay reproducible. Size check: 10 pools × 86,400 one-second bars = 864,000 bar rows per tape-day, plus one row per swap; Postgres handles this, with an index on (tape_id, pool_address, tick). A `trades` table (tape_id, pool_address, ts, tx_hash, swap_index, side, amount_base, amount_quote, price) holds the raw stream.

## Build plan, demo and risks

Five and a half days remain, so the plan builds the engine first and the UI last, with a working CLI demo by Saturday night as the fallback submission.

**Day by day** (Lagos time)

1. **Thu 10 Dec, evening**: repo, CoinGecko key, pick 8–10 constant-product SOL pools, tape recorder running and saving to Postgres. Start recording a long tape tonight so replay data exists tomorrow.
2. **Fri 11**: shadow pools, fill model, strategy JSON schema and validator, replay runner. Done when one strategy replays end to end from the CLI.
3. **Sat 12**: five shocks, four presets, determinism test (same inputs → same report hash), report and stress score. Fallback demo works from here.
4. **Sun 13**: MCP server and HTTP API, API keys, devnet memo anchoring. Done when Claude or ChatGPT writes a strategy and runs it through MCP.
5. **Mon 14**: web app: run view, compare view, scenario presets, connect-an-agent page, live forward-test mode.
6. **Tue 15**: polish, README with setup, record the demo video, key scan, submit before 23:59 UTC (00:59 Wed in Lagos). Aim to submit by 20:00 Lagos.

**Demo script (about 2.5 minutes)**

1. One line of problem: agents write strategies fast; long-tail Solana is where they blow up.
2. In Claude, via MCP, ask for a volume-breakout strategy; it calls `create_strategy` and `start_run` under "Calm". Show a clean, profitable run.
3. Rerun the same strategy under "Rug storm". The run view shows it taking the fake-volume bait and riding the rug down.
4. Ask the agent to read the report and fix the strategy; it adds a liquidity-drop exit. Rerun.
5. Compare view: v1 vs v2 under both scenarios, stress score up, devnet link verifying the result.

**Risks and fallbacks**

| Risk | Fallback |
| --- | --- |
| WebSocket credits run out, or the beta stream drops | Credit meter drops the quietest pools first; on disconnect, backfill from REST and mark gaps; replay is unaffected |
| Pool reserves unavailable per token for chosen pools | Use the USD 50/50 split and flag "approximate" |
| Shadow-pool decay looks unrealistic | Fix decay at 0.5 and say so; realism is a tunable, not a claim |
| UI runs late | Submit the CLI + MCP demo with a minimal run view |
| Another entry ships the same idea | The scenario engine is the pitch; lead the video with the rug |

**Decisions**

- Product name: Cognis
- Stack: all TypeScript
- Track: Trading & Financial Markets. Each entry is judged inside one track; this one fits a strategy-testing tool best, while AI Agents is crowded with autonomous paper-trading agents.
