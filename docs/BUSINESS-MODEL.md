# Business model proposal: paying for faster execution and lower fees

Status: **proposal for the owner to decide.** Nothing in this document is agreed, priced,
implemented or charged. No billing code exists, and no price here should be shown to a user
as an offer until the owner sets it. The numbers are illustrative starting points.

## The problem it addresses

- Execution and research queuing share one pool of Worker/Durable Object time today. A
  paying user should get their runs, signals and deployments answered first.
- A Lagos user on a fresh connection sees 2–3 s round trips (see `docs/PERFORMANCE.md`).
  Faster execution is worth paying for only if the product actually shortens waits:
  priority queuing, warmer connections, and later execution near a Solana RPC.
- Trading costs and minimum balances stop small accounts from using advanced strategies.
  Tiers can lower the platform's execution fee and the minimum deposit for paying users,
  once a real execution venue exists and the economics are known.

## Affiliate revenue (Garuda referral)

The owner reported on 2026-12-29 that Garuda Markets will give Cognis a 40% affiliate link,
but there is no link yet. It is a later revenue layer, not a launch gate: launch and scale on
paper first and get users before mainnet activation. The exact link/code and written terms
are still pending: what the 40% applies to (first challenge only, recurring, before or after
refunds), attribution window, payout schedule and currency, and permitted promotion
channels. Treat the rate as unconfirmed until that arrives.

Illustrative only: if ten referred users each buy a $100 challenge and 40% applies to the
full fee, the commission would be $400. Do not forecast this as revenue until the terms,
link and actual payout are verified in Garuda's dashboard. Every link that carries the code
is shown with the disclosure required by MN-VN-3; the 40% is Cognis's commission, not a
customer discount.

## Proposed tiers (illustrative only)

| | Free | Paid tier (working name "Priority") |
| --- | --- | --- |
| Who | anyone testing ideas | active paper/live users |
| Priority queue for backtests, sweeps and live runs | shared, best effort | ahead of free runs on the same Worker |
| Concurrent runs per key | 5 (current) | e.g. 20 |
| Runs per key per UTC day | 500 (current) | e.g. 5,000 |
| Live signal refresh (`get_pool_edge` / watches) | on demand, throttled | faster polling, e.g. every 2 s instead of 15 s |
| Price idea | 0 | e.g. 29 USDC per 30 days, or a token amount set by the owner |
| Deposit minimum (future live execution) | e.g. 1,000 USDC | e.g. 100 USDC |
| Execution fee on filled notional (future live execution) | e.g. 5 bps | e.g. 2 bps |

Why these levers:

- **Priority and limits cost us almost nothing to vary** (a queue position and a counter) and
  can be charged now, safely, in the existing paper product.
- **Lower deposit minimums and execution fees are only meaningful with a live venue.** Today
  Cognis places no live orders, holds no funds, and takes no fee. These rows are placeholders
  for when a venue integration and its legal review exist; until then the paid tier should
  sell speed and higher limits, not trading fee discounts.
- **Faster execution has a real cost later**: priority RPC, Jito tips/bundles or a dedicated
  node are pass-through costs. A fixed monthly price plus a per-notional fee covers them
  without promising unprofitable latency.

## How payment could work without custody

- Reuse the Solana Pay pattern already sketched for leaderboard access: the buyer pays in
  USDC to an address the owner controls, carrying a purchase reference; access opens when
  the chain shows a finalised payment of at least the price. Cognis never holds customer
  trading funds.
- Alternatively a monthly subscription (card/stablecoin) handled by a processor; this adds
  a dependency and merchant obligations, so it is a later option.
- A paid tier should be a row on the account or key, enforced in the same Durable Object that
  enforces run limits. No new secrets in the client: the web app only shows the price and
  the payment link.

## What is not decided, and needs the owner

1. Whether to charge at all, and whether to use a flat monthly price, token amount, or a
   percentage of execution notional.
2. The actual numbers (price, concurrency, daily runs, signal polling interval, deposit
   minimums, execution fee).
3. Who receives payment (Cognis address), refunds, VAT/tax treatment, and whether selling
   strategy signals is regulated in the owners' jurisdictions.
4. Whether "lower execution fees" comes from Cognis's own margin, a venue rebate, or a
   pass-through of network costs; this depends on choosing a live venue first.
5. Whether free limits stay as they are; lowering them to create a paid reason to upgrade
   would break existing users' workflows.

## Suggested order of work

1. Owner picks the paid-tier shape and numbers.
2. Add a `SPEC.md` section for plans and limits, and an entitlements field on the account or
   key; keep the paper product's free limits unchanged unless decided.
3. Build the counter/queue priority and Solana Pay access opening for the monthly tier.
4. Only after a live venue exists: add deposit minimums and execution fees to the execution
   spec, with legal review and explicit owner confirmation.
