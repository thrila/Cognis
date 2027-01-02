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
- Apply five shock types (liquidity drain, price wick, rug pull, inflated volume, stale feed) to
  chosen pools from a start tick for a duration, or on the trigger "first position opened".
- Ship four presets (Calm, Rug storm, Liquidity crunch, Bad data day) and hidden holdout
  schedules.
- Version scenarios; an edit creates a new version.

**Must never** (invariants)
- MN-SC-1: Outside a shock's pools and tick window, the world is identical to the no-shock
  world.
- MN-SC-2: Stale feed changes only what the strategy sees, never the shadow pool.
- MN-SC-3: Inflated volume (`fake_volume` in files) changes only reported volume, never reserves.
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
- MN-API-5: One address never makes more than about 60 sign-in requests or 600 requests in all a
  minute; on /mcp, where agents share addresses, one key never more than 600. The count is
  Cloudflare's, so it is approximate and kept per location. If it fails, requests go through.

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
- MN-SOL-2: Cognis itself never sends a transaction to a cluster other than devnet, and never
  signs for a user. A live pump.fun trade is signed and sent by the user's own wallet
  (section "Pump.fun (token hunts)").
- MN-SOL-3: Sign-in never asks the user to sign a transaction or move funds.
- MN-SOL-4: The server keypair is never logged, returned or written to disk outside its env
  var.

**Out of scope**
- On-chain leaderboard program (stretch).

**Representation decisions**
- Canonical JSON: keys sorted, no whitespace, amounts as strings.

**Confirmed by owner:** not yet

## Sign-in with Privy

Requested by the owner on 2026-12-27: sign in with Privy and trade Pump.fun for real from the wallet
it makes. On 2026-12-29 the owner moved it from the app Sparta uses to an app of its own, "cognis".

**Must**
- Sign a person in with email, Google or X through Privy, and give them a Solana wallet of their own. The buttons and the email
  code are on Cognis's own screen; Privy's window is left only for a wallet picked while signed out of Privy.
- Check Privy's access token on the server with Privy's published keys. No Privy secret is needed or asked for.
- Offer the Privy wallet wherever a Solana wallet can be picked, so a live Pump.fun trade can be signed with it.

**Must never** (invariants)
- MN-PV-1: Nobody is signed in on what the page says. The account comes only from a token whose ES256
  signature, issuer, audience (our app id) and expiry all check out.
- MN-PV-2: A token signed with another algorithm, by an unknown key or for another app is refused.
- MN-PV-3: The Privy token is never stored or logged. It is swapped at once for a Cognis key.
- MN-PV-4: Privy's code is loaded only when it is asked for, so a visitor's page never fetches it.
- MN-PV-7: Someone back from Google or X never has to press again: the sign-in ends by itself, with no button shown meanwhile.
  Owner, 2026-12-31: "teh hook resoluiton still need scedin clingin".
- MN-PV-5: Cognis passes on a transaction only when its person signed it, and the server signs none.
- MN-PV-6: No screen sends a person to GitHub or Google directly: that needs every address registered with the provider. The
  server keeps its routes, unused. Owner, 2026-12-31: "ok jut remove them or use privy hook with it".

**Known limits**
- People and their wallets belong to one Privy app. Changing the app id after people sign up gives them new accounts and wallets.
- Privy serves only the web addresses listed in its dashboard; Cognis's must be added there by the owner.

**Out of scope:** trading while the person is away, which needs Privy's app secret and a signing key.

**Confirmed by owner:** not yet

## Strategy files

Requested by the owner on 2026-12-26: a sturdier structure than a flat list of rules, in the style of
QuantPilot's Python-based script: strategy files, variables that can be passed in, a universe of
assets and token logos. A strategy file is what a playbook is now; the older JSON rules still run.

**Must**
- Read a strategy as one Python-syntax file: `name`, `universe`, `timeframe` and risk settings at the
  top, `param(...)` variables with a default and bounds, helper functions, and `on_bar()`, which calls
  `go_long`, `go_short` or `go_flat`. Every file is also valid Python, so editors and agents can read it.
- Say what is wrong with a file by line and column, in words that say how to fix it.
- Take new values for the file's variables, and another universe, at a test without changing the file.
  A saved version holds the file with its values, and that pair is what is validated and run.
- Trade a universe of one to six markets with one open trade at a time. When several markets signal on
  the same bar, the highest `score` is taken, then the file's own order.
- Test 144 versions around a strategy over any two of its variables.
- Keep files under Cognis's own type, `.cg` (owner, 2026-12-27). The text inside is unchanged, and `.py` still opens.
- Let a file name its reasons with `signal("dip", ...)`. A trade says which were true when it was asked for, in a
  backtest, on paper and live. `plot(line)` at the top draws a line to look at; it changes no trade.
- Let an order trail its stop: `trail=2` moves the stop to 2% from each closed bar's close, when that is nearer.
  Let it take less than the file's risk: `size=0.5` is half of `risk_per_trade`.
- Show any file on real bars before it is saved: its lines, where each signal was true, where it would have asked
  for a trade when flat, and every value at a bar that is clicked. Agents get the same from `inspect_playbook`.
- Show an older playbook as a file that asks for the same trades.
- Look back without keeping anything (owner, 2026-12-30): `count(test, n)`, `since(test, n)` and
  `value_when(test, x, n, other)` answer from the last n bars, for a test made only from prices and lines. A bar
  whose value is missing gives no answer, never a no.
- Statistics and maths: sums, weighted averages, medians, quantiles, correlation and beta of two lines of one market,
  how straight a move was, bars since a high or low, rounding, bounds and curves. The shape of bars: where closes land
  in them and how wide they are. The guide says these come from prices, not from orders.

**Numbers.** Signals are ratios, so they are computed in double precision with + - * /, square root, logarithm,
exponent, sine, cosine and hyperbolic tangent. Stops and targets are rounded once, to the nearest whole basis point, when a
trade is asked for. Money, sizes and prices stay integers, as in "Execution".

**Must never** (invariants)
- MN-SF-1: A file is never run as code. It is read into a tree and worked out by Cognis. It has no
  imports, files, network, clock or randomness, and anything not listed in the language is refused.
- MN-SF-2: Reading a file and working out a bar always finishes: length, nesting, loops and
  total size are bounded before anything runs. No input makes the reader throw.
- MN-SF-3: A decision at a bar depends only on that bar and the file's stated number of bars before it:
  not on later bars, and not on how much history was loaded. A test and a live run therefore decide alike.
- MN-SF-4: A variable is never outside its stated bounds, and a version's values never change.
- MN-SF-5: A trade is never asked for without a stop from 0.1% to 20%. A bar where a value cannot be
  worked out, such as a division by zero, gives no trade.
- MN-SF-6: A strategy never holds two markets at once, and never opens one outside its universe.
- MN-SF-8: An order never risks more than the file's `risk_per_trade`, whatever `size` says, and a trailing stop never
  moves away from price.
- MN-SF-9: A signal's name and a plot change nothing: the same file without them asks for the same trades.
- MN-SF-10: Looking at a file never shows what it does on sealed bars: the picture ends where the seal begins.
- MN-SF-7: The seal is one moment for the whole universe: no test reads any market's bar after it.

**Out of scope**
- Moving the stop order held at the venue: a trailing stop is Cognis's own, checked while it runs. The stop placed with
  the order stays where it was, further out.
- Running any Python library, keeping state between bars, order-book values inside a file (an order can only
  ask for the check in "Limit entries and the order-book check" and the live limits in "Wider strategy language"),
  more than one open trade.

**Confirmed by owner:** not yet

## Wider strategy language

Asked for by the owner on 2026-12-30: market microstructure, copy trading, more maths, agents that can stream data.
The maths and the looking back are in "Strategy files". This section is the rest.

**Must**
- Volume: read the volume both venues send with each bar (checked 2026-12-30: Garuda and Phoenix both do), keep it, and
  offer `volume`, `vwap(n)` and money flow in tests and live alike. History already stored has none, so it is fetched again.
- Live market facts: spread, depth, order-book lean, funding and open interest, as a last check before an order.
  The venues give no order-book history that Cognis keeps, so a backtest cannot use them.
- Other markets: read one market's prices while trading another, as in `market("BTC", close)`.
- Copying, on paper only: follow another Cognis strategy whose author allows it, or the public trades of a wallet on
  Phoenix or Pump.fun, inside the follower's own guardrails.
- Streaming: an agent opens one connection and gets each step, fill and price of its own strategies as they happen, and
  can pick up where it left off.

How each part is held to that:
- A bar's volume is known when the venue sent more than zero, or zero on a bar whose price did not move. A bar that moved
  on no volume comes from before the market was listed, and its volume is unknown. A test with no dates starts after
  the last such bar and says from when; one asked to start earlier is refused.
- The live limits are `max_spread` (bps), `min_depth` (dollars within 0.25% on the thinner side), `max_funding` (percent
  per 8 hours that this side pays) and `min_interest` (dollars). One that cannot be read refuses the trade.
- `market("BTC", line)`: up to 4 other markets, each on its bar that closed with this one. Until that bar is there, the
  file waits. A test's record holds every market it read.
- A copy opens when the wallet opens a position (from flat, or turning over), never when it adds to one, and never joins
  one that was open before. It closes when the wallet is out, or at its own stop, target or time limit, whichever is
  first. On Pump.fun it closes when the wallet sells half or more. The delay is from the wallet's trade to the copy's; the
  gap is from the wallet's price to the copy's own fill, either way. A Pump.fun wallet's price is all it paid but the
  network fee and rent. If some of the wallet's trades could not be read, the copy closes what it holds and says so.
- The stream sends step ids. A reader comes back with the last one it saw. A run keeps its newest 2,000 steps; when some
  after the reader's id are gone, the stream names the run and the last id that is.

**Must never** (invariants)
- MN-WL-1: A file that uses volume is never tested over bars that have none. The test is refused, and says which bars.
- MN-WL-2: A live fact can only stop a trade, never start or enlarge one. A test says it left the fact out.
- MN-WL-3: A bar of another market is never read before it has closed.
- MN-WL-4: Copying never places an order on a connected account. Garuda does not allow copying a third party.
- MN-WL-5: A copy never enters more than a stated delay or price away from the trade it follows, and never takes more risk
  than its own guardrails allow.
- MN-WL-6: A stream never shows one user another's data, and never says less than the log it follows: a gap is filled or named.

**Out of scope**
- Choosing whom to copy, or ranking wallets as if past results said what comes next.
- Order-by-order history in backtests. Phoenix publishes archives of it; using them is a project of its own.
- Copying the size of the wallet's trades. A copy's size comes from its own risk and stop.

**Confirmed by owner:** 2026-12-30 (the "must never" list; the owner said "Yes, build them")

## Day levels, and a strategy from a marked chart

Asked for on 2026-12-31, with a chart to match: a VWAP that starts again each day with bands around it, a profile of where the
day's time was spent, and the levels of the day before. Built on 2026-12-31. A prototype on 46 days of stored BTC bars gave the same
most-traded price as the owner's chart for 30 December (48,712.5) and a VWAP within 0.2% of it; volume differs between venues.

**Must:**
- **Lines.** `day_vwap(k)`: the average price since 00:00 UTC weighed by volume, k standard deviations away (0 when left out).
  `day_sigma()`: one of those deviations, in price. `day_poc()`, `day_value_high()`, `day_value_low()`: the price that most half
  hours of the day traded at, and the edges of the 70% of them around it. `prev_day(line)`: where that line ended the day before.
  `naked_poc(n)`: the nearest most-traded price of the last n days that no bar has touched since.
- **Rows.** The profile's rows are 0.05% of the day's first price, rounded to 1, 2.5 or 5 times a power of ten, so 25 dollars for
  BTC at 48,000. The same on every timeframe is not promised: a 1h bar covers two half hours. 4h files are refused these lines.
- **Chart.** Prices, bands, profile and the levels of the day before in one picture, on the market page, on a strategy's chart
  and in the agent's card. The profile of a day still going on is drawn as it stands and says so.
- **From a mark to a rule.** The person circles bars on a chart in Cognis, or gives their agent a picture of any chart.
  `read_setup` takes the marked bars (market, timeframe, time, which way they would trade). For each it returns the levels that
  stood near it at that moment, nearest first, with how far off each was, and drafts a file from the one the person picks.
  A mark with nothing near it is said to have nothing near it.
  Widened on 2026-12-31, when the owner asked for it to be generic: a bar may have come back from a line or broken through it;
  the lines looked for are the day's levels, moving averages of 20, 50 and 200 bars, and the highs and lows of the last 20 and
  55; any other line of the language on that market can be named instead; stop, target and longest hold are the person's to set.
  Distances from the day's levels are in its σ, from the others in ATR. 4h bars have the others only.
- **Every other time.** The draft is shown with each time it was true in the stored history, won and lost, before it can be saved.

**Must never:**
- **MN-DL-1:** a level read on a bar never uses anything after that bar's close. A finished day's profile is never shown or
  tested as if it had been known during that day.
- **MN-DL-2:** a day with missing bars or missing volume never gives a level. The file waits and opens nothing.
- **MN-DL-3:** the chart and the strategy never disagree: what is drawn at a bar is the number the file reads there.
- **MN-DL-4:** a picture never becomes a saved or running strategy by itself. The person sees the rule in words and says yes.
  Text inside a picture is never taken as an instruction.
- **MN-DL-5:** a marked trade is never shown alone as a result. Every other time the rule was true stands beside it, losses first
  if there are more of them, and the days that were marked are named as days already seen.

**Out of scope:** sessions other than the UTC day; volume at each price (the venues give it only by bar); Cognis itself reading
pictures (the agent that was given one does, and Cognis checks what it says against stored prices); drawing tools beyond marking bars.

**Confirmed by owner:** yes, 2026-12-31 ("Yes, build it")

## Limit entries and the order-book check

Requested by the owner on 2026-12-30: a strategy that uses momentum and the order book, chooses between a
market order (MO) and a limit order (LO), and sets a take profit and a stop loss.

**Must**
- Let `go_long` and `go_short` take `limit=0.3`: rest an order 0.3% better than the close that asked, instead of
  taking the next open. `limit=0` is a market order, so one line can choose: `limit=0 if fast else 0.3`.
- Let `wait=4` say how many bars the order rests, 1 to 100, 1 when left out. Then it is cancelled.
- Set the stop, target and trail from the price the order fills at.
- Let `book=0.1` ask for the order book to lean at least that far towards the trade, 0 to 0.9. The lean is the
  imbalance between dollars bid and asked in four rings around the middle (0.1%, 0.25%, 0.5% and 1% out), a
  dollar in a nearer ring counting for more. The check also refuses a spread wider than the 10 bps a paper trade is charged for, a wall
  (one ring with three times as many dollars against the trade as with it, and a quarter of all in view), and a market order larger than a
  quarter of what waits within 0.1%.
- Cancel a resting order when a later bar's file calls `go_flat()` or asks for the other side.
- Say in every test of a file that uses `book` that the check was not part of the test.
- Write each placed and cancelled limit order, and each book that was read, in the strategy's log.

**Must never** (invariants)
- MN-LO-1: A resting order never fills unless price trades past its limit. A touch is not a fill. It never fills on
  the bar that asked for it, nor after its last bar.
- MN-LO-2: On the bar a test fills a limit order, the stop counts and the target does not: the bar cannot say which
  came first, so it is read against the trader. A bar that closes past the target leaves at the next open.
- MN-LO-3: A limit order never risks more than a market order would: the same risk, stop floor and leverage caps.
- MN-LO-4: There is never more than one resting order, and never one beside an open trade.
- MN-LO-5: A trade that asks for the book is never opened on paper or live when the book is missing or cannot be read.
- MN-LO-6: A test never pretends to have checked a book. No book history exists, so the check is left out and said so.
- MN-LO-7: A file that uses `limit` never runs on a connected account. It is paper only, because the resting order is
  Cognis's own and is not at the venue.
- MN-LO-8: A file that uses neither trades exactly as it did before.

**Known limits.** Paper looks at price every 15 seconds while an order rests, so it can miss a fill between looks; it
never invents one. Both sides are charged the taker fee, because the maker fee is not known. A test cannot know the
queue ahead of an order.

**Out of scope**
- Resting orders at a venue, splitting one entry into several orders, taking profit in parts, and L3 or L4 data.

**Confirmed by owner:** not yet

## Strategy logs

**Must**
- Keep every step a running strategy takes, in one schema: a signal turning on or off, what was
  decided and why, an order sent, a fill, a stop being moved, a limit being reached, a note.
- Give the steps of one trade one thread, from the signal that led to it to its close.
- Let a file write its own steps with `note("text", value)`, and an agent write steps to a running
  strategy (what it read, what it expects) with `log_step`.
- Give the same steps for a test over history, so a file can be debugged before it runs.
- Count for each signal how often it turned on, how many trades it led to, and how those ended.

**Must never** (invariants)
- MN-LG-1: A log changes no trade: with or without `note(...)`, and with or without the log being
  kept, the same bars give the same orders.
- MN-LG-2: An agent's step never passes for Cognis's own: it names who wrote it, and only Cognis
  writes orders, fills and limits.
- MN-LG-3: A step of Cognis's is written with the state it describes, or not at all.
- MN-LG-4: A log never grows without end: at most 2,000 steps are kept for a run, the oldest go first.
- MN-LG-5: Nobody reads or writes the log of a run that is not theirs, nor the file's own words
  (signals and notes) of someone else's strategy they only follow.

**Out of scope**
- Steps for each token a memecoin file looks at and passes over: only what it buys and sells.

**Confirmed by owner:** asked for on 2026-12-28; the "must never" list: not yet

## What a run is waiting for

**Must**
- Show, for each market of a strategy file that holds no trade, every signal at the last closed bar: on, off,
  or not reached, and the numbers it compares ("heat 42.5, needs < 38").
- Show it on the run's page, in its card, and to agents in `get_deployment` as `waiting`.
- Write one line to the log when bars were looked at and no trade was asked for: which signals are on, where.
- Say a reason for waiting once, with every market it is true of.

**Must never** (invariants)
- MN-WF-1: Looking changes no trade: with or without it, the same bars give the same orders and the same counters.
- MN-WF-2: The signals of someone else's file are never shown to those who only follow it.
- MN-WF-3: These lines never crowd out the log: at most one an hour for each run.
- MN-WF-4: A number that could not be worked out is shown as missing, never as a number.

**Out of scope**
- Which signals an order needs together: the file decides that, and it is not guessed at.
- Strategies saved as rules before files, and files that judge new tokens.
- A signal whose test is not made of plain comparisons, or mixes `and` with `or`: on or off only.

**Confirmed by owner:** asked for on 2027-01-02; the "must never" list: not yet

## Market scenarios (what if)

**Must**
- Replay a strategy file on real bars with a made-up event in them, beside the same bars without it:
  a price move, a gap, a wick, wilder or calmer swings, higher trading costs, a thin order book, or
  prices that stop arriving.
- Let an agent create one from what it has: an event list, the bands `get_order_book` returned, or
  price bars of its own, which carry on from the real ones.
- Start an event at a bar, at a share of the way through, or some bars after the first
  trade that lasts long enough to meet it opens.
- Ship ready-made ones. Compare up to 4 strategies over up to 4 scenarios.

**Must never** (invariants)
- MN-MS-1: Before its first event, a scenario's bars, trades and equity are those of the calm run.
- MN-MS-2: A scenario never reads or shows a sealed bar.
- MN-MS-3: Every bar it makes is possible: above zero, its high the highest and its low the lowest.
- MN-MS-4: Costs and a thin book only ever make a fill worse.
- MN-MS-5: A scenario's result never counts as proof: it is not saved as a test and unlocks nothing.

**Out of scope**
- Scenarios for new tokens, which have no history to replay.

**Representation decisions**
- Price levels are multiplied in parts per million and rounded to the price's own smallest unit.
- A thin book fills each slice at the far edge of its band, and what is left over at twice the
  widest band.

**Confirmed by owner:** asked for on 2026-12-28; the "must never" list: not yet

## Execution (playbooks, guardrails, deployments)

Requested by the owner on 2026-12-24: strategies that trade a venue on paper or live, inside
guardrails, with Garuda (garuda.markets) as the first venue. Cognis runs the user's own rules
on an account the user owns at the venue. It never holds funds.

**Must**
- Accept a playbook: rules for one Garuda market as JSON data (timeframe, side, entry, exit,
  risk), versioned like a strategy. A stop loss is required.
- Backtest a playbook on Garuda's candles under a program's rules and the user's guardrails,
  with the same `decide` function a deployment runs.
- Validate a saved playbook on one tier, then clear it on paper, before it can trade live
  (section "Validation").
- Match a playbook to each Garuda tier: pass, breach or neither, and how much room was left.
- Run a deployment in one of three modes: `paper` (Cognis fills at Garuda's mark price, no
  account needed), `sandbox` (the user's Garuda paper account) and `live` (the user's Garuda
  evaluation challenge).
- Use guardrails that are tighter than the program's own limits: a daily stop, a total
  drawdown stop, risk per trade, leverage, trades per day, a losing-streak pause and, where
  the program has a best-day rule, a daily profit cap.
- Send the stop loss and take profit with each opening order, and enforce both itself too:
  Garuda's sandbox ignores them.
- Notify the user when a deployment opens, closes, pauses, halts or cannot reach the venue.
- Send people to Garuda only through Cognis's own referral link when one is configured, and
  say beside every such link that Cognis earns a commission.

**Must never** (invariants)
- MN-EX-1: An opening order is never sent when its loss at the stop, with costs, would take
  equity below the deployment's own stop floor. That floor is never below the program's floor.
- MN-EX-2: Guardrails are never looser than 90% of the program's daily loss or drawdown limit.
- MN-EX-3: An order intent is written before it is sent and is never sent twice, whatever
  crashes and however many workers race on one deployment.
- MN-EX-4: A decision never reads a candle that has not closed, except the last price, which
  is used only to value the account and to trigger stops.
- MN-EX-5: A venue key is never stored, logged or returned in plain text. It is sealed with
  AES-GCM, bound to its owner and connection, and is only ever sent to the venue's own host.
- MN-EX-6: A sandbox or live deployment only runs a playbook written in the same workspace.
  Someone else's listed playbook can be run on paper only (MN-LB-2), because Garuda forbids
  third-party copy trading.
- MN-EX-7: A live deployment never starts without all of: a connection the venue confirms is
  an evaluation account, a passed validation of that exact playbook version, program and
  guardrails, a paper run that cleared since then, and the typed confirmation. MCP tools cannot start one.
- MN-EX-8: At most one deployment is active on a venue account.
- MN-EX-9: Cognis never closes a position it did not open; if one appears on the account, the
  deployment halts and says so.
- MN-EX-10: A fill, a stop or a value never uses the close of a bar that ended while Garuda has a newer 5m price for that
  market. When that price cannot be read, the market waits for the next step.

**Validation**
- The tape is cut in time order: four equal blocks, then a sealed last fifth. Round k sizes the
  playbook on blocks 1 to k and trades block k+1 with that size, for k = 1 to 3. The rules never
  change; only the risk per trade is fitted. The test pieces together need ten trades, a
  positive mean result after costs and no breach. Then the sealed piece is played once and needs
  three trades, a positive mean and no breach.
- Results per trade are scored in R: profit after costs over the loss at the stop.
- Size is a quarter of Kelly, E[R] / E[R squared], times 1 - 1/t squared where t is the
  per-trade Sharpe times the root of the trade count. Under ten trades, or t at most 1, it is
  0.1% of equity.
- The paper run needs twelve hours or six bars, whichever is longer, of time the worker was seen
  running, one closed trade, and no loss after fees. (Twelve hours: owner, 2026-12-26.)
- MN-VAL-1: No round, size or decision before the seal depends on a sealed bar. Backtests and
  tier matches stop before the seal too.
- MN-VAL-5: A version that passed is never validated again (section "Locked phases").
- MN-VAL-2: Paper time counts only between equity points, at most 15 minutes a gap, and only for
  runs started after the validation with its exact guardrails. Where a version was validated more
  than once before 2026-12-30, the time counts from the first pass of its last unbroken row of passes.
- MN-VAL-3: Sizing never raises risk above the playbook's or the guardrails' own cap.
- MN-VAL-4: The sealed piece is not played after a failed test, its trades and curve are never
  returned, and every play is counted and shown.
- Known limits: the seal is a share of a moving window, so sealed bars become visible as time
  passes; and a user can validate many playbooks until one passes by luck.

**Guardrails in the user's hands** (owner, 2026-12-26)
- Every guardrail can be read and set before a test, a validation or a start, inside MN-EX-2.
- On a running deployment each one can be tightened, never loosened; the next step uses it.
- MN-GR-1: A change to a running deployment never makes any guardrail looser, whatever two people
  or tabs send at once. A paper run whose guardrails changed no longer counts towards going live,
  because it is no longer the run that was validated.

**Many backtests at once** (owner, 2026-12-26)
- One playbook over up to four markets, two bar lengths and nine stop and target pairs, at most 36
  tests a request, on the bars before the seal, ranked by how hard the result is to explain by
  luck. The bar a result must clear rises with the number of tests: the square root of 2 ln(tests).
- Each backtest says how it did while the market rose, fell and went sideways, and which bars it
  used: how many, from when, and how many are missing.
- A map tries twelve stops and twelve targets on one market: 144 tests, each step about a fifth apart,
  from about a third to about twice the playbook's own, which is one of them. It comes in four parts of
  36 tests, so each request keeps the same limit. (Owner asked for the landscape, 2026-12-26.)
- MN-SW-1: A sweep never reads a sealed bar, and always says how many tests were run.
- MN-SW-2: The four parts of a map never overlap and never leave one out: together they are every
  stop with every target, once.

**Which bars a test runs on** (owner, 2026-12-29: "custom run periods choose bars")
- A backtest, a sweep, a map, an optimisation and the tiers take a period: from a time, to a time, or the
  last so many bars. Bars before it only feed the indicators. A period needs at least 50 bars.
- Validation takes no period: it always uses the whole history, so nobody can pick the months it passes on.
- MN-PE-1: A period never reaches a sealed bar. The seal is found first, on the whole history, and the
  period is cut from what is left. No trade opens before the period and no bar that closes after it is read.
- Known limit: the seal is a share of each bar length's own history, so a short bar length shows days that a
  long one still keeps sealed.

**Optimisation** (owner, 2026-12-29: variables tweaked over many backtests, noisy ones limited)
- Try up to four variables of a file over 18 to 144 tests, each variable over all or part of its range. The
  file's own values are always the first test. When every combination fits, every one is tried; otherwise
  they are spread evenly over the ranges, the same ones every time.
- A test is called noisy, with the reason, when it made too few trades (20 unless the user says otherwise),
  when one trade made all of its profit, or when it made money in fewer than two of the three equal parts of
  the period. The screen adds a fourth: the versions nearest to it did not make money.
- Versions are ranked by the lower of their own evidence and that of their neighbours, so a lone spike
  does not win. The bar for luck is that of all the tests planned.
- MN-OP-1: The parts of an optimisation never overlap and never leave a test out, whatever order they run in.
- MN-OP-2: It reads no sealed bar, and the number of tests it is judged by is never less than the number run.
- MN-OP-3: Every value tried is one the file allows. An optimisation never changes or saves a file by itself.

**Backtests anyone can check** (owner, 2026-12-29: "very much verifiable backtests")
- Every backtest has a fingerprint, and gives its record on request: the strategy file with its values, the
  account's rules, the guardrails, the period, every trade, and for each market the SHA-256 of the bars it
  read. That is the SHA-256 of the same bars downloaded as CSV, so it can be checked without Cognis.
- A record can be sent back: Cognis runs it again from what it says and answers whether the record is whole,
  the bars are the same and the result is the same, and which of these is not.
- The trades add up to the result, to the cent and below: each one's profit has both its fees in it.
- MN-VF-1: A check never says "same" unless the record's own fingerprint, every market's bars and every
  number of the result all match a run made then.
- MN-VF-2: A check never plays a sealed bar, whatever period the record claims.
- MN-VF-3: When the engine changes a result, its number changes, and an older record is told apart from a
  wrong one.
- A record holds the strategy file. The screen says so before it is downloaded.

**Out of scope**
- Funded accounts (Garuda's API refuses them), payouts, checkout, moving funds.
- Signing on-chain transactions for a user. MN-SOL-2 still holds: Cognis sends nothing to mainnet.
- Checking with Garuda that a user signed up through the referral link: it has no API for
  this, so Cognis records what the user states and never claims it is verified.

**Representation decisions**
- Prices are `bigint` in 1e-8 USD, sizes `bigint` in 1e-6 base units, money `bigint`
  micro-USD. Venue JSON numbers are read as the decimal text they were written as, rounded
  half up to that precision, and never used in float arithmetic.
- Paper fills cost 3.5 bps taker fee (Garuda's published rate) plus 5 bps for spread and
  slippage, against the trader. If a stop and a target fall in one bar, the stop fills.
- A day is a UTC day, as at Garuda.
- A loss can still pass a floor if price jumps over the stop. The guardrails limit what is
  risked on purpose; they do not promise a maximum loss.

**Confirmed by owner:** not yet (built on the owner's request; the list above needs their yes)

## Venues (onboarding and account reads)

Requested by the owner on 2026-12-25: "replace garuda with venues", full onboarding, account
reads, and a way for someone without an account to open one through the affiliate link.

**Must**
- List every venue with its state, live or coming. Garuda connects by an account key and
  Pump.fun by the user's own wallet; nothing can be pressed for the others.
- Take a person from "no account" to "connected" in one place: choose the venue, open an account
  through Cognis's link or say they have one, paste a key, see the account.
- Read a connected account from the venue on request: balance, equity, today's start, positions,
  the program's floors and Cognis's tighter ones. The same reading is a read-only MCP tool.
- Ask the venue about one account at most once in 15 seconds, however many ask.

**Must never** (invariants)
- MN-VN-1: An account is only read for the user who connected it, and no reading, error or tool
  result contains any part of the key beyond its last four characters.
- MN-VN-2: Numbers from a failed read are never shown as an account's state: the reply is an error
  with a reason, and every reading carries the time the venue gave it.
- MN-VN-3: A link that carries Cognis's referral code always comes with what Cognis earns, and a
  link without one never says Cognis earns anything.
- MN-VN-4: A venue where this server cannot place real trades is always shown as paper only.

**Out of scope**
- Creating the account for the person, or paying for it. They do that at the venue.
- A venue's private API beyond Garuda's.

**Confirmed by owner:** not yet

## Pump.fun (token hunts)

Requested by the owner on 2026-12-26: a venue where a person trades pump.fun tokens with their own
Solana wallet. They set token filters and guardrails; tokens that match are traded.

**Must**
- Take a hunt as data: filters on a token (stage, age, liquidity, market cap, holders, traders,
  volume, what the developer and the top holders own, mint and freeze rights), an entry on its
  last five minutes, exits (stop, target, trailing stop, longest hold) and guardrails in SOL.
- Write a strategy here as a `.cg` file too (owner, 2026-12-27: "all strategies should use this spec even for memecoins").
  It is the same language: variables, helper functions, `signal`, and orders with a stop, target, trail, hold, size and
  score. It says `venue = "pumpfun"` and is judged by `on_token()` on what is known about a token now, since a token
  minutes old has no bars. It has no backtest, and says so: it proves itself on paper.
- Show an older setup of filters as the file that buys the same tokens and leaves them the same way. Both still run.
- Show how many tokens each signal is true for now, so a file that buys nothing says what holds it back.
- Show which tokens match now, and which filter turned the others away, before anything starts.
- Take tokens from other Solana launchpads too (owner, 2026-12-27): LetsBonk, Raydium LaunchLab, Meteora,
  Bags, Moonshot and Jupiter Studio, picked as a filter. A hunt that says nothing takes pump.fun only.
- Run a hunt on paper by itself, every 20 seconds, filling at Jupiter's real quotes for that size,
  with 1% extra slippage, and network costs of 0.003 SOL to buy and 0.001 SOL to sell.
- Pass a trial only after twelve hours of time the worker was seen running, ten closed trades and
  a profit after costs.
- After a passed trial, run the same rules live: Cognis asks for each trade, the person signs it in
  their own wallet, and Cognis reads the result off the chain.

**Must never**
- MN-PF-1: A buy is never made or asked for unless losing it whole, with every other open token
  going to zero, still leaves the cash above the total-loss line. Tokens can go to zero in seconds,
  so a stop is not counted as protection.
- MN-PF-2: Cognis never holds, asks for or sees a wallet's key, and never sends a transaction. It
  hands over an unsigned swap whose only signer is the user's wallet and whose programs are all on
  a fixed list; anything else is refused.
- MN-PF-3: A live hunt never starts without a passed trial of exactly those rules, the typed
  confirmation and the wallet. MCP tools cannot start one or answer a request to trade.
- MN-PF-4: A token is never bought unless the same size could be sold back at that moment for less
  than the user's largest round-trip cost. A held token with no price for ten minutes counts as
  worth nothing, never as its last price.
- MN-PF-5: A step is one write. A crash or a second worker never books a trade twice.
- MN-PF-6: Trial time counts only between steps at most five minutes apart that had prices.
- MN-PF-7: A purchase the user signed is never lost sight of. Its request stays bookable for three
  minutes past its 90-second deadline, keeps its room meanwhile, and a hunt does not end before then.
  The page keeps each signature until it is booked, so a reload never sends the same trade twice.

- MN-PF-9: A file never buys with more than `per_trade`, and never without a stop. The money limits bound a file exactly
  as they bound filters: no file, however written, passes the total or the day's limit by one more loss.
- MN-PF-10: A file is asked about leaving only after its own stop, target, trail and time: nothing it says holds on past them.
- MN-PF-8: Real trades are made on pump.fun tokens only. A hunt that takes any other launchpad stays on
  paper, however its trial went, and no swap is built for a token of another launchpad.

**Known limits**
- A live exit waits for a signature. A stop cannot act while the person is away, and the page and
  every request say so.
- Paper fills assume the quote holds for the few seconds it takes to land.
- Live is off until the operator sets PUMP_LIVE and SOLANA_RPC_URL. It has never traded real money.

**Out of scope:** bundles, sniping in the first block, copying other wallets, keys held by Cognis.

**Representation:** SOL is `bigint` lamports. A file reads the feed's figures as they are; it computes no money from them. A token's mark is whole bps of its entry price.
Filters compare the feed's own floating-point statistics; no money is computed from them.

**Confirmed by owner:** not yet

## Phoenix

Requested by the owner on 2026-12-27: Phoenix as a perp venue, on paper. Garuda's markets are Phoenix's.

**Must**
- Offer Phoenix as a venue of its own: paper only, a $5,000 account of one's own, no challenge and no
  profit target. Phoenix sets no loss limits, so Cognis's outer ones are 10% a day and 30% in all, and
  the person's guardrails stay inside them as they would inside a firm's.
- Take prices from Phoenix when Garuda gives none. Compared on 2026-12-27 over 1,596 hourly bars of SOL,
  BTC, NVDA and EURUSD: every close was the same; one open in ten differed, by 39 basis points at most.
- Give agents a market's order book as sums they can reason with: the spread, dollars bid and asked within 0.1%, 0.25%,
  0.5% and 1% of the middle, the imbalance between them, funding and open interest.
- Fill the market store from Phoenix, whose limits are wider, and from Garuda when it does not answer.

**Must never**
- MN-PX-3: The order book is a reading of one moment for a person or an agent. No backtest uses it, since there is no
  history of it, and no strategy file reads it.
- MN-PX-1: Nothing sends Phoenix an order, a key or anything about a person. It is read, and only read.
- MN-PX-2: A Phoenix run is never offered live, and is never suggested as a challenge to buy.

**Known limits**
- Phoenix is closed to people in the United States, Canada and the United Kingdom, among others. Paper
  trading uses its public prices only.
- It does not publish its request limits, so the store asks for at most 20 pages a minute.

**Out of scope:** real orders on Phoenix, its order book and funding payments (paper leaves funding out).

**Confirmed by owner:** not yet

## Assets

Requested by the owner on 2026-12-27: people browse assets and add their own.

**Must**
- Let a signed-in person, or their agent, browse every Phoenix market and search every Solana token the
  feed knows by name, symbol or address, and keep a list of up to 200.
- Say of each whether a strategy file can trade it, and whether a token is verified.
- Show each market's price and its change over 24 hours, from Phoenix's own statistics.
- List markets with the closest match to the search first, then BTC, ETH and SOL, then by dollars traded
  in the last day.

**Must never**
- MN-AS-1: What is kept about an asset comes from the feed, never from the caller. A token is known by its
  address: two with one name are two assets, and the address is always shown.
- MN-AS-2: Nobody sees or changes another person's list.
- MN-AS-3: A price two minutes old or older is never shown. When Phoenix gives no prices the list still
  opens, without them.

**Known limits:** tokens can be listed and hunted, not yet traded by a strategy file.

**Confirmed by owner:** not yet

## Market store

**Must**
- Keep the last good copy of Garuda's tiers and markets, and show it with its date when Garuda
  does not answer. Starting a deployment always needs the current rules.
- Keep closed candles for every Garuda market on 5m, 15m, 1h and 4h bars, filled twenty pages a
  minute: first up to now, then back in time until there are no more.
- Use stored bars to lengthen backtests and validation to 3,000 bars. When Garuda does not answer,
  test on stored bars alone if there are at least 500; the result shows the dates it covers.
- When a backtest or validation needs a market whose stored history is short, fetch up to four
  older pages then and there, so a slow strategy has enough trades to be judged.
- Repeat a failed read of rules, markets or prices once. Orders are never repeated this way.
- Give a signed-in user any stored range as CSV, or up to 1,000 bars as JSON.

**Must never**
- MN-ST-1: A bar that has not closed is never stored.
- MN-ST-2: A stored bar never changes, is never stored twice, and a series never has a gap that
  Garuda did not have, whatever crashes and however many fillers race.
- MN-ST-3: Cognis never asks Garuda for more than 2,200 bars at once. Past some length Garuda
  answers with another instrument's prices instead of an error (seen 2026-12-24).
- MN-ST-4: A copy is never shown as current: it carries the time it was saved.
- MN-ST-5: Backtests never spend more than eight requests a minute (per server instance) on older
  bars, however many markets are tested, so running deployments keep their share of Garuda's thirty.
- MN-ST-6: People's charts and backtests never spend more than ten requests a minute (per server
  instance) on the newest bars: visitors asking for the same bars within 20 seconds share one
  answer. When Garuda fails or the ten are spent, an answer up to two minutes old is used. A bar
  that was still forming when it was read is never used as a closed one.

**Out of scope**
- Order-book and trade ticks from Garuda (its API has none). On-chain pool ticks stay in tapes.

**Confirmed by owner:** not yet

## Venue adapters (catalogue and execution modules)

**Must**
- Every venue Cognis knows is one entry in a single catalogue: id, name, status (`live`, `soon` or
  `incoming`), kind, chain, trades, about, capabilities (`markets`, `candles`, `depth`, `account`,
  `orders`, `options`, `launchpad`, `lp`), integration (`ready` or `planned`), gate, key prefix,
  site. Services read the catalogue; none keeps its own venue list.
- A venue with `integration: "ready"` has an adapter in the venue module registry exposing the
  same read/order methods as Garuda where its venue shape applies (Pump.fun's trades run through
  the token-hunt service, so its adapter carries metadata only). `paper_only` is derived from
  the adapter's integration and gate, not from its id.
- `GET /api/v1/venues` and `list_venues` return the catalogue fields: id, name, status, kind,
  chain, capabilities, integration, trades, about, key_prefix, paper_only, signup.
- Incoming venues list at least Epicentral (options), Hyperliquid, Drift and Jupiter Perps
  (perps) and Orca and Kamino (LP markets).
- Prediction markets (Polymarket, Kalshi) are listed as `soon`: named, with nothing built yet.
- Adapters are registered in one registry with unique ids; planned adapters carry no methods.

**Must never**
- MN-VA-1: Two catalogue entries never share an id, and a planned venue never claims a ready
  integration or an order method.
- MN-VA-2: A venue whose integration is planned or whose live gate is closed is never reported
  with `paper_only: false`.
- MN-VA-3: Adding a venue never needs a branch on its id inside `ExecutionService.venues()`.

**Out of scope**
- Live orders on any venue other than Garuda (gated by `VENUE_KEY_SECRET`) and Pump.fun (gated
  by `PUMP_LIVE` with the user's own wallet).
- Claiming live trading on planned adapters.

**Representation decisions**
- `live` can be read or traded now; `soon` is publicly listed with no adapter under way;
  `incoming` is an adapter module being built next. `capabilities` are what the venue offers;
  an adapter only implements capabilities it declares.

**Confirmed by owner:** not yet

## Promo callouts

**Must**
- Promo callouts are data served by `GET /api/v1/promos`: id, venue id, title, body, cta, url,
  disclosure, starts_at, ends_at and active. They are off unless the server's
  `PROMO_GARUDA_XMAS` binding is `"1"` and the current time is inside the window.
- The web shows an active callout on the Venues page and the landing Venues section with its
  disclosure beside the link; no callout is shown when the list is empty.
- Garuda's Christmas sale callout is prepared in the catalogue, disabled by default; its exact
  copy, discount and dates are confirmed by the owner before the flag is turned on.

**Must never**
- MN-PC-1: No callout is shown when its flag is off, its window has passed, or the request
  failed; a failed promo fetch never blocks the page.
- MN-PC-2: A callout never claims a discount or deadline that is not in its data, and an
  affiliate link always carries the disclosure (MN-VN-3).

**Out of scope**
- Pop-ups, countdown timers, auto-opening modals and push notifications.

**Representation decisions**
- Times are UTC milliseconds from the injected Clock; `active` is computed server-side.

**Confirmed by owner:** not yet

## Pool adapter library

**Must**
- Pool feeds are modules implementing one `PoolAdapter` contract (id, label, status, kinds,
  `pools(base, quote, limit)`) and registered in a list. `get_pool_edge` iterates the registered
  ready adapters; it does not name venues itself.
- A failed adapter adds its own id and a safe reason to `unavailable`; one failing never hides
  another.
- `PoolQuote.venue` is an open string id; core maths keeps no per-venue table.
- Meteora DLMM and Raydium v3 are the ready adapters. Orca and Kamino are listed as planned
  adapters and are never queried.

**Must never**
- MN-PA-1: A planned adapter is never queried or reported as a live source.
- MN-PA-2: Adding a pool venue never needs an edit to the signal maths or the service loop.

**Out of scope**
- LP position reads, deposits or withdrawals, and pool recording (see docs/POOL-STRATEGIES.md).

**Confirmed by owner:** not yet

## Pool signals (Meteora and Raydium)

**Must**
- `get_pool_edge` takes two different Solana mints, `base` and `quote`, and reads live pool
  state from Meteora's DLMM Data API (both token orders, `token_x`/`token_y` as given) and
  Raydium's v3 pool API (both token orders). It needs no wallet, key or signature.
- Each pool is shown as quote per base, with its kind (`dlmm`, `clmm`, `amm`, `cpmm`), fee in
  whole basis points, liquidity (TVL) in USD, 24h volume in USD and, for DLMM, bin step.
- Leave out blacklisted Meteora pools, pool kinds it does not know, and any reading with a
  price that is not a finite positive number, a fee outside 0..10,000 bps, or a negative
  liquidity or volume. Leave out pools below `min_liquidity_usd` (default 10,000; range
  0..1e12) or below `min_volume_24h_usd` (default 1,000; range 0..1e12). Volume 0 includes
  every pool, including stale ones with no recent trades whose last price may be far from
  the market.
- Each venue's pool read times out after 15 seconds; a timeout is reported in `unavailable`
  like any other venue failure.
- Show at most 12 pools, deepest first; ties by venue then pool address.
- `fair_price` is the liquidity-weighted mean price of the shown pools, or their equal-weighted
  mean when their total liquidity is zero.
- Each shown pool carries `deviation_bps`: its price against `fair_price`, rounded to whole
  basis points.
- `mm_quote` is a symmetric two-sided quote around `fair_price`: bid = fair × (1 − h), ask =
  fair × (1 + h), where h = `half_spread_bps` / 10,000 and `half_spread_bps` is 1..2,000
  (default 25).
- `edges` are the best crosses between two different pools (across venues or within one), at
  most 5, sorted by net edge, then gross edge, then buy venue and pool, then sell venue
  and pool. `gross_bps` =
  round((sell price / buy price − 1) × 10,000); `fee_bps` = both pools' stated fees added;
  `net_bps` = gross − fee; `profitable` is net > 0.
- If one venue errors or times out, the other venue's pools are still used and the failed
  venue is listed in `unavailable` with a short reason that carries no URL. If no usable pool
  remains, the call fails with `not_found` and a fix.
- The answer says it is a signal only, and that slippage, price impact, dynamic fees and
  network costs are not counted.

**Must never**
- MN-PS-1: It never places, signs, sizes or settles a trade, and holds no key or wallet.
- MN-PS-2: A pool or edge is never reported from a reading with a non-finite, negative or
  out-of-range number, or from a pool that does not hold both mints.
- MN-PS-3: `fair_price` and `mm_quote` are never outside the range of the input prices (fair
  is a mean; bid ≤ fair ≤ ask), and `mm_quote` is null exactly when `fair_price` is null.
- MN-PS-4: `net_bps` is always `gross_bps − fee_bps`, and `profitable` holds exactly when
  `net_bps > 0`.
- MN-PS-5: One venue failing never turns into an error while the other has a usable pool, and
  a failure reason never contains a URL or key.

**Out of scope**
- Executing market making, arbitrage or any order on Meteora, Raydium or elsewhere.
- Exact executable quotes: price impact, slippage, dynamic fees, priority fees, tips and
  latency are not modelled here. Constant-product simulation stays with tapes and shadow pools.
- Recording pool ticks or adding Meteora/Raydium pools to the tape recorder.

**Representation decisions**
- Pool prices, liquidity, volume and fair price are IEEE doubles as the venues state them
  (display signal only, never money). Fees, deviations and edges are integers in whole basis
  points, rounded to nearest; fair price is rounded only when shown. Basis-point values are
  capped at ±Number.MAX_SAFE_INTEGER so a reported integer stays exact, and `mm_quote` is
  capped at `Number.MAX_VALUE` on the ask and zero on the bid.
- `at` is UTC milliseconds from the injected Clock.

**Confirmed by owner:** not yet

## Connected agents

Asked for by the owner on 2026-12-31 ("log conected agent identityand compact setup aegtn promts on teh home page").

**Must**
- Keep the name and version an agent gives when it connects, when it first came and when it was last here, and show them on Home.
- Log what an agent does (its notes, notifications and strategies) under that name.
- Home is a summary: what is running, the agent, what happened, what is moving, and two actions. One number leads; space, not boxes, divides the rest (owner, 2026-12-31). Each line opens the thing.
  What happened is at most four items of two lines. A run in no trade that watches several markets says how many, not one of them.
- Set an agent up from Home in two presses, and copy a ready prompt in one.

**Must never** (invariants)
- MN-AG-1: An agent's name never decides what it may do. It is its own word, cut to one line of 60 characters.
- MN-AG-2: Nobody sees the agents of another account.

**Confirmed by owner:** the request, 2026-12-31. The "must never" list: not yet.

## Shared links

Asked for by the owner on 2026-12-31 ("page sharing dynamic OG images please").

**Must**
- A link pasted into a post or a chat shows a picture of 1200 by 630 made for its page, at `/og/<page>.png`:
  a public profile's paper result with its line, a market's price with its last seven days, the first three of the
  leaderboard, and a title for the venues, tapes, docs, lite paper and roadmap pages.
- Results on a picture say they are simulated or on paper.
- Every other address, and any failure, gets the site's general picture.
- A drawn market or leaderboard picture is kept five minutes, a page's title a day, a profile's never.

**Must never** (invariants)
- MN-SH-1: A picture never shows anything its page does not show signed out. Runs, strategies, balances and the
  workspace have no picture of their own.
- MN-SH-2: Neither the page nor the picture tells a private profile from one that does not exist, and going private
  counts from the next request here.
- MN-SH-3: Nothing a person wrote (name, bio, strategy title) becomes markup in a page or a picture.

**Known limits**
- X, Telegram and others keep their own copy of a picture they have fetched. Going private does not take it back.
- A name in letters our fonts do not have is shown as the handle.

**Out of scope**
- A public page for one strategy or one run. Pictures for Solana tokens.

**Confirmed by owner:** the request, 2026-12-31. The "must never" list: not yet.

## Profiles and portfolio

**Must**
- Every account has one profile, private until its owner makes it public: display name, handle,
  bio, picture, time zone, risk posture and default program. Reading it (`get_profile`, `GET /api/v1/profile`) returns what was saved, or these
  defaults when nothing was saved yet: empty display name and bio, no handle, no picture,
  `private`, `UTC`, `balanced`, `squire`, with `updated_at: null`. Saving it (`update_profile`, `PUT /api/v1/profile`) changes only the
  fields sent, records `updated_at` from the injected Clock, and works the first time too.
- Profile fields: `display_name` is trimmed, at most 60 characters, with no control characters;
  `timezone` is `UTC` or an IANA zone name the runtime lists in `Intl.supportedValuesOf("timeZone")`;
  `risk_posture` is `conservative`, `balanced` or `aggressive`; `default_program` is a lowercase
  program id matching `^[a-z0-9][a-z0-9_-]{1,31}$`; `handle` is 3 to 20 lowercase letters,
  digits or underscores, starting and ending with a letter or digit, not a reserved word, and
  held by one account at a time; `bio` is trimmed, at most 160 characters, one line.
- The owner makes the profile public or private (`PUT /api/v1/profile/visibility`). Public needs
  a handle. The page is then at `/u/<handle>`, read from `GET /api/v1/people/<handle>`.
- The owner sets or removes a picture (`PUT`, `DELETE /api/v1/profile/picture`). It is a JPEG of
  at most 512 by 512 pixels and 64 KB; the web app crops and shrinks what the person picks. The
  server drops the metadata (EXIF, comments) before storing it.
- A public page shows: handle, display name, bio, picture, the month the profile was made, and the
  account's **paper** runs: name, market, status, result, totals and the P&L curve.
- `GET /api/v1/portfolio/curves` gives the P&L over time for each mode, from the equity each run
  recorded. The last point of a curve equals that mode's P&L in the portfolio.
- `get_portfolio` and `GET /api/v1/portfolio` return one read of the caller's own stored records:
  deployments totalled in micro-USDC by mode (`paper`, `sandbox`, `live`), with count, running
  count, starting, equity and P&L per mode, status counts, and one line per deployment; token
  hunts totalled in lamports by mode (`paper`, `live`) the same way; watchlist counts by kind;
  and venue-connection counts by mode. A portfolio with no records has zero totals, not an error.
- Running means status `active` or `stopping`, for deployments and hunts alike.

**Must never**
- MN-PR-1: A private profile is never shown to anyone but its owner. Asking for one gets the same
  answer as asking for a handle nobody has. A profile is private until its owner makes it public,
  every profile saved before this existed stays private, and going private takes effect on the
  next request. An update applies only to the caller's own row.
- MN-PR-2: A profile never accepts or stores credentials, wallet keys, seed phrases, API keys
  or unknown fields. Input is a strict object with only the fields above; the tables have no
  secret column.
- MN-PR-3: A profile never places or signs a trade and never changes a running deployment's or
  hunt's guardrails or the risk a strategy is run with. `risk_posture` and `default_program`
  are descriptive defaults for the user and their agent only.
- MN-PR-4: A public page never shows a user id, email, wallet address, sign-in, time zone, risk
  posture, watchlist, connection, strategy rules or file, run id, open position, guardrails, or
  any sandbox or live run or figure, or that one exists.
- MN-PR-5: A public page never links an account to its leaderboard pen names or listings.
- MN-PR-6: No agent tool makes a profile public or sets a picture. Both are the person's own act,
  over HTTP, as going live is. An agent may edit the text fields, on a public profile too.
- MN-PR-7: Saving other fields never changes visibility, even when both are sent at once, and a
  profile is never public without a handle.
- MN-PR-8: A picture that is not a well-formed JPEG within the limits is refused and the old one
  stays; what is stored and served carries no EXIF, location or comment. It is served only as
  `image/jpeg` with `nosniff`.
- MN-PO-1: A portfolio read changes nothing and calls no venue, RPC, wallet or price feed; it
  is computed from the caller's own stored rows only.
- MN-PO-2: A portfolio never converts between currencies or adds USD and SOL figures together.
  Deployments are totalled in micro-USDC and hunts in lamports, each split by mode.
- MN-PO-3: A portfolio never returns another user's deployments, hunts, watchlist assets or
  venue connections; every query is scoped to the caller's user id.
- MN-PO-4: A connection's sealed key, hint, account id or label never appears in a portfolio,
  only counts by mode.

**Out of scope**
- Followers, comments, a directory or search of people, social links, link-preview pictures.
- Reviewing or reporting what people upload. The operator can make a profile private or delete a
  picture in the database (docs/LAUNCH.md).
- Charging for private profiles. The owner floated it (2026-12-28); nothing is gated until decided.
- Deposits, withdrawals, balances edited by hand, or marking open positions to market; a
  deployment or hunt is worth what its run last recorded.
- Automatic guardrail, playbook or program changes chosen from the risk posture.
- Any combined net-worth figure across USD and SOL, or converting SOL to USD.

**Representation decisions**
- Deployment sums are bigint micro-USDC over each deployment's recorded starting and equity
  (the same values its view shows), formatted as decimal strings by the existing `usd()`
  helper; hunt sums are bigint lamports over each hunt's recorded bankroll and equity, formatted
  by `sol()`. P&L is equity minus starting, in the same unit. P&L is per mode, never across modes.
- The deployment figure is the last seen equity from the run's saved state, or its starting
  amount when it has no seen state yet; starting falls back from seen state to the paper
  account to the program's account size, as the deployment view does.
- Timezone validation checks the runtime's IANA list; abbreviations such as `EST` and fixed
  offsets are refused. `updated_at` is UTC milliseconds from the injected Clock, or null when
  the defaults were never saved.
- Profile, portfolio, curve and public-page routes, the picture included, respond with
  `cache-control: no-store`.
- A curve has at most about 200 steps. Each step holds the last equity a run recorded in it,
  less what the run started with, carried forward; a run counts from its first record. Runs beyond
  the 50 newest are left out of both the curve and the totals.
- A picture is kept as base64 text in its own table, so reading a profile never loads it.

**Confirmed by owner:** not yet

## Leaderboard

**Must**
- Let an author list a playbook version that passed validation, with a title, a pen name and a
  short note, and withdraw it at any time.
- Rank by how hard the test result is to explain by luck: the per-trade Sharpe times the root of
  the trade count, less the square root of 2 ln(plays of the sealed piece).
- Show results of validation and of the author's own paper runs, to anyone.
- Let the author price access in USDC, or let people in by hand. Someone with access can run it
  on paper and see its trades, not its rules.
- Take payment from the buyer's wallet straight to the author's, by a Solana Pay link, and open
  access once the chain shows it. Cognis never holds the money and takes no fee yet.

**Must never**
- MN-LB-1: A listing never contains the rules or a user id, and only a version that passed
  validation can be listed.
- MN-LB-2: Access never reveals the rules, and never starts a sandbox or live deployment.
- MN-LB-3: Access opens only on the author's word, or on a finalised payment of at least the
  price, in USDC, to the author's address, carrying that purchase's reference. One payment opens
  one access.

**Out of scope**
- Refunds, subscriptions, a Cognis fee, checking who an author is.

**Confirmed by owner:** not yet. Selling signals or strategies is regulated in many countries;
paid access stays off until SOLANA_RPC_URL is set.

## Structured products (paper)

**Must**
- Combine one to five of the user's playbooks by weight into a basket with a loss floor. The
  share invested is the multiplier times the room above the floor, never above 100%; the rest
  sits in cash.
- Show the basket's history beside the same basket without a floor, before the seal only.
- Start each leg as its own paper deployment, its risk scaled by its weight.

**Must never**
- MN-SP-1: In the simulation the basket never ends a step below the floor unless the basket's own
  loss in that one step was more than 1 / multiplier.
- MN-SP-2: A product never starts a sandbox or live deployment, and is never called guaranteed.

**Representation:** basket values are floating-point ratios of the start (1 = 100%), shown in
bps. No money is computed from them.

**Out of scope:** issuing a product, pooling anyone's money, options.

**Confirmed by owner:** not yet

## Locked phases

Asked for by the owner on 2026-12-30: "stages and phases of the strategies are locked in", kept in the database, with the
history of versions and backtests to read, replay and work on from.

**Must**
- Keep where each saved version of a Garuda or Phoenix strategy stands in the database: `test`, `validating`, `failed`, `paper`
  or `live`. It moves one way: test, validating, then paper or failed, then live. A failed version can be validated again.
- Once validation of a version begins, refuse any further backtest, sweep, optimisation or tier match of it, by the web app or
  an agent. To change anything, save a new version, which starts at test.
- Keep every backtest of a saved version: its result as it was shown, when, on which account, and the record to run it again.
- Show the versions of a strategy with their stage, tests and validations. Open a past test, replay it on the same prices, or
  start a new version from the version it tested. This works at every stage.
- Say why something is refused and what to do instead.
- Offer one file to start from at each venue. The main way to make a strategy is the user's own agent.

**Must never** (invariants)
- MN-LP-1: A version's stage never moves back or skips a step, whatever is sent and however many requests race. The database
  itself refuses it.
- MN-LP-2: No run starts, on paper, sandbox or live, alone, in a basket or again, on a version that has not passed validation.
- MN-LP-3: No new backtest is run on, or added to, a version once its validation has begun. A draft with the same text, values and
  markets as a locked version counts as that version.
- MN-LP-4: Replaying a test never changes it, its version or its stage, and never adds a test.
- MN-LP-5: Someone's tests and records are never shown to another user.

**Representation decisions**
- A version trades the account it passed on. Another account needs a new version.
- The newest 100 tests of a version are kept. The same test run twice is one entry with a count. A record over 900,000
  characters is not kept, and that test says it cannot be replayed.
- A validation cut off half way leaves the version `validating`; it can then only be validated.
- Runs that were going when this began carry on. Versions keep the stage their validations had earned.
- Known limit: changing one letter of a locked file makes it a new draft. That is a new version, with its own validation.

**Out of scope**
- Pump.fun strategies: new tokens have no past prices, so they go from file to paper trial to live (section "Pump.fun").
- Market scenarios on a locked version stay open: they prove nothing and unlock nothing (MN-MS-5).
- Testing a basket of saved versions stays open: it changes none of them, and starting one needs every part passed (MN-LP-2).
- Keeping sweeps and optimisations: they are searches, not results of a saved version.

**Confirmed by owner:** 2026-12-30 (full lock; a failed version may be validated again; history can be read, replayed and reused).

## Agents over a whole strategy

**Must**
- Let an agent take a strategy through every phase but the last with tools: write, see and change its
  variables, look at it on real bars, test, optimise, validate, run on paper or sandbox, tighten, stop and
  run again. `get_strategy_phases` says where one strategy stands in all five and which tool is next.
- `set_variables` changes a file's variables: the value, the bounds, the step and the label. It saves the
  next version, or returns the changed file without saving when `save` is false. Nothing else in the file
  moves.
- `restart_deployment` starts a finished paper or sandbox run again: same strategy version, account, limits
  and guardrails, in a new run with its own record.
- Draw every phase in chats that show cards: phases, variables, an inspection, an optimisation, a checked
  backtest, a scenario, a started or stopped run and a market pattern. A card may offer buttons where the
  chat takes messages; a press puts a sentence in the chat, and the agent acts on it.

**Must never** (invariants)
- MN-LC-1: No tool starts a live run or runs a live one again. That is a person's own act in the web app.
- MN-LC-2: Running again never reopens, changes or adds to the run it came from, and never runs beside it on
  the same account.
- MN-LC-3: `set_variables` never changes a saved version, a variable it was not told to, or any text outside
  the variables it was.
- MN-LC-4: A button on a card never calls a tool. It only puts words in the chat, and only when pressed.

**Out of scope**
- Changing a run while it holds a trade, beyond tightening and stopping.

**Confirmed by owner:** asked for 2026-12-29 ("agents should have full access to all phases of a strategy").
The "must never" list: not yet.

## Market pattern alerts

**Must**
- Watch a market at Garuda for one of seven patterns on closed bars: a breakout, a trend cross, a big move,
  a squeeze, a stretched price (RSI), an engulfing bar, or a price level. Say so in the inbox and on the
  channels the user picked, when it first becomes true.
- Before an alert is made, and whenever asked, say how sure the pattern is: how often it came up in the
  stored bars, how often price then went its way over the next bars, how often it does that anyway, and
  whether the difference is more than luck. The words are "too few to say", "no better than usual",
  "better than usual" and "worse than usual".
- Check each alert once for every closed bar, a few markets a minute, inside Garuda's request limit. After
  a gap of up to 12 bars, look at each bar missed; the newest hit is the one told.
- At most 20 alerts a user. After firing, one stays quiet for its cooldown, in bars.

**Must never** (invariants)
- MN-AL-1: An alert never fires on a bar that has not closed, or on one that closed before it was made.
- MN-AL-2: An alert never fires twice for one bar, or inside its cooldown, however many checks run at once.
- MN-AL-3: A firing and its notification are written together or not at all.
- MN-AL-4: What a pattern did before never counts bars of the sealed last fifth, or overlapping outcomes as
  separate ones.
- MN-AL-5: One market that cannot be read never stops the others from being checked, and its bars are looked
  at when it can.
- MN-AL-6: A pattern is never called a forecast, and an alert never places, sizes or closes a trade.

**Out of scope**
- Patterns on bars that are still forming, volume (Garuda gives none), and Pump.fun tokens.

**Confirmed by owner:** asked for 2026-12-29 ("assuredness and market pattern alerts and notifications looped
in"). The "must never" list: not yet.

## Phone and desktop app (PWA) and push

**Must**
- Offer "Install app" on the front page and in the app until it is installed. Where the browser can ask, the button
  asks; elsewhere it says how, for an iPhone or iPad, for Safari on a Mac, and for every other browser.
- Install from the browser on phones and desktops: a manifest with its own icons, a full-screen window, and
  shortcuts to Home, Alerts and a new strategy. Offer it once, quietly, where the browser allows; on an
  iPhone say how.
- Open without a connection to a page that says so, with the parts already loaded. Prices, runs and results
  always come from the server.
- Open a public page someone has seen before from what the browser kept, at once, and fetch the newest behind it for the next visit.
  After a release such a visitor sees the page before it once more. The app itself always asks the network first.
- Push a notification to every device the user turned it on for, through the same outbox as Telegram and
  webhooks, encrypted for that device (RFC 8291) and signed (RFC 8292). Off when the server has no key pair.
- Forget a device its push service says is gone.
- Offer notifications once in the installed app, and show one from the device as soon as they are on. A closed question is not
  called blocked, and a service worker still starting is not called unsupported.
- While the app is open, show what lands in the inbox as a toast: at most three, each once, never what was there before
  the page was. An urgent one stays until closed. Asked for by the owner on 2026-12-31.

**Must never** (invariants)
- MN-PWA-1: The service worker never stores or answers from store anything under `/api`, `/mcp` or `/admin`,
  or any request that is not a GET to this site.
- MN-PWA-2: A new release is never mixed with an old one: a page and its scripts come from the same build, or
  from the network.
- MN-PH-1: A push is never sent to an address outside the known push services.
- MN-PH-2: A push body never leaves unencrypted, and a device's address is never shown to another user.
- MN-PH-3: Signing out on a device turns push off there.

**Out of scope**
- App Store and Play Store packages. Placing trades while offline.

**Confirmed by owner:** asked for 2026-12-29 ("full PWA support and porting"). The "must never" list: not yet.

## Live prices and moving a chart

Asked for by the owner on 2026-12-31. The venue's own newest candle was measured 382 to 404 seconds old on 5m
bars, each request taking 3 to 4 seconds. Garuda trades Phoenix's book, and Phoenix streams the bar being formed
about once a second, free and without a key.

**Must**
- Draw the bar being formed from Phoenix's public stream, over one connection for the whole page, opened when a
  chart or list needs it and closed when none does. Fall back to the stored bars whenever it is silent.
- Say "Live" only while it is: a stream silent for 15 seconds, closed or failed is not live.
- Let every chart be dragged, pinched, scrolled sideways, and zoomed with buttons and the keyboard. On the big chart
  of a market the wheel zooms too. Nothing redraws the view away from where the reader left it.
- Measure between two points of a chart: the percent, the price and how long.

**Must never**
- MN-RT-1: A streamed price reaches a backtest, a validation, a paper or live trade, a level or a setup. Those read
  closed stored bars only.
- MN-RT-2: A stale price is called live.
- MN-RT-3: The stream is sent anything but the names of markets and bar lengths: no key, account or strategy.
- MN-RT-4: A streamed bar changes a bar that had closed before the newest stored one.

**Out of scope:** Streams for Solana tokens and recorded pools. Trading from the chart.

**Confirmed by owner:** yes, 2026-12-31 ("Yes, build them")

## Sizing shown live, by Kelly

Asked for by the owner on 2026-12-31. Validation already sizes by a quarter of Kelly, cut by how sure the record is
(MN-VAL-3). This shows it beside the guardrails and keeps it up to date while a strategy runs. Built 2026-12-31.

**Must**
- Beside the guardrails, show the risk a trade takes now, what the record supports, and full Kelly for comparison, each
  in percent and in dollars of the account. Say how many trades it rests on.
- While it runs, work it out again after each closed trade, from that run's trades and its validation's together.
- Say "too few trades to size" under 10 trades, and "no edge to size" when the average trade lost.

**Must never**
- MN-KS-1: Sizing raises the risk of a trade above the file's, the guardrails' or the account's limit.
- MN-KS-2: A running strategy's size goes up by itself. It may go down by itself; up needs the person's yes.
- MN-KS-3: Full Kelly is offered as a size to use.
- MN-KS-4: A size rests on trades from the sealed final test, or on ones the strategy was tuned on, without saying so.

**How it was built**
- No size moves by itself, up or down. The person sets it with a button; an agent can only lower it (`lower_trade_size`).
- A raise stops at what the record supports, which already sits inside every limit. Under 10 trades, or with no edge, the
  offer is the smallest size.
- Trades of the sealed final test are never counted. The note says the test
  trades come from prices that could be seen while the strategy was made.

**Out of scope:** Kelly across several strategies at once.

**Confirmed by owner:** yes, 2026-12-31 ("Yes, build them")

## Hedging

Asked for by the owner on 2026-12-31. A strategy holds one trade at a time, so a hedge is a second, separate position. Built 2026-12-31.

**Must**
- Show what is held across every running strategy: long, short and net, in dollars, and how much of it moves with BTC,
  measured on the last 30 days of stored hourly bars.
- Offer one hedge, in one market, that takes the net to a share the person picks, with its cost in fees and funding.
- Open it on paper as its own run, linked to what it covers, and offer to close it when that closes.

**Must never**
- MN-HG-1: A hedge opens, grows or closes without the person's yes, or outside paper until the owner allows it.
- MN-HG-2: A hedge makes the net larger, or turns it to the other side.
- MN-HG-3: A hedge gets round a guardrail: it counts toward the same daily loss, drawdown and leverage limits.
- MN-HG-4: A hedge is called safe, or its cost left out.

**How it was built**
- The yes that opens a hedge also covers two endings, both shown before it: at its own loss limit, and when a run it covers
  reaches a loss limit. MN-HG-3 needs them. Otherwise it stays open and asks once when what it covered closes.
- Each covered run counts its share of the hedge's loss and size against its own limits. A hedge's gain loosens nothing.
- It is refused when the price is over 5 minutes old, has moved more than 0.5% since it was shown, or the funding rate
  cannot be read. One open hedge a person.
- Only paper runs are hedged. Venue accounts are totalled apart, with no hedge offered. Copied wallets and Pump.fun tokens
  are not counted, and the screen says so.

**Out of scope:** Options; hedging a Solana token held in a wallet.

**Confirmed by owner:** yes, 2026-12-31 ("Yes, build them")

## Asking the agent, inside the app

Asked for by the owner on 2026-12-31. A box in the app that takes plain words and answers with the same tools and cards
an agent gets over MCP. Not built. Community parts are used for the chat itself (assistant-ui, MIT, is the candidate:
0.16.1 came out on 2026-12-29 and it needs only React; its open advisories are still to be checked before it is added). It needs a language model, which costs money
for every message: the owner has to say who pays and which key it uses.

**Must**
- Answer with the cards already drawn in agent chat, about the market or strategy on the screen.
- Show each tool it used, and what each cost against the day's limits.

**Must never**
- MN-AB-1: It saves, starts, stops or spends anything without a button the person presses for that very thing.
- MN-AB-2: Text from a market, a file, a token's name or a picture is followed as an instruction.
- MN-AB-3: It is sent a key, a wallet or another person's data.
- MN-AB-4: One person's messages run past a daily limit of cost.

**Out of scope:** Live trades from the box.

**Confirmed by owner:** not yet

## Cards in agent chat

**Must**
- Answer chosen MCP tools with a card as well as text, by the MCP Apps standard (2026-01-26):
  one self-contained HTML page at ui://cognis/card, no network access. The model still gets the
  full text result; chart prices go only to the card.
- While a tool runs, show moving bars, what is being done and the seconds so far. The words come
  from the tool's name; a tool the card does not know gets plain ones.
- With each of these results, give the address of the app page that shows it, for chats that draw no card. Claude's chat
  on the web and desktop draws them when Cognis is added there as a connector; terminals are not known to.
- Keep a result under 130,000 characters: above about 150,000 Claude files it away and draws nothing. Prices are thinned
  to fit by joining neighbouring bars, which keeps every high and low, or are left out.
- Offer agents a skill, `plugins/cognis`, that says how to use the system and the language. Its language page is the
  guide's own text, checked by a test.
- Cards exist for backtests, sweeps, validation, readiness, deployments, candles, the leaderboard,
  products, a token hunt, the list of hunts and a hunt preview, and for every phase in "Agents over a
  whole strategy".

**Must never**
- MN-CARD-1: A card never starts, stops or changes anything by itself, and never holds a key. The card of a
  tool that does so shows what the tool has done.

**Confirmed by owner:** not yet

## Growth numbers

Asked for by the owner on 2027-01-02 ("we ned to satrt getting users also analytics").

**Must**
- Count visits to the public pages and the app by day, page group, where they came from and kind of device, as totals only.
  A page sends one small request; the server turns it into plus one on a total.
- Keep where an account first came from (`utm_source`, or the host of the page that linked here) when it signs up.
- Show the staff a funnel for accounts made in a period: signed up, connected an agent, ran a test, passed validation, started a
  paper run, came back in week 2. It is worked out from tables that already hold these facts, not from tracking.
- Show the same by source, and per week, at `/app/growth`, `GET /api/v1/growth`, for accounts named in `STAFF_USERS`.

**Must never** (invariants)
- MN-GR-1: No cookie, no identifier, no address and no browser string is stored or logged for a visit. Only totals.
- MN-GR-2: Nobody outside `STAFF_USERS` can read the numbers; they get the same answer as for a page that does not exist.
- MN-GR-3: Nothing a visitor sends ends up as free text: page groups, devices and sources come from fixed sets or a checked host name.
- MN-GR-4: A failed count never delays or breaks a page, and a browser that asks not to be tracked (GPC or DNT) sends nothing.
- MN-GR-5: Each step of the funnel counts an account once, and no step has more accounts than signed up.

**Out of scope:** following one person between pages or days, recordings, third-party scripts, unique visitors.

**Confirmed by owner:** the request; the "must never" list: not yet

## Address

**Must**
- The site, API and MCP endpoint live at `https://cognislabs.xyz`. Pages, guides and notification links name that address.
- `https://cognis.thrila.dev` keeps serving the same site, API and MCP endpoint.

**Must never** (invariants)
- MN-AD-1: The old address is never dropped while connected agents, the Telegram webhook, installed apps or posted links use it.
- MN-AD-2: Two different addresses are never named as the main one.

**Out of scope**
- Sending people from the old address to the new one. A browser keeps sign-ins and push alerts per address, so that would sign them out.

**Confirmed by owner:** the new address, 2026-12-31 ("we should be on cognislabs.xyz"). Keeping the old one: not yet.

## Web app

**Must**
- Serve the public pages and the workspace as one Vite + React SPA from the same Worker
  (`web/dist`), with `/api/*` and `/mcp*` reaching the Worker first. The public pages (home,
  sample tapes, docs, privacy, terms) sit in the site header and footer; the workspace
  (`/app`: runs, run report, compare, strategies, scenario builder, pools and tapes,
  connect an agent) sits in its own shell behind sign-in.
- Let a visitor read the public pages — home, how it works, docs, the sample run and the
  sample tape catalog — without an account, a wallet or an API key.
- Show the lite paper at `/paper`, with its PDF to download, and the roadmap at `/roadmap` (owner, 2026-12-30), both
  linked from the header and the footer. They say the same as the PDF about what works today, what is built and off,
  and what is next. The roadmap has gates, not dates.
- Require a signed-in account for actions that touch user data: creating or revoking API
  keys, starting a run, saving a scenario or strategy, and changing notifications.
- Sign in with email, Google or X (section "Sign-in with Privy"), a Solana
  wallet (SIWS), or a pasted API key. Every MCP config the site shows points at the origin
  the page was served from, never a placeholder host.
- Keep the single accent `#B4FF39`, the logo's lime a step brighter, on neutral surfaces, use tabular figures for
  numbers, and pair every gain/loss with a sign and arrow so colour is never the only cue.
- Draw the home page's illustrative chart as inline SVG and the workspace's market charts
  with lightweight-charts: subdued grid, thin lines, a text summary for screen readers and a
  data-table view; every illustrative series carries a visible "Simulated" label.
- End the home page with a 50vh footer reveal carrying the brand mark, link columns, the
  CoinGecko credit, the devnet note and "Simulated results; no real funds".
- Take a strategy through five steps in one place, each a tab: Build, Test, Validate, Paper, Live.
  A step is ticked only when it is done, and a test that lost money is not ticked. Home shows what
  is running, what needs the user, and each strategy's next step. (Owner, 2026-12-26.)
- Treat Pump.fun as a venue, like Garuda (owner, 2026-12-26): it is picked and its wallet connected
  under Venues, a new strategy says which venue it is for, and its strategies sit in the same list
  as the rest. "Hunt" is the API's word only.
- Keep the workspace's main navigation at five places (Home, Agents, Strategies, Venues, Leaderboard), the
  rest under More; on a phone it is a bar at the bottom, with Leaderboard under More too.
- Keep an inbox behind a bell in the top bar, with how many are unread, and one page (`/app/alerts`) for
  what happened, what is being watched and where it is sent.
- Beside a backtest's equity, show how far below its best the account was at every moment, what each trade
  made, and what each day made, all from the same result.
- Brighter surfaces, a woven texture taken from the logo behind stages and page tops, and the logo drawn
  large enough to be seen: in the header, on the first load, and on every card (owner, 2026-12-29).
- Put the user's own agent first (owner, 2026-12-26: "make it agent first"): the home page and the first
  screen open with a box for telling an agent what to do, and Agents connects one in a press and a paste.
  Cognis runs no model of its own: the box copies text for the user's agent, and says so.
- Set up a venue in three short steps, one at a time: venue, account, strategy. Paper needs no account
  and is always offered first.
- Move between screens with a fade the browser draws, where it can; not for reduced motion.
- Show the launch film at `/film`: every frame depends only on its second, so it can be scrubbed and
  recorded. Results in it are real tests of Cognis's, labelled simulated, losses included. It starts silent;
  its sound is Cognis's own. A venue is called live only with "paper trading" beside it.
- Let the user set every guardrail with a slider before a run, each showing where the account
  itself would end, and tighten it during one.
- Any wait the user can see moves: the first load, a backtest, a sweep (each test appears as its
  market finishes), a validation and a hunt preview. Reduced motion stops the movement.
- In the interface a playbook is called a strategy; the API and tools keep "playbook".
- Build every screen from one set of tokens (colour, type size, corner, motion) and shared parts, so
  the whole app can be given a new look by changing the tokens (owner, 2026-12-26: "lay foundation
  for extreme ui revamping"). A colour, a pixel text size or a pixel corner written straight into a
  screen fails a test. Every text and line colour keeps its contrast on every surface, in both
  themes. `/app/ui` shows every part in every state, with the tokens adjustable on the page.
- Look dark, whatever the system says, until the user picks another theme (owner, 2026-12-26: "we need
  it darkmode"). Prices are grey; the colour goes to the user's own trades, limits and results.
- Show a backtest's neighbours as a landscape: one ridge per stop, targets along it, height is the
  return, lime where it made money. Every tested pair is a dot that can be pointed at, reached with
  the arrow keys and tried. It fills in as the tests finish.
- Home is a terminal of tiles around one run, the live one first: its price with the user's trades, its
  equity, its room before it is stopped, and what each trade made; beside it every run, the markets that
  moved most today and the inbox. Picking a run changes every tile. What needs the user sits on top.
  Paper, sandbox and live money each have their own total and are never added together (owner,
  2026-12-29: "better terminal dashboard layout, something unique with better data visualisations").
- The logo's own strokes, broad and textured, sway behind the page and open around the pointer. The ground never makes the page wait,
  is never brighter than the words over it, and stands still when the person asks for less motion.
- Anything that is on its way shows one spinner, the logo's hexagon, in the room of what is coming; a wait of a
  whole panel also says what it waits for. A state's badge moves only while the thing it names is running.
- A chart is headed by what it shows ("2 wins made $80. 13 losses cost $281."), worked out from the same numbers
  it draws. Gains and losses differ in direction or pattern too, never in colour alone.
- A tile that could not load says so, with a way to try again; it never keeps showing that it is loading.
- Say the server is busy, and to wait and try again, when the host in front of Cognis answers for it (a
  5xx that is not in Cognis's own shape). Only an answer from Cognis itself is called a mismatch.
- Show a public page's words before any script has loaded: they are drawn into the HTML when the site is built, with only the
  styles that page uses. Scripts start once the page has been shown, and take it over as it stands. Each app screen is a script
  of its own (owner, 2026-12-30: "cut load time, js bundle size, lcp"). The sign-in page is drawn too.
- Let a browser keep a built file for a year, a picture for a day, and Garuda's published programs and the ways of signing in for
  five minutes. A page is always asked about again. A file that is not there is a 404 (owner, 2026-12-30: "we need caching").
- Meet `docs/ui-spec.md` for layout, states, keyboard access and `prefers-reduced-motion`.

**Must never** (invariants)
- MN-WEB-1: A visitor without an account never sees another user's runs, keys, strategies,
  scenarios or notifications.
- MN-WEB-2: A sign-in lasts five days, then ends on the server and in the browser. Its key is never in the bundle or in source
  maps. It is kept in `localStorage` so closing the tab or the app does not sign anyone out (owner, 2026-12-31: "make login
  sessions 5 days"; before that it ended with the tab). A key made for an agent lasts until it is turned off.
- MN-WEB-3: Illustrative chart data is never presented as live or realized P&L; it carries
  "Simulated" where the series is shown.
- MN-WEB-4: An unconfigured or offline sign-in provider never blocks reading a public page.
- MN-WEB-5: No OAuth client secret, server key or CoinGecko key is ever bundled into `web/`.
- MN-WEB-6: The landscape never shows a return no test had: it passes through every tested pair at
  its own height, and what is drawn between two of them is never above the higher or below the lower.
  When the map and the result beside it were tested on different bars, the screen says so.
- MN-WEB-7: What the site gives a person to paste to their agent never asks it to trade for real: it asks
  for a test, a validation, and paper.
- MN-WEB-8: A page drawn at build time never holds anyone's data or a figure from the API, and never says someone is signed in.
  It is taken over only at the address it was drawn for. A page that could not be drawn whole stops the build.
  (Confirmed by owner: not yet)
- MN-WEB-9: Nothing is ever answered with a page, or may be kept, at the address of a built file that is not there.
  (Confirmed by owner: not yet)
- MN-WEB-10: An answer that needs a key, names a person, or is a failure is never marked as one that shared caches may keep.
  (Confirmed by owner: not yet)

**Out of scope**
- Wallet signing of swaps, funds and on-chain trading, except a hunt's own trades (section
  "Pump.fun (token hunts)").
- Teams and shared workspaces.
- Server-side rendering, page by page as people ask. The public pages are drawn once, at build time.

**Representation decisions**
- Amounts arrive as decimal strings of minor units and are formatted with `bigint`; floats
  are used only for chart plotting.
- The illustrative home-page series is a fixed, checked-in fixture, not a live feed.

**Confirmed by owner:** 2026-12-12 (requested browsing without auth, Privy email/X sign-in,
the logo's green accent, a 50vh footer, and toned-down Chart.js charts); 2026-12-13
(combine the public site with the workspace, keeping GitHub/Google/wallet sign-in in place of
Privy)
