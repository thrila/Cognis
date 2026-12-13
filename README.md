# Cognis

Cognis is a backtesting and research service for trading agents on Solana. An agent writes a
strategy as data, replays it on recorded or synthetic pool tapes under shock scenarios (rugs,
liquidity crunches, bad data), and reads a report whose hash can be checked by replaying it.
Studies pre-register a question and hold test tapes back. Agents can notify their user and
leave watches on live ticks.

It runs on Cloudflare: one Worker serves the HTTP API (`/api/v1`), the MCP endpoint (`/mcp`)
and the web app's static files. D1 stores accounts, strategies, runs and notifications. R2
stores finished tapes. A Durable Object per API key enforces run limits and notification
rate limits. A Queue and a cron trigger deliver notifications.

This README covers setup. For what the system must do, read these:

- [SPEC.md](SPEC.md): behaviour and the "Must never" rules.
- [docs/CHECKLIST.md](docs/CHECKLIST.md): what is built and what is not.
- [AGENTS.md](AGENTS.md): rules for anyone changing the code.
- [RELIABILITY-LOG.md](RELIABILITY-LOG.md): what each change was checked with.

## Status

The following parts work:

- the replay engine and scenarios
- reports
- the agent API over HTTP and MCP
- Sign in with Solana
- run limits
- studies
- notifications (inbox, Telegram, webhooks) and watches
- the Vite + React web app in `web/`: public pages (home, docs, sample tapes, privacy,
  terms) and the workspace under `/app` (runs, run report, compare, strategies, scenario
  builder, pools and tapes, connect an agent), with GitHub, Google or Solana wallet sign-in

These parts are not built yet (see the checklist):

- the tape recorder (CoinGecko WebSocket). Until it exists there are no live tapes, and
  nothing calls the watch evaluator.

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

Vite proxies `/api` and `/mcp` to :8787. Copy `web/.env.example` to `web/.env` and set
`VITE_PRIVY_APP_ID` to enable email, X and wallet sign-in; leave it blank to browse with
accounts disabled. See [web/README.md](web/README.md) for the layout and scripts.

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
   | `DEVNET_KEYPAIR` | Solana CLI keypair JSON that anchors run hashes on devnet. Fund it from the faucet. | Runs are not anchored. |
   | `TELEGRAM_BOT_TOKEN` | Sends Telegram notifications. | Telegram deliveries fail and are recorded as failed. |
   | `TELEGRAM_WEBHOOK_SECRET` | Secret token on the bot webhook. Use at least 16 characters. | Telegram chats cannot be linked. |
   | `COINGECKO_API_KEY` | The tape recorder, when it is built. | Nothing records live tapes. |

   ```powershell
   npx wrangler secret put DEVNET_KEYPAIR
   ```

5. Apply the migrations and deploy:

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

Data by Coingecko API.
