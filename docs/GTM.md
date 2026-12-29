# Go-to-market plan (proposal)

Status: **proposal only.** Nothing here is a published price, a public claim about a
competitor, or a scheduled post. Pricing figures and targets are illustrative until the owner
sets them. Social copy written later is for review, never auto-posted.

Owner direction recorded 2026-12-29: **launch and scale on paper first, and get users before
mainnet activation.** There is no Garuda affiliate link yet. The owner reports Garuda Markets
will later provide a **40% affiliate link**, but it is not a launch blocker; the exact
link/code and written program terms must still be received and confirmed before the link, the
40% figure or any related claim is published.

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

## 4. Launch offers, referral link and disclosure

- **Paper-first launch (no affiliate link yet, 2026-12-29):** the paper product is free and
  needs no venue account, wallet or mainnet activation. Launch and acquire users on
  backtests, validation and paper deployments first. Until the affiliate link arrives, use
  the plain `https://garuda.markets` link; do not hold the paper launch or user acquisition
  for the 40% link. Mainnet activation is a later milestone, not part of this push.
- **Garuda 40% affiliate (later revenue layer, owner-provided, 2026-12-29):** Garuda Markets
  will provide Cognis a 40% affiliate link once available. Treat the rate as unconfirmed
  until the link and written terms arrive. `docs/LAUNCH.md` carries the operational checklist.
  - **Before the link is used, obtain:** the exact affiliate URL or referral code; what the
    40% applies to (challenge fee only, first purchase or recurring, before or after
    refunds and chargebacks); the attribution/cookie window; payout schedule, minimum and
    currency; whether a customer discount code also exists; and the program's rules on
    channels, ad claims and trademark use.
  - **40% is Cognis's commission, not a customer discount.** Never advertise "40% off"
    unless Garuda confirms a separate customer offer. Do not couple the 40% commission to
    the Garuda Christmas sale callout.
  - **Code fit:** the current implementation expects `GARUDA_REF_CODE` to be 4 to 16 uppercase
    letters or digits and builds `https://garuda.markets/?ref=<code>` (see
    `src/wiring/services.ts` and `src/service/execution.ts`). If the supplied link is a full URL,
    a different query parameter or a landing path, update the code, SPEC and tests before
    setting the secret. Never guess the parameter, and never commit the code.
  - **Set it on the Worker** with `npx wrangler secret put GARUDA_REF_CODE` only after the
    code fits. Without it, the site falls back to the plain `https://garuda.markets` link
    and no commission is earned.
  - **Disclosure:** every link that carries the code must show what Cognis earns beside it
    (MN-VN-3). Today's note is "Cognis earns a commission when you buy a challenge through
    this link. The price you pay is the same." Confirm the "price you pay is the same" clause
    from the program terms; if the terms confirm 40% and the owner wants the rate named,
    update the note, tests and SPEC together. Affiliate links keep `rel="sponsored"` and the
    disclosure shown in the API, MCP tools and web UI.
  - **Verify after deploy:** `/api/v1/programs` and `/api/v1/venues` show the referral URL,
    `affiliate: true` and the disclosure; `/venues` and the agent `list_venues` tool show the
    same wording; the outbound link carries the code and `rel="sponsored"`. Check the link
    actually attributes in Garuda's dashboard before relying on it.
- **Garuda Christmas sale:** the owner says Garuda announced a 50% off Christmas sale on X.
  The callout is built flag-first (`PROMO_GARUDA_XMAS`, off by default; see SPEC.md
  "Promo callouts"). Turn it on only after the owner confirms exact copy, the discount, the
  end date and whether the link should carry the Cognis referral code. Never show a
  discount or deadline the data does not contain.
- **Referral transparency:** any Cognis referral link is shown with what Cognis earns.

## 5. Launch and first-users plan

### 5.1 What must be true before any launch post (2026-12-29 status)

1. **Deploy access.** The Cloudflare account that owns the `cognis` Worker, the `cognis` D1
   database and `thrila.dev` is not the account in the local credentials. The owner needs to
   supply access (`wrangler login` or a scoped token for that account) before anything can
   ship. Do not deploy `cognis` under the other account.
2. **Migrations and deploy.** The live database still needs `0015_privy.sql` through
   `0019_public_profiles.sql` (see `docs/LAUNCH.md`); then build and deploy `main`. The live site
   currently serves the old bundle, so profiles, portfolios and the newer onboarding flow
   are not actually live yet.
3. **Garuda 40% link is not a launch gate.** No link exists yet (2026-12-29). Launch on
   paper with the plain Garuda link; when the link and terms arrive later, follow section 4
   before setting `GARUDA_REF_CODE`. If the link format differs from `?ref=CODE`, that small
   code change is a later task, not something to patch in the dashboard.
4. **Pass `docs/LAUNCH.md`.** Sign-in with GitHub, Google, wallet and Privy; `/programs` and
   `/venues`; `/app/portfolio` save/reload; paper runs on Garuda and Pump.fun; agent tools;
   preview card; no errors in `wrangler tail`.
5. **Alpha test with real people.** Walk 10 to 20 people through sign-up, first backtest,
   and first paper deployment. Fix the worst friction before spending effort on reach. Do
   not use fake accounts or bought sign-ups as proof.
6. **Paper only for this launch.** No mainnet activation or real-money trading is part of
   the first-user push; revisit live activation only after users and retention are measured
   and the venue gates and remote migrations are verified in production.

### 5.2 Assets ready to use

- The landing page, `/film` launch film and `design/launch/` recording.
- `/venues` (Garuda referral link and disclosure once configured), `/docs`, `README.md`,
  `docs/AGENT-GUIDE.md` for OpenClaw/Hermes, and `web/public/og.png` for link previews.
- The public `/leaderboard`, `/tapes`, `/app/portfolio` and the 79-tool MCP surface.
- Launch drafts still to write (for review, never auto-posted): an X thread with the film
  and one honest paper example, an agent-builder walkthrough, and a Garuda
  "test the rules on paper before paying a challenge fee" walkthrough (plain Garuda link
  until the affiliate link arrives, then the disclosed affiliate link).

### 5.3 Sequence (D-day = first day live with the current paper build and checks passed)

- **Before D-day:** complete 5.1 and run the alpha test. Draft the launch posts and have the
  owner review them. Decide who answers replies for the first 48 hours. If attribution is
  wanted, add one optional "how did you hear about Cognis?" field or use the existing
  sign-up source capture; do not add invasive tracking.
- **D-day to D+7 — launch and first 50 users:**
  - Publish the launch thread with the film and a plain link to the free paper test. Show
    the losses and failed variants too; no cherry-picked returns.
  - Publish the agent setup walkthrough (MCP config, a session that tests a strategy and
    paper-runs it) in the docs and share it in MCP/agent communities where self-promo is
    allowed.
  - Publish the Garuda walkthrough: why a strategy fails a challenge's floors and how to
    test it on paper against those rules. Until the affiliate link exists, send readers to
    the free paper flow and plain `https://garuda.markets`; add the disclosed affiliate link
    when it arrives. The content must be useful to someone who never buys.
  - Direct outreach: 25 hand-written messages to agent builders and systematic traders,
    offering a real paper test, not a generic link drop. Ask Garuda, once terms arrive,
    whether there is an approved partner listing or co-marketing route.
  - Track every signup's first backtest and first paper deployment by hand if needed. Fix
    the biggest drop-off immediately.
- **Weeks 2 to 4 — double down on what converts:**
  - Review the funnel weekly: sign-ups, activation, paper deployments and week-4 retention.
    Track affiliate clicks and reported Garuda sign-ups only once the link exists.
  - Publish content answering the questions new users actually ask (rule checks, setting
    guardrails, connecting an agent, reading logs).
  - Run a paper-only challenge on `/leaderboard` (opt-in public results): test a strategy
    against Garuda's limits without paying a fee. No cash prizes unless the owner sets
    terms and legal review.
  - If the 40% affiliate terms allow it, ask for placement in Garuda's partner/affiliate
    materials. Do not imply endorsement or partnership beyond what is written.
- **Weeks 3 to 8 — broaden only after activation is measured:**
  - Agent builders: persistent-agent demos, MCP directory listings, value-first posts in
    relevant Discords and the Hummingbot forum only where self-promo is allowed.
  - DEX/LP traders: the pool-signal note (Meteora/Raydium, next Orca/Kamino) with the
    honest limits (last stated prices, no slippage).
  - Content SEO: "Garuda challenge rules", "paper trade prop firm strategy", "MCP trading
    agent", and the pool strategy notes.
  - No paid acquisition until activation and week-4 retention are known.

### 5.4 Proposed first-30-day targets (owner to confirm)

| Metric | Definition | Proposed target |
| --- | --- | --- |
| Registered users | new accounts created | 100 |
| Activated | first backtest completed within 7 days of sign-up | 40 |
| Paper deployment | first paper deployment started within 7 days | 20 |
| Retained agents | API keys with a tool call on 3 or more days in week 4 | 10 |
| Referred Garuda sign-ups | once the link exists: users who state they joined through Cognis's link (self-reported; Garuda's API does not verify this) | 5 after the link is live; not a launch blocker |
| Affiliate revenue | once the link exists: payout reported in Garuda's dashboard after terms are confirmed | report, do not forecast |

These are planning targets, not commitments. If the first week is far below them, change
the channel or the onboarding, not the numbers.

## 6. Pricing (illustrative proposals only — owner must set)

See `docs/BUSINESS-MODEL.md` for the working proposals. Summary for GTM experiments:

- Free: paper trading, pool signals, limited backtests/agent quota.
- Pro (proposed monthly fee): higher run/agent quota, persistent monitoring, studies,
  alerts.
- Venue revenue-share where disclosed (Garuda referral: owner-reported 40% commission,
  no link yet and terms pending; a later layer, not a launch gate), never hidden. This is
  affiliate revenue, not a substitute for a product with retention; it is not counted as
  forecast revenue until the terms and payout are confirmed.
- Future non-custodial vaults: on-chain disclosed funding/withdrawal fees after audit,
  not before.

## 7. Metrics to watch

- Acquisition by channel: sign-ups and where they came from.
- Activation: sign-up to first backtest to first paper deployment.
- Agent retention: keys with at least one tool call on 3 or more days in a week.
- Risk integrity: zero live orders outside venue gates; zero guardrail widenings.
- Performance: API p50/p95 from the deployed Cloudflare workload, not local curl.
- Referral (later, once the 40% link is live): clicks and sign-ups reported in Garuda's
  dashboard; Cognis only records what the user states and never claims a referral is
  verified. Paper-first acquisition does not depend on this metric.
- Revenue experiments only after activation and retention are known.

## 8. What we will not do

- No claims about returns, win rates or competitor weaknesses without evidence.
- No claiming challenge pass rates, funding or profits from using Cognis.
- No advertising the 40% affiliate commission as a customer discount.
- No auto-posting to social accounts from scripts.
- No fake accounts, bought users, spam or mass unsolicited DMs.
- No hidden affiliate links; every such link carries its disclosure.
- No live-trading launch marketing before the venue gates and migrations are verified in
  production.
