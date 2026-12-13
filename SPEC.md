# Spec

What this software must do and must never do. The rules for this file are in `AGENTS.md`,
section 12. Write a feature's section before writing its code. Every "must never" line
becomes a property or reference-model check, and that test names it.

## Template

```
## Feature name

**Must**
- checkable statement of behaviour

**Must never** (invariants)
- MN-1: statement that must hold in every state, after every operation
- MN-2: ...

**Out of scope**
- what this deliberately does not do

**Representation decisions**
- how values are stored (units, precision, rounding rules, time zones)

**Confirmed by owner:** YYYY-MM-DD / not yet
```

## Features

Product background, rationale and UI: `docs/mvp-spec.md` and `docs/ui-spec.md`. This file is
the binding version: where they disagree, this file wins and the docs get fixed.

All sections below were drafted on 2026-12-10 and are **not yet confirmed by the owner**.

## Shared representation decisions

Applies to every feature below.

- **Token amounts:** `bigint` in the mint's smallest unit (the mint's `decimals`). Never `number`.
- **USDC balances and P&L:** `bigint` micro-USDC (6 decimals). Starting balance 10,000 USDC =
  `10_000_000_000n`.
- **Rates, fees, percentages, shock sizes, decay:** integer basis points (1 bp = 0.01%),
  `0..10_000` unless stated. Agent-facing JSON may use percent with up to 2 decimals
  (`12.5`); the zod schema converts it to bps (`1250`) and rejects anything finer.
- **Prices:** inside the engine, a price is the ratio `reserve_quote / reserve_base` held as two
  `bigint`s; it is never stored as a float. Prices from CoinGecko arrive as decimal strings
  and are stored as strings on the tape, for display and audit only.
- **AMM swap (constant product):** with reserves `x`, `y` and fee `f` bps, input `dy` gives
  `dx = (x * dy * (10_000 - f)) / (y * 10_000 + dy * (10_000 - f))` in `bigint`, rounded down
  (in the pool's favour).
- **Ticks and time:** ticks are non-negative safe integers; timestamps are integer UTC
  milliseconds from the injected `Clock`.
- **Randomness:** only from the injected seeded `Random`; the seed is a `bigint` recorded on
  the run.
- **API output:** amounts are serialised as decimal strings of minor units plus a readable
  string; floats appear only in chart series sent to the UI.
- **Injected dependencies:** core code takes `Clock`, `Random`, `MarketData`, `Store`,
  `Notifier`, `ChainAnchor`. Nothing in `src/core` imports `fetch`, timers, the DB client or a
  Solana SDK.

## Tape recorder

**Must**
- Stream CoinGecko WebSocket channels `OnchainTrade`, `OnchainOHLCV` (1 s) and
  `OnchainPoolStats` for every tape pool, and append every trade event (with tx hash) to the
  tape in arrival order.
- Build a 1-second bar per pool per tick from the trades; carry state forward on quiet seconds.
- Fetch REST pool details every 30 s as reserve anchors; roll reserves forward between anchors
  by applying each streamed swap; record drift and flag a pool `approximate` while drift is
  above 50 bps.
- Reconnect with backoff, backfill missed trades from REST, and record any unfilled window as a
  gap with its reason.
- Parse every CoinGecko message and response with zod before use.
- Track WebSocket credits (0.1 per message) and REST credits; project monthly use and drop the
  quietest pools first when the projection exceeds the configured budget.
- When a tape starts, store each pool's base and quote token symbols and CoinGecko DEX id, as
  the pool picker read them, keyed by (tape, pool address). `list_pools` returns them as
  `base_symbol`, `quote_symbol` and `dex`, or `null` for a pool with no stored name.

**Must never** (invariants)
- MN-TR-1: A tape is append-only; no existing row is changed or deleted.
- MN-TR-2: Ticks for a pool on a tape are strictly increasing; never two rows for the same
  (tape, tick, pool).
- MN-TR-3: Data that failed zod parsing is never written to the tape.
- MN-TR-4: The projected monthly credit use never exceeds the configured budget without pools
  being dropped.
- MN-TR-5: A trade with the same tx hash, pool and swap index within the transaction is
  never stored twice (stream and REST backfill overlap), and two different swaps on one pool
  in one transaction are both stored. (TLC: `spec/tla/TapeDedupe.tla`; a key of tx hash and
  pool alone drops the second swap.)
- MN-TR-6: A window with missing data is never recorded as quiet; it is a gap.
- MN-TR-7: Never more than 100 subscriptions per channel on one socket.
- MN-TR-8: A pool's name is never shown for another pool or another tape: names are keyed by
  (tape, pool address), written once and never changed; a missing name reads as `null`, never
  as a guess.

**Out of scope**
- Concentrated-liquidity pool maths; such pools are recorded but flagged `approximate`.

**Representation decisions**
- Reserves stored as `bigint` base units when the API gives token amounts; when it gives only
  USD, split 50/50 at the current price and set `approximate = true`.
- Tick = 1 second; trade timestamps are integer UTC milliseconds as received.
- WebSocket numbers arrive as JSON floats; they are parsed with zod into decimal strings before
  any conversion to `bigint`, and never used in arithmetic as floats.

**Confirmed by owner:** not yet

## Shadow pools and fills

**Must**
- Give each run its own shadow copy of every pool, initialised from the tape at tick 0.
- Fill a swap with the AMM formula in the shared decisions, after the configured fill delay
  (0–3 ticks).
- Move shadow pools toward the tape each tick while decaying the run's own impact by the
  configured factor (default 5,000 bps).
- Record every fill: requested, filled, average price (as a ratio), slippage vs tape, fee.
- Charge every fill a Solana network fee (5,000 lamports base plus a configurable priority fee,
  converted at the tape's SOL price) and, when enabled, a sandwich haircut in bps on swaps
  above a configured size.

**Must never** (invariants)
- MN-SP-1: The product `x * y` of a shadow pool never decreases as the result of a swap.
- MN-SP-2: A fill never pays out more than the formula, rounded down.
- MN-SP-3: No reserve ever reaches zero or below.
- MN-SP-4: A swap taking more than 30% (3,000 bps) of a reserve is rejected, and a rejected
  order changes nothing: no balance, reserve or fee moves.
- MN-SP-5: A run's cash balance is never negative; a buy larger than cash is rejected.
- MN-SP-6: One run's trades never change another run's shadow pools or the tape.

**Out of scope**
- Order books, multi-hop routes, leverage, perps.

**Representation decisions**
- See shared decisions; fee per pool in bps from the pool record.

**Confirmed by owner:** not yet

## Scenarios and shocks

**Must**
- Apply five shock types (liquidity drain, price wick, rug pull, fake volume, stale feed) to
  chosen pools from a start tick for a duration, or on the trigger "first position opened".
- Ship four presets (Calm, Rug storm, Liquidity crunch, Bad data day) and hidden holdout
  schedules.
- Version scenarios; an edit creates a new version.

**Must never** (invariants)
- MN-SC-1: Outside a shock's pools and tick window, the world is identical to the no-shock
  world.
- MN-SC-2: Stale feed changes only what the strategy sees, never the shadow pool.
- MN-SC-3: Fake volume changes only reported volume, never reserves.
- MN-SC-4: A saved scenario version never changes.
- MN-SC-5: A holdout's shock schedule is never returned to the caller before its run ends.

**Out of scope**
- User-written shock types.

**Representation decisions**
- Shock sizes in bps; durations in ticks.

**Confirmed by owner:** not yet

## Strategies

**Must**
- Accept strategies as JSON matching the zod schema (universe, entry, size, exit, risk) and
  return path-specific errors with a corrected example.
- Expose the schema as JSON Schema via `get_strategy_schema`.
- Version strategies; an edit creates a new version.

**Must never** (invariants)
- MN-ST-1: No part of a strategy is ever executed as code (no `eval`, `Function`, dynamic
  import, or template execution).
- MN-ST-2: An invalid strategy never starts a run.
- MN-ST-3: The engine never opens a position that would exceed `risk.max_open_positions` or a
  fill beyond `size.max_slippage_pct`.
- MN-ST-4: A saved strategy version never changes.

**Out of scope**
- Strategies that call an LLM on each tick.

**Representation decisions**
- Percent fields in JSON, converted to bps by the schema.

**Confirmed by owner:** not yet

## Runs (replay, live, batch)

**Must**
- Run a strategy version against a tape (replay) or the live tape (forward test) under a
  scenario version with a seed.
- Return the report summary directly when `wait: true` and the run ends within 60 s.
- Replay a 6-hour, 10-pool tape in under 10 s.
- Accept an `idempotency_key` on start; `start_batch` runs several pairs as one request.
- Reserve a run slot and the idempotency key for an API key in one atomic step. A
  reservation carries a lease; when the lease expires, check the store for the run row and
  keep the slot if the run exists, before freeing anything. (TLC: `spec/tla/RunLimits.tla`;
  freeing on expiry without the check breaks MN-RU-3 and MN-RU-4.)

**Must never** (invariants)
- MN-RU-1: The same tape, scenario version, strategy version, settings and seed always give
  byte-identical fills and the same report hash.
- MN-RU-2: A run never reads a tick later than its current tick (no look-ahead).
- MN-RU-3: Two starts with the same `idempotency_key` never create two runs.
- MN-RU-4: A key never has more than 5 runs active at once, under any interleaving of
  concurrent `start_run` calls (`fc.scheduler`).

**Out of scope**
- Distributed execution across machines.

**Representation decisions**
- Run ids are short random strings from the injected `Random`.

**Confirmed by owner:** not yet

## Reports and stress score

**Must**
- Produce metrics (P&L, max drawdown, slippage, fees, trades, win rate, time in market,
  rejected orders), behaviour checks, shock reactions and a 0–100 stress score with its
  formula shown.
- Offer `summary` (under 1,500 tokens), `standard` and `full` detail; `explain_run` gives a
  plain-English timeline.
- Warn when one strategy lineage has run more than 20 times on the same tape and scenario.

**Must never** (invariants)
- MN-RP-1: Net P&L equals final equity minus starting balance, exactly, in `bigint`.
- MN-RP-2: The stress score is always within 0–100, and the same report always gives the same
  score.
- MN-RP-3: A report never changes after it is anchored.

**Out of scope**
- Risk-adjusted ratios (Sharpe etc.) for the MVP.

**Representation decisions**
- Amounts in micro-USDC; percentages in bps; both also as readable strings.

**Confirmed by owner:** not yet

## Studies and findings

**Must**
- Let an agent create a study with a question, hypothesis, strategies, success criteria, and
  separate tuning and test tapes (test tapes recorded later in time than tuning tapes).
- Start test runs only through `run_study_test`, once per strategy version per study version.
- Draft a findings report from the study's runs (answer, criteria pass/fail, out-of-sample
  results with median/worst/best across test tapes, in-sample results labelled as such, what
  broke it, search effort, limits of the simulation, evidence, agent's recommendation).
- Serve findings at a read-only share link and notify the user when they are published.

**Must never** (invariants)
- MN-SD-1: A study's question, hypothesis, criteria and tape split never change after its
  first run; a change creates a new study version, and findings name the version.
- MN-SD-2: A test tape is never used by a tuning run in the same study.
- MN-SD-3: A strategy version is never test-run twice in the same study version.
- MN-SD-4: Findings never cite a run outside the study, and every number in them traces to a
  run id and report hash.
- MN-SD-5: Findings never present an in-sample result as out-of-sample.
- MN-SD-6: Findings always include the search-effort counts (all runs and versions, including
  abandoned ones) and the limits-of-simulation text.
- MN-SD-7: A share link never exposes API keys, other studies or another user's data, and
  never allows writes.

**Out of scope**
- Statistical significance tests beyond the count and range across test tapes.

**Representation decisions**
- Criteria are structured (metric, operator, threshold in bps or micro-USDC, required tape
  count) so pass/fail is computed, not written by the agent.

**Confirmed by owner:** not yet

## Agent API (MCP and HTTP)

**Must**
- Serve the same operations over MCP and `/api/v1` with one bearer API key per user.
- Parse every input with zod; return stable error codes, the JSON path and a fix.
- Provide `get_guide`, the schema and examples as MCP resources.
- Append remaining quota to every response; `reset_workspace` archives a key's work.

**Must never** (invariants)
- MN-API-1: A request with a missing, invalid or revoked key never reads or writes data.
- MN-API-2: A key never reads or changes another user's strategies, scenarios, runs or
  notifications.
- MN-API-3: API keys are never stored or logged in plain text; only a hash is kept.
- MN-API-4: Daily and concurrent limits are never exceeded, under concurrent calls.

**Out of scope**
- Teams and shared workspaces.

**Representation decisions**
- Ids are short readable strings; versions are positive integers (`strat_x@3`).

**Confirmed by owner:** not yet

## Notifications and watches

**Must**
- Accept `notify_user` from agents and system events; deliver to in-app inbox, Telegram and
  webhooks per user settings; evaluate watches on every live tick.
- Write every notification to an outbox in one atomic write before delivery; retry failed
  deliveries 5 times with backoff.
- Merge notifications with the same `dedupe_key` within 30 minutes.
- Claim each delivery with a lease and a fencing token. Start a send and record it as sent
  only with a conditional write on that token, and cut every send off with a timeout shorter
  than the lease. (TLC: `spec/tla/Outbox.tla`; MN-NT-2 does not hold without all three.)

**Must never** (invariants)
- MN-NT-1: Once `notify_user` returns an id, the notification is never lost, including across
  a crash at any write point.
- MN-NT-2: A delivery recorded as sent is never sent again; every delivery carries the
  notification id so receivers can de-duplicate.
- MN-NT-3: A key never exceeds 20 notifications an hour or 5 urgent an hour, under concurrent
  calls.
- MN-NT-4: An agent-sent notification never contains a link outside Cognis's own domain.
- MN-NT-5: A webhook body is never sent without its HMAC-SHA256 signature.

**Out of scope**
- Email beyond a daily digest; SMS.

**Representation decisions**
- Severity is the enum `info | notable | urgent`; times from the injected `Clock`.

**Confirmed by owner:** not yet

## Solana anchoring and sign-in

**Must**
- On run completion, write SHA-256 of the canonical report JSON plus tape id, scenario
  version, strategy version and seed to Solana devnet with the SPL Memo program, and store the
  transaction signature.
- Sign users in with a Sign-In With Solana message; a dev key skips this locally.

**Must never** (invariants)
- MN-SOL-1: The hash on chain always equals the hash of the stored report.
- MN-SOL-2: No transaction is ever sent to a cluster other than devnet.
- MN-SOL-3: Sign-in never asks the user to sign a transaction or move funds.
- MN-SOL-4: The server keypair is never logged, returned or written to disk outside its env
  var.

**Out of scope**
- On-chain leaderboard program (stretch).

**Representation decisions**
- Canonical JSON: keys sorted, no whitespace, amounts as strings.

**Confirmed by owner:** not yet

## Web app

**Must**
- Serve the public pages and the workspace as one Vite + React SPA from the same Worker
  (`web/dist`), with `/api/*` and `/mcp*` reaching the Worker first. The public pages (home,
  sample tapes, docs, privacy, terms) sit in the site header and footer; the workspace
  (`/app`: runs, run report, compare, strategies, scenario builder, pools and tapes,
  connect an agent) sits in its own shell behind sign-in.
- Let a visitor read the public pages — home, how it works, docs, the sample run and the
  sample tape catalog — without an account, a wallet or an API key.
- Require a signed-in account for actions that touch user data: creating or revoking API
  keys, starting a run, saving a scenario or strategy, and changing notifications.
- Sign in with GitHub or Google (OAuth, section "Sign-in with GitHub and Google"), a Solana
  wallet (SIWS), or a pasted API key. Every MCP config the site shows points at the origin
  the page was served from, never a placeholder host.
- Keep the single accent `#AEF244` from the logo on neutral surfaces, use tabular figures for
  numbers, and pair every gain/loss with a sign and arrow so colour is never the only cue.
- Render the home page's illustrative chart with Chart.js and the workspace's market charts
  with lightweight-charts: subdued grid, thin lines, a text summary for screen readers and a
  data-table view; every illustrative series carries a visible "Simulated" label.
- End the home page with a 50vh footer reveal carrying the brand mark, link columns, the
  CoinGecko credit, the devnet note and "Simulated results; no real funds".
- Meet `docs/ui-spec.md` for layout, states, keyboard access and `prefers-reduced-motion`.

**Must never** (invariants)
- MN-WEB-1: A visitor without an account never sees another user's runs, keys, strategies,
  scenarios or notifications.
- MN-WEB-2: A Cognis API key is never stored in `localStorage`, in the bundle or in source
  maps; it lives in memory for the session, with `sessionStorage` as the only persisted copy.
- MN-WEB-3: Illustrative chart data is never presented as live or realized P&L; it carries
  "Simulated" where the series is shown.
- MN-WEB-4: An unconfigured or offline sign-in provider never blocks reading a public page.
- MN-WEB-5: No OAuth client secret, server key or CoinGecko key is ever bundled into `web/`.

**Out of scope**
- Wallet signing of swaps, funds and on-chain trading.
- Teams and shared workspaces.
- Server-side rendering.

**Representation decisions**
- Amounts arrive as decimal strings of minor units and are formatted with `bigint`; floats
  are used only for chart plotting.
- The illustrative home-page series is a fixed, checked-in fixture, not a live feed.

**Confirmed by owner:** 2026-12-12 (requested browsing without auth, Privy email/X sign-in,
the logo's green accent, a 50vh footer, and toned-down Chart.js charts); 2026-12-13
(combine the public site with the workspace, keeping GitHub/Google/wallet sign-in in place of
Privy)
