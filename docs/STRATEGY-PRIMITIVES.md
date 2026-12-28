# Strategy primitives from the quant literature (design and roadmap)

Status: **design note and roadmap.** No primitive in this note is implemented yet, and none
of them can place an order. Each one becomes a pure, tested module (inputs → signals or
schedules) before any strategy uses it. All execution still goes through the ordinary
paper → validation → deployment gate and venue adapters.

The point is not to ship black boxes. Each primitive is defined by its formula, its inputs,
the invariant a property test states, and the part of the market it assumes.

## 1. Market making and inventory

### Avellaneda–Stoikov reservation price and spread
Paper: Avellaneda & Stoikov (2008), *High-frequency trading in a limit order book*.

- Inputs: mid price `S`, inventory `q`, risk aversion `γ`, horizon `T − t`, order arrival
  intensity `A`, decay `k`, volatility `σ`.
- Reservation price: `r = S − q γ σ² (T − t)`.
- Optimal half-spreads around `r`: `δ± = γ σ² (T − t)/2 + (1/γ) ln(1 + γ/κ)` (symmetric
  base case).
- Natural home: `get_pool_edge`'s fair price and `half_spread_bps` input, then venue order
  books. Output is a quote suggestion only.
- Invariant: with zero inventory the reservation price equals mid and bid < mid < ask; the
  spread is positive and non-decreasing in inventory risk; no quote is emitted when inputs
  are out of range or non-finite.
- Extension: Guéant, Lehalle & Fernandez-Tapia (2013), *Dealing with the inventory risk*,
  for inventory bounds and closed-form approximations.

### Power-law / log impact for sizing
Paper: Almgren & Chriss (2000) style temporary and permanent impact; for AMMs the
constant-product impact `ΔP/P = x/(X − x)` is the analogue and is not linear. Both feed
slippage-aware sizing, never the display-only edge number.

## 2. Optimal execution

### Almgren–Chriss schedule
Paper: Almgren & Chriss (2000), *Optimal execution of portfolio transactions*.

- Inputs: shares `X`, horizon `T`, volatility `σ`, temporary impact `η`, permanent impact
  `γ`, risk aversion `λ`.
- Optimal trajectory is `x(t) = X sinh(κ(T − t)) / sinh(κT)` with `κ = sqrt(λ σ² / η)`.
- Use: TWAP/VWAP alternatives, rebalancing and DEX leg scheduling. On-chain execution also
  needs priority fee / inclusion-probability terms, so the first version is off-chain
  schedule comparison only.
- Invariant: trades sum to `X` (or a stated floor-rounded subset), remaining position is
  monotone, a higher `λ` front-loads execution, and the schedule is symmetric around the
  midpoint in the linear-impact case.

### TWAP / VWAP controller
Trivial baseline kept beside the optimiser so a strategy must beat the baseline to be
promoted. Any schedule is sliced into integer base units; no floating-point quantities reach
an order.

## 3. Relative value and statistical arbitrage

### Ornstein–Uhlenbeck mean reversion
- Discrete fit on spread `s_t = log(P_A,t) − β log(P_B,t)`: `s_t = θ(μ − s_{t−1}) + s_{t−1}
  + ε`, half-life `ln 2 / θ` when `0 < θ < 1`.
- Entry when the z-score `(s_t − μ)/σ_s` crosses a band, exit at a band or after a
  time-stop in half-lives.
- Papers: Uhlenbeck & Ornstein (1930); Gatev, Goetzmann & Rouwenhorst (2006), *Pairs
  Trading: Performance of a Relative-Value Arbitrage Rule* for the distance-method
  baseline; Engle & Granger (1987) for cointegration.
- Invariant: half-life is finite and positive only when the process is mean-reverting
  (`0 < θ < 1`), and the module returns "not mean reverting" instead of a trade signal
  otherwise.

### Cointegration screen
Engle–Granger residual test with a stated critical-value source and lag choice. Multiple
testing is unavoidable when scanning hundreds of pairs; a Bonferroni/Benjamini–Hochberg
adjustment is part of the spec, not an afterthought.

## 4. Microstructure signals

### Order-flow imbalance (OFI)
Paper: Cont, Kukanov & Stoikov (2014), *The Price Impact of Order Book Events*.

- `OFI_t = Σ (buy size − sell size)` at the best bids/asks across events, as a linear
  predictor of short-horizon mid moves.
- Input: venue depth (`get_order_book`) or recorded pool ticks.
- Invariant: OFI is non-zero only when the book changes; adding a unit bid at the best bid
  moves OFI by +1 and vice versa for the ask.

### VPIN (flow toxicity)
Paper: Easley, López de Prado & O'Hara (2012), *Flow Toxicity and Liquidity in a
High-frequency World*.

- Volume-bucket sampling; `VPIN = Σ |V_buy − V_sell| / Σ(V_buy + V_sell)` over the window.
- Bulk-volume classification is an approximation and must be labelled as such.
- Invariant: VPIN lies in `[0, 1]`, is 1 when all volume is one-sided, 0 when balanced.
- Use: a regime filter for market-making and execution aggressiveness.

## 5. Risk, sizing and the statistics of backtests

### Volatility targeting
Paper: Moreira & Muir (2017), *Volatility-Managed Portfolios* (plus the large follow-up
literature on why it works and when it does not).

- Position scale `min(1, target_vol / realised_vol)` with a cap; realised vol from a
  stated estimator (EWMA or rolling standard deviation of log returns).
- Invariant: scale is in `[0, cap]`, non-increasing in realised vol, and never exceeds the
  leverage the venue allows.

### Fractional Kelly
Papers: Kelly (1956), *A New Interpretation of Information Rate*; Thorp (1997/2007) on
fractional Kelly.

- `f* = edge / odds`; practical size uses `multiplier · f*` with `0 < multiplier ≤ 1/2` and
  a hard venue cap. Kelly assumes known probabilities; we treat an estimated edge as
  noisy, so full Kelly is never the default.
- Invariant: a non-positive edge gives zero stake; stake is finite and bounded by the cap.

### Deflated Sharpe ratio and multiple-testing honesty
Paper: Bailey & López de Prado (2014), *The Deflated Sharpe Ratio*.

- Adjusts an observed Sharpe ratio for the number of trials, skewness and kurtosis of
  returns. Lo (2002), *The Statistics of Sharpe Ratios*, for autocorrelation and
  annualisation.
- Invariant: deflated Sharpe is non-increasing in the number of trials; it is undefined
  (not infinite) when the input moments make the denominator non-positive.
- Where it lives: a strategy study can report it beside the raw Sharpe, so a parameter
  sweep does not disguise overfitting.

## 6. Shared engineering rules

1. **Pure core, explicit units.** New maths lives in `src/core/` as pure functions over
   readonly inputs. Prices/returns use double precision with stated rounding; order
   quantities use integer/bigint base units. No `any`, no `as` casts (except `as const`),
   no non-null assertions.
2. **Validated boundaries.** Tool inputs and stored settings pass through zod schemas.
3. **Property tests per primitive** stating the invariant above, plus a deterministic
   golden test for a hand-computed case. Each test must be shown to fail against a planted
   bug or mutant (Stryker break threshold ≥ 80 on changed core modules).
4. **Signals are not trades.** A primitive returns a signal, quote or schedule. Execution
   stays behind the adapter registry, the guardrail policy and the live gates.
5. **Reproducibility.** Backtests use stored tapes and seeded randomness, as today, so the
   same inputs give the same output.

## 7. Order of work (proposed)

1. Volatility targeting, fractional Kelly and schedule baselines (TWAP/VWAP) — small,
   composable, immediately useful in sizing and validation.
2. Avellaneda–Stoikov quote and OU half-life/z-score as display signals, surfaced through
   a read-only tool next to `get_pool_edge`.
3. Almgren–Chriss schedule comparison in the lab.
4. OFI and VPIN once order-book/pool-tick tape coverage is regular enough.
5. Cointegration screen with multiple-testing adjustment and deflated Sharpe in study
   reports.
