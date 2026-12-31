# Cognis

**A deterministic backtesting, stress-testing, and research playground for Solana trading agents.**

Live at **[cognis.thrila.dev](https://cognis.thrila.dev)** · MCP endpoint: `https://cognis.thrila.dev/mcp` · Agent guide: `https://cognis.thrila.dev/api/v1/guide`

An agent writes a strategy as validated JSON data (never executable code), replays it second-by-second on recorded CoinGecko Solana pool tapes through shadow constant-product pools under adversarial shock scenarios (rug pulls, liquidity drains, price wicks, fake volume, stale feeds), and reads a deterministic report whose SHA-256 hash can be checked by replaying it. Pre-registered studies hold test tapes back to prevent overfitting, and agents can run live forward tests or leave watches on live ticks.

It runs on Cloudflare: one Worker serves the HTTP API (`/api/v1`), the Streamable HTTP MCP endpoint (`/mcp`, 98 tools), and the Vite + React web app's static files. D1 stores accounts, profiles, strategies, tapes, runs, studies, and notifications. A Durable Object per API key enforces run limits and notification rate limits, a Recorder Durable Object ingests live CoinGecko Solana pools, and a Queue + cron trigger deliver notifications.

This README covers setup and deployment. For specifications and verification logs, read:

- [SPEC.md](SPEC.md): behaviour and the "Must never" invariants.
- [docs/CHECKLIST.md](docs/CHECKLIST.md): build checklist and verification status.
- [docs/AGENT-GUIDE.md](docs/AGENT-GUIDE.md): running Cognis under a persistent agent runtime (OpenClaw, Hermes).
- [docs/GTM.md](docs/GTM.md): go-to-market proposal, positioning and channel plan (proposals only).
- [docs/STRATEGY-PRIMITIVES.md](docs/STRATEGY-PRIMITIVES.md): quant-literature primitives and roadmap.
- [AGENTS.md](AGENTS.md): engineering rules for anyone changing the code.
- [RELIABILITY-LOG.md](RELIABILITY-LOG.md): what each change was checked with.

## What's Live

- **CoinGecko Solana Tape Recorder:** Durable Object recorder polling CoinGecko long-tail Solana DEX pools (e.g. PumpSwap SOL-quoted pairs), writing 1-second bars, reserve anchors, pool symbols/DEX metadata, and explicit gap records with credit budgeting.
- **Deterministic Replay Engine & 5 Adversarial Shocks:** Constant-product shadow AMM pools with Solana network fees, PumpSwap tiered fees, price impact, optional sandwich haircuts, and injectable shocks (`rug_pull`, `liquidity_drain`, `price_wick`, `fake_volume`, `stale_feed`).
- **Verifiable Reports & Stress Score:** Every run emits P&L, drawdown, per-shock reaction diagnostics, a 0–100 stress score, timelines, and a reproducible SHA-256 report hash.
- **Live Forward Tests:** Start a live run (`live: true`) against a recording tape, inspect live reports, and close it cleanly on its exact tick window.
- **Strategy files (`.cg`):** one Python-style file per strategy, with `param(...)` variables, a universe of one to six markets, named signals, plots, trailing stops and an `on_bar()` rule. The editor shows any file on real prices, bar by bar. Cognis reads the file itself and never runs it as code. Strategies for new Solana tokens are the same kind of file, with `venue = "pumpfun"` and `on_token()`. The older JSON playbooks and filters still work.
- **Strategy validation and paper trading:** for a venue's perp markets (Garuda first), walk-forward tests with a sealed last piece, Kelly-capped sizing, guardrails set inside the program's limits, and paper runs with fees. Live evaluations start only from the web app, by the user.
- **Scenarios:** what if the price had gapped 8% past the stop? A replay of real bars with a simulated event in them, beside the same bars without it: moves, gaps, wicks, wilder swings, higher costs, a thin order book or prices that stop. People pick or build one; agents create them with `create_scenario` from events, an order book or their own bars, and compare up to 4 strategies over 4 scenarios. They unlock nothing.
- **Strategy logs:** every step of a run in one schema, from the signal that turned on to what was decided, what filled and how it ended, with a count of how each signal has done. A file adds lines with `note(...)`, an agent with `log_step`, always under its own name.
- **Volume, other markets and live limits in a strategy file:** `volume`, `vwap(n)` and `money_flow(n)`, `market("BTC", line)` to read one market while trading another, and `max_spread`, `min_depth`, `max_funding` and `min_interest` on an order, which can only stop it. A test is refused over bars that have no volume, and says it left the live limits out.
- **Following live:** `watch_strategies`, or one open connection at `GET /api/v1/stream`: each step, fill and price of your own runs as it happens, from where you left off, with any gap named.
- **Copying a wallet, on paper only:** public Phoenix trades, or Pump.fun buys (that part needs `SOLANA_RPC_URL`), sized by your own stop and guardrails, inside a delay and a price gap you set. It never reaches a connected account.
- **Venues:** one place to choose a venue, open an account through your referral link or connect one you have, and read its balance, limits and positions. Agents read them with `list_venues` and `get_venue_accounts`.
- **Markets, leaderboard and baskets:** one page per asset with its chart, order book, Solana pools, recordings and the strategies that trade it; stored venue candles (5m, 15m, 1h, 4h) with CSV download, a public leaderboard whose rules stay private, and paper baskets with a loss floor.
- **Charts in agent chat:** 28 MCP tools answer with an interactive card in chats that support MCP Apps, with buttons that put the next request to your agent. A card itself never calls a tool. Claude's chat on the web and desktop draws them once Cognis is added there as a connector; every result also carries the address of the app page that shows it.
- **A skill for agents:** [plugins/cognis](plugins/cognis) says how to use the system and the strategy language. In Claude Code: `/plugin marketplace add thrila/Cognis`, then `/plugin install cognis@cognis`.
- **Profile and portfolio:** one profile per account, private until its owner makes it public at `/u/<handle>` (picture, name, handle, bio and paper results; never live runs, rules or open positions), with private preferences (time zone, risk posture, default program; no keys or secrets, and preferences never change guardrails or trades) and one read of your own stored records: deployments totalled in USDC by mode and status, token hunts totalled in SOL by mode, watchlist and venue-connection counts. No venue or price-feed calls, no currency conversion, and USD and SOL are never added together. Read with `get_profile`, edit with `update_profile`, and read the totals with `get_portfolio`; the web app shows both on `/app/portfolio`.
- **Agent API (HTTP + Streamable HTTP MCP):** 98 tools covering discovery, profile and portfolio, strategy validation/versioning/diffs, scenarios, runs, comparisons, explanations, pre-registered studies with holdout tapes, watches, notifications, and live Meteora/Raydium pool signals.
- **Auth & Limits:** GitHub OAuth, Google OAuth (PKCE + single-use tickets), and non-custodial Sign-In With Solana (SIWS), backed by hashed `cg_` API keys and per-key Durable Object rate limits.
- **Agents over a whole strategy:** `get_strategy_phases` says where a strategy stands and what moves it on; `set_variables` changes its variables and ranges; `restart_deployment` runs an ended one again. Starting live stays the user's own act.
- **Market pattern alerts:** seven patterns on any Garuda market, each with how often it worked before against any bar, and whether that is more than luck. An alert never trades.
- **Notifications & Watches:** In-app inbox, push to a phone or computer, Telegram bot alerts, and HMAC-SHA256 signed webhooks.
- **Installable:** the web app installs on a phone or computer and opens its last page without a connection. It never keeps account data offline.
- **Web App (`web/`):** Public landing page, live tape catalog (`/tapes`), interactive docs (`/docs`), and the `/app` workspace (home, strategies, markets, scenarios, agents, venues, leaderboard and portfolio). The launch film is at `/film`; `design/launch/` records it to an MP4 and makes its soundtrack.

Optional / upgradeable components (see [docs/CHECKLIST.md](docs/CHECKLIST.md)):

- Upgrading from a free CoinGecko Demo key (REST polling) to a paid key enables WebSocket streaming.
- Setting a custom `DEVNET_RPC_URL` enables production Solana Devnet memo anchoring from Cloudflare Workers.
- Setting `VENUE_KEY_SECRET` (a secret: 32 random bytes as hex) allows connecting Garuda keys. Changing it makes stored keys unreadable.
- Setting `GARUDA_REF_CODE` puts your referral code on every Garuda sign-up link.
- Setting `PROMO_GARUDA_XMAS=1` turns on the prepared Garuda Christmas promo callout (off by default until the owner confirms copy and dates; override the window with `PROMO_GARUDA_XMAS_START` and `PROMO_GARUDA_XMAS_END`).
- `SELL_STRATEGIES=1` with `SOLANA_RPC_URL` (a Solana mainnet endpoint) turns on paid access to leaderboard strategies. Without them, authors let people in by hand.
- `PRIVY_APP_ID` (public, in `wrangler.jsonc`) turns on sign-in with email, Google or X and gives each person a Solana wallet. Privy's dashboard must allow the site's address.
- Enabling an R2 bucket archives finished tapes outside D1.

## Requirements

- Node.js 22 or later
- npm
- A Cloudflare account, only to deploy. Local development needs no account.

## Set up locally

1. Install the dependencies:

   ```powershell
   npm ci
   ```

2. Create `.dev.vars` in the repository root. Git ignores this file. To let
   `POST /api/v1/auth/dev` issue API keys without a wallet, add this line:

   ```
   DEV_SIGNUP=1
   ```

   Never set `DEV_SIGNUP` on a deployed Worker.

3. Create the local D1 database:

   ```powershell
   npx wrangler d1 migrations apply cognis --local
   ```

4. Start the Worker:

   ```powershell
   npx wrangler dev --port 8787
   ```

5. Get an API key:

   ```powershell
   curl -X POST http://localhost:8787/api/v1/auth/dev
   ```

   The response has the key once. Send it as `Authorization: Bearer <key>`.

6. Read the guide. It explains every tool, field and limit:

   ```powershell
   curl http://localhost:8787/api/v1/guide
   ```

## Connect an agent over MCP

Use the Streamable HTTP endpoint `http://localhost:8787/mcp`, or `/mcp` on your deployed host.
Send the API key in the `Authorization: Bearer <key>` header. The MCP server has the same
tools as `POST /api/v1/tools/<name>`.

## Work on the web app

The Worker serves the built app from `web/dist` in production. For Vite with hot reload,
keep `wrangler dev` running on :8787 and start the web workspace in another terminal:

```powershell
npm run web:dev
```

Vite proxies `/api` and `/mcp` to `:8787`. Sign in locally with the development key button (when `DEV_SIGNUP=1` is set in `.dev.vars`), a Solana wallet, or configured GitHub/Google OAuth providers. See [web/README.md](web/README.md) for the layout and scripts.

## Check the code

```powershell
npm run check
```

This runs the type check, `oxlint` and every test. The tests include fast-check property
tests and the D1 code against SQLite in memory. Run `npm run check:all` to include the web
workspace's type check, lint and tests.

```powershell
npm run mutate
```

This runs Stryker mutation testing on the core modules. It is slow.

```powershell
npm audit --omit=dev --audit-level=high
```

This must pass before you ship.

## Replay on your own machine

The CLI replays a strategy file without a server:

```powershell
npm run replay -- --strategy examples/volume-breakout.json --synthetic 1 --scenario rug_storm --explain
```

Run it with no arguments to see every option.

## Deploy

Launching or updating the live site? Follow [docs/LAUNCH.md](docs/LAUNCH.md).

1. Create the Cloudflare resources:

   ```powershell
   npx wrangler d1 create cognis
   ```

   ```powershell
   npx wrangler r2 bucket create cognis-tapes
   ```

   ```powershell
   npx wrangler queues create cognis-notify
   ```

2. Put the D1 `database_id` that `d1 create` printed into `wrangler.jsonc`.

3. Set `PUBLIC_HOST` in `wrangler.jsonc` to your Worker's hostname. Agent notifications can
   link only to this host.

4. Set the secrets you use. Each command asks for the value. Never put secrets in
   `wrangler.jsonc` or in git.

   | Secret | Used for | If it is not set |
   | --- | --- | --- |
   | `COINGECKO_API_KEY` | Records live Solana pool tapes via the CoinGecko API (`COINGECKO_PLAN=demo` for REST polling). | No new live tapes are recorded. |
   | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Enables "Continue with GitHub" OAuth sign-in. | GitHub sign-in button is hidden. |
   | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Enables "Continue with Google" OAuth sign-in. | Google sign-in button is hidden. |
   | `DEVNET_KEYPAIR` | Solana CLI keypair JSON that anchors run hashes on devnet. Fund it from the faucet. | Runs are not anchored. |
   | `DEVNET_RPC_URL` | Solana Devnet RPC reachable from Cloudflare Workers (e.g. Helius). | Falls back to default RPC (public RPC blocks Workers). |
   | `TELEGRAM_BOT_TOKEN` | Sends Telegram notifications. | Telegram deliveries fail and are recorded as failed. |
   | `TELEGRAM_WEBHOOK_SECRET` | Secret token on the bot webhook. Use at least 16 characters. | Telegram chats cannot be linked. |
   | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | The key pair that signs push notifications. `node scripts/push-keys.mjs` prints one. Changing it means every device has to turn notifications on again. | No push; the inbox, Telegram and webhooks still work. |
   | `VENUE_KEY_SECRET` | Seals the Garuda keys people connect. 32 random bytes as hex (`openssl rand -hex 32`). Check `npx wrangler secret list` first: replacing one makes every stored key unreadable. | Garuda runs on paper only. |
   | `GARUDA_REF_CODE` | Your referral code on Garuda sign-up links: 4 to 16 capitals and digits. | There is no referral link. |
   | `SOLANA_RPC_URL` | A Solana mainnet endpoint: reads payments and passes on trades their owner signed. | No live Pump.fun trades and no paid access. |
   | `SELL_STRATEGIES` | `1`, together with `SOLANA_RPC_URL`, opens paid leaderboard access. | Authors let people in by hand. |
   | `PUMP_LIVE` | `1`, together with `SOLANA_RPC_URL`, opens live Pump.fun trading. | Pump.fun runs on paper only. |
   | `JUPITER_API_KEY` | Your own Jupiter rate limit for Pump.fun prices and swaps. | The free tier is used. |

   ```powershell
   npx wrangler secret put DEVNET_KEYPAIR
   ```

5. Install, build the web app (`web/dist` is not in git, and the Worker serves it), apply the
   migrations, then deploy. Migrate first: the new code needs the new tables. The full
   launch checklist, including the expected pending migrations and post-deploy checks, is in
   [docs/LAUNCH.md](docs/LAUNCH.md).

   ```powershell
   npm ci
   ```

   ```powershell
   npm run web:build
   ```

   ```powershell
   npx wrangler d1 migrations list cognis --remote
   ```

   ```powershell
   npx wrangler d1 migrations apply cognis --remote
   ```

   ```powershell
   npx wrangler deploy
   ```

6. If you use Telegram, point the bot's webhook to
   `https://<PUBLIC_HOST>/api/v1/telegram/webhook` with the same secret token.

## Layout

| Path | What it holds |
| --- | --- |
| `src/controller` | HTTP routes, MCP server, and the operation table they share |
| `src/service` | Rules: runs, studies, notifications, watches, auth |
| `src/repository` | Units of work across tables (one D1 batch each) |
| `src/dao` | Every SQL statement, one table per file |
| `src/core` | Pure logic: engine, AMM maths, scenarios, reports, limits, findings, watches |
| `src/do` | The KeyLimits Durable Object |
| `src/platform` | Clock, entropy, hashing, Solana, outbound senders |
| `src/wiring` | The single place that builds everything from the Worker bindings |
| `migrations` | D1 schema, applied in order |
| `spec/tla` | TLA+ models of run limits and notification delivery |
| `test` | Shared fixtures and the SQLite adapter for D1 |

Data by CoinGecko API.
