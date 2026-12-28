# Pool strategies: Meteora DLMM market making and Raydium cross-pool arbitrage

Status: **design note and the first read-only slice.** The live signal tool (`get_pool_edge`,
SPEC.md "Pool signals (Meteora and Raydium)") is built. Strategy execution on Meteora or
Raydium is not built and is not promised by this note.

## What exists now

- `get_pool_edge({ base, quote, min_liquidity_usd?, half_spread_bps? })` (HTTP tool and MCP)
  reads Meteora's DLMM Data API (`https://dlmm.datapi.meteora.ag/pools`) and Raydium's v3
  API (`https://api-v3.raydium.io/pools/info/mint`) for two mints, in both token orders where
  the venue needs it.
- It returns each pool's kind (`dlmm`, `clmm`, `amm`, `cpmm`), price as quote per base,
  stated fee in basis points, TVL, 24 h volume and DLMM bin step; a liquidity-weighted fair
  price; each pool's deviation from fair in basis points; a symmetric market-making quote
  around fair at `half_spread_bps`; and up to five best cross-pool edges (gross, fee, net,
  profitable) between two different pools.
- If one venue is down the other still answers, and the failed venue is listed in
  `unavailable`. If no usable pool remains the call fails with `not_found` and a fix.
- It never places, signs, sizes or settles a trade, and uses no key or wallet. Its note says
  slippage, price impact, dynamic fees and network costs are not counted.
- Observations from live calls on 2026-12-28: `dlmm-api.meteora.ag` routes used by older
  snippets (`/pair/all`, `/pair/all_by_groups`, `/pair/...`) return 404; the working base is
  `dlmm.datapi.meteora.ag`, documented at docs.meteora.ag (30 requests/s limit). The old
  Meteora path was found by hand and is not used in code.

## Why full strategies need more than the signal tool

The existing `.cg` language and backtester were built for constant-product pools and venue
candles (`docs/CHECKLIST.md`, `src/core/script/`). Two things do not fit that model yet:

1. **Meteora DLMM is concentrated liquidity.** Liquidity sits in price bins with a bin step
   and a dynamic fee, not in two reserves obeying `x * y = k`. A market-making strategy needs
   at least: active bin and price, per-bin liquidity or bin arrays, fee and dynamic-fee
   state, the chosen bin range, inventory on both sides, rebalance rules and the cost of
   moving out of range. `src/core/pool-picker.ts` deliberately excludes concentrated-liquidity
   pools from shadow constant-product simulation.
2. **Cross-pool arbitrage is two legs, not one pool.** A trade buys on one pool and sells on
   another (for example Meteora DLMM to Raydium CLMM/AMM, or the other way round). Its real
   outcome depends on both pools' depth at the traded size, both fees (including DLMM dynamic
   fees), priority fees/tips, whether the second leg still fills after the first moves the
   price, and whether both legs land in the same slot or bundle. None of that is in
   `get_pool_edge`, which compares last stated prices only.

## Proposed shape (not built, needs a spec and owner sign-off)

### 1. Data: record pool state, don't poll on the trading path

- Add a recorder (similar to the existing CoinGecko tape recorder) that polls selected
  Meteora DLMM and Raydium pools on a fixed cadence and writes 1-second bars plus pool
  snapshots: price, active bin / tick, liquidity, fees, TVL, volume. Snapshot schema goes
  through zod; tick and pool ids stay stable across restarts.
- Candidate sources: Meteora DLMM Data API (`/pools`, OHLCV endpoints; 30 rps) and Raydium
  v3 pools endpoint; if finer state (bin arrays / ticks) is needed, read it from Solana RPC
  and decode with a vetted SDK, not by scraping the web app.
- Add the pool ticks to the replay engine as a separate tape kind so strategy runs stay
  deterministic and hash-checkable like the current tapes.

### 2. Signals and paper strategies

Phase order that keeps everything paper-only:

- **Signal watches**: reuse the existing watch/notification system on `get_pool_edge`
  output: notify when net cross edge exceeds a user threshold, or when a pool's price moves
  beyond fair by N bps. This needs a persisted signal-polling job and dedupe/cooldown rules
  like the existing notify gate.
- **Paper cross-pool arbitrage**: a playbook/strategy file that, per tick, sees quotes for
  two pools, enters when `net_bps` after modelled slippage, both fees and costs clears a
  threshold, and records both legs. Simulate each leg against its own pool model (CPMM for
  Raydium AMM/CPMM/PumpSwap; concentrated for Raydium CLMM; bin-based for Meteora DLMM).
  Paper trades are integer micro-USDC; the signal numbers (floating prices and bps) are
  inputs to decisions only, never balances.
- **Paper DLMM market making**: a strategy type that quotes a bid and ask around a fair
  reference inside a chosen bin range, models fill probability and adverse selection from
  recorded trades, rebalances when the price leaves the range, and accounts for fee income,
  inventory risk and impermanent loss. Without trade-level or bin-level history this would
  be a toy; the recorder and a reference model come first.
- **Declarative `.cg` surface**: decide whether these live in the existing `.cg` language
  with new builtins (`pool_price`, `pool_fee`, `quote`, `rebalance`) or as a separate pool
  strategy file. SPEC.md "Strategy files" must be extended before any parser changes.

### 3. Execution (explicitly later, with its own spec)

- Only after a live venue integration, vault/key handling, limits and legal review exist.
  Nothing in this change signs or sends a transaction.
- For arbitrage, the realistic target is atomic or bundle submission (both legs in one
  transaction/Jito bundle) with slippage bounds and a hard cap on priority fee; for market
  making, position and rebalance transactions with max-loss limits. Both need tests against
  failure modes: leg 2 fails, price moves between quote and fill, RPC timeout, rerun after
  crash.

## Known limits of the current signal slice

- Prices are the venues' last stated pool prices, not executable quotes. Price impact,
  slippage, dynamic fees, wSOL rent, token-2022 transfer fees, priority fees, tips and
  latency are not included.
- Meteora and Raydium answers are cached nowhere; each call makes up to three requests
  (two Meteora orientations, one Raydium query) with a 15 s timeout each and no retry.
- Pools below `min_liquidity_usd` (default 10,000) or `min_volume_24h_usd` (default 1,000)
  are hidden; a venue with an unexpected response shape contributes nothing rather than
  guessing. A live call on 2026-12-28 found a Meteora pool with 0 volume and a stale last
  price of 109.5 against a market near 58.7, which without the volume floor produced a
  misleading 8,700 bps edge. `min_volume_24h_usd: 0` includes such pools.
- The `get_pool_edge` result is a snapshot at `at` (server clock) and can already be stale
  by the time a user sees it.
- No historical backtest of the signal exists yet: it reports the present, not whether an
  edge persists or survives costs.

## Suggested next steps

1. Owner confirms SPEC.md "Pool signals" must-never list and the direction above.
2. Add a small persisted watch/alert on pool edge signals, with rate limits.
3. Build the pool-state recorder and a deterministic replay tape, then a paper cross-pool
   strategy on recorded data with integer accounting and a reference model.
4. Only then design DLMM market making and, separately, live execution.
