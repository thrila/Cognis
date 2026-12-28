# Go-to-market plan (proposal)

Status: **proposal only.** Nothing here is a published price, a public claim about a
competitor, or a scheduled post. Pricing figures are illustrative until the owner sets
them. Social copy written later is for review, never auto-posted.

## 1. What Cognis is, in one sentence

Cognis is agent-native market infrastructure: a modular venue and pool adapter layer, a
risk-first strategy lab (backtest, stress scenarios, paper) and MCP tools that let an AI
agent monitor, research and trade inside limits it cannot widen.

The wedge is **discipline as infrastructure**: every strategy passes through venue rules
and guardrails before it can run, every paper run is auditable, and an always-on agent
works through the same API a person uses.

## 2. Who it is for (first three segments)

1. **Quant-curious traders on prop challenges** (Garuda first). They have an idea, lose
   challenges to rule breaks and drawdown, and want to test the idea against the firm's
   actual daily-loss and drawdown floors before paying for another challenge.
2. **Agent builders** (OpenClaw, Hermes, Claude/ChatGPT MCP users). They want real
   infrastructure behind their agent, not a prompt wrapper: deterministic tools, quotas,
   audit logs, explicit approval gates before real orders.
3. **Systematic crypto traders and small desks** who run DEX/LP signals (Meteora, Raydium,
   and soon Orca and Kamino) and want one adapter contract across venues instead of a
   separate bot per venue.

Later: token-launch traders (Pump.fun now, Base/BNB later) and options traders
(Epicentral incoming).

## 3. Positioning against the alternatives

Verify every competitor claim against the live product before it goes into public copy;
the notes below are our internal starting point, not marketing-approved statements.

| Alternative | What it gives | Where Cognis differs |
|---|---|---|
| **Hummingbot** | Open-source market-making/arbitrage bot framework: many exchange connectors and scriptable controllers/executors, self-hosted by the user. | Connector breadth is its strength. Cognis does not try to copy every CEX connector first; it puts the **risk layer, venue rules and agent-facing tool contract** first: a strategy cannot skip the challenge's drawdown floor, paper runs and validation are deterministic, and an MCP agent can operate the whole loop with approval gates. Venue adapters are modular so connectors can be added without touching strategies. |
| **QuantPilot** | AI-assisted quant research/strategy tooling. Public details were not verifiable from the build environment, so treat this row as a placeholder to complete after hands-on review. | The intended difference is the same: verified, reproducible evidence (backtests, sealed holdouts, stress scenarios, run explanations) attached to every claim, plus real execution constraints rather than generated code alone. |
| **Prop-firm dashboards** | Show balance and limits inside one firm. | Cognis reads one or more venues, keeps the firm's rules as first-class limits, and stops strategies inside them. |
| **Generic AI trading bots** | Place orders from prompts. | Cognis separates signals, simulation, validation and execution; real orders are gated per venue and cannot be widened by the agent. |

The moat is not a longer venue list. It is the **contract**: one adapter shape per venue
and per pool source, one strategy format, one evidence trail, and an agent surface that is
safe by construction.

## 4. Launch offers and callouts

- **Garuda Christmas sale:** the owner says Garuda announced a 50% off Christmas sale on X.
  The callout is built flag-first (`PROMO_GARUDA_XMAS`, off by default; see SPEC.md
  "Promo callouts"). Turn it on only after the owner confirms exact copy, the discount,
  the end date and whether the link should carry the Cognis referral code. Never show a
  discount or deadline the data does not contain.
- **Referral transparency:** any Cognis referral link is shown with what Cognis earns.

## 5. Channels and sequence (next 90 days, proposed)

1. **Weeks 1–2 — product proof:** deploy the venv/adapter build, apply pending migrations,
   run the performance probe and publish a short "how it works" thread with real paper
   results (no cherry-picked returns; show the losses too).
2. **Weeks 2–4 — agent builders:** publish the persistent-agent guide (OpenClaw/Hermes),
   a copy-paste MCP config and a recorded session where an agent validates a strategy,
   paper-runs it and stops at its floor. Post in MCP/agent communities and the Hummingbot
   Discord/forum only where self-promo is allowed.
3. **Weeks 3–6 — prop-firm traders:** walkthrough comparing a strategy against Garuda's
   actual floors; free paper challenges; leaderboard at `/leaderboard` with opt-in public
   results.
4. **Weeks 4–8 — DEX/LP traders:** publish the pool-signal note (Meteora/Raydium, next
   Orca/Kamino) with the honest limits (last stated prices, no slippage).
5. **Ongoing — content SEO:** docs and guides for "Garuda challenge rules", "paper trade
   prop firm strategy", "MCP trading agent", and the pool strategy notes.

Channels: X, the Cognis docs/leaderboard, GitHub, relevant Discords (value-first, no spam),
and direct outreach to agent-runtime users. No paid acquisition until retention is
measured.

## 6. Pricing (illustrative proposals only — owner must set)

See `docs/BUSINESS-MODEL.md` for the working proposals. Summary for GTM experiments:

- Free: paper trading, pool signals, limited backtests/agent quota.
- Pro (proposed monthly fee): higher run/agent quota, persistent monitoring, studies,
  alerts.
- Venue revenue-share where disclosed (Garuda referral), never hidden.
- Future non-custodial vaults: on-chain disclosed funding/withdrawal fees after audit,
  not before.

## 7. Metrics to watch

- Activation: sign-up → first backtest → first paper deployment.
- Agent retention: keys with ≥1 tool call on 3+ days in a week.
- Risk integrity: zero live orders outside venue gates; zero guardrail widenings.
- Performance: API p50/p95 from the deployed Cloudflare workload, not local curl.
- Revenue experiments only after activation and retention are known.

## 8. What we will not do

- No claims about returns, win rates or competitor weaknesses without evidence.
- No auto-posting to social accounts from scripts.
- No live-trading launch marketing before the venue gates and migrations are verified in
  production.
