# Cognis build checklist

What has to be built for the MVP in `SPEC.md` and `docs/mvp-spec.md`, in build order, on
Cloudflare. Each item says what "done" means. Tick an item only when its definition of done
(AGENTS.md section 13) holds and its log entry is written.

This file is not the spec. When it disagrees with `SPEC.md`, `SPEC.md` wins.

Deadline: 15 Dec 2026, 23:59 UTC. Aim to submit by 20:00 Lagos.

## 0. Decisions waiting on the owner

- [ ] Confirm every "Must never" list in `SPEC.md` (AGENTS.md section 0 requires this before
      features are built on them).
- [x] Web framework: Vite + React SPA, served as static assets by the same Worker that serves
      the API (owner, 2026-12-10).
- [x] Main database: D1, with finished tapes in R2 (owner, 2026-12-10; chosen over Postgres).
- [x] CoinGecko API key: a free Demo key (no WebSocket), so the recorder polls REST
      (`COINGECKO_PLAN=demo`, 2026-12-11). A paid key with the stream is optional.
- [x] Cloudflare account and D1 database created; the Worker is deployed at cognis.thrila.dev
      (2026-12-11). R2 is not enabled (needs a subscription); finished tapes replay from D1.
- [x] Devnet server keypair, funded with 5 SOL from the faucet (2026-12-11).
- [ ] A devnet RPC that Cloudflare can reach: the public one blocks Cloudflare, so runs are
      not anchored in production. Needs a free key from a provider such as Helius, set as
      `DEVNET_RPC_URL`.
- [x] Sign-in providers: GitHub and Google OAuth, beside the Solana wallet (owner, 2026-12-12).
- [ ] MN-TR-5 trade dedupe key: CoinGecko's stream has no swap index, so (tx hash, pool,
      swap index) cannot match a streamed trade to its REST backfill copy. Options and a
      recommendation are in RELIABILITY-LOG.md (2026-12-11, "MN-TR-5 cannot be checked").

## Progress (2026-12-12)

Deployed at https://cognislabs.xyz, and at the older https://cognis.thrila.dev (Cloudflare Workers, D1, Durable Objects, Queues, Cron).
The recorder records live SOL pools by polling CoinGecko with the Demo key. Branches merge
into `chore/cloudflare-foundation`; the owner merges that into `main`.

Earlier (2026-12-11):

Done on branch `chore/cloudflare-foundation`: toolchain, TLA+ designs (`spec/tla/`), the
pure core in `src/core` (AMM, shadow pools, strategy format, tape metrics, scenarios and
shocks, presets, holdouts, seeded random, replay engine, reports, run limits), the D1 schema
and DAOs, the KeyLimits Durable Object, services, and the HTTP + MCP API in one Worker
(runs locally under `wrangler dev`). Work is split between two
agents; see `docs/HANDOFF.md` for who owns what.

## 1. Platform decisions (Cloudflare)

| Concern | Choice | Why |
| --- | --- | --- |
| API, MCP, SSE | Hono on Workers | Native Workers framework, small, typed routes |
| Web app | Vite + React SPA as Workers static assets | One deploy and one origin with the API; Vite never drives the TypeScript JS API |
| Tape recorder | One Durable Object holding the CoinGecko WebSocket, kept alive by alarms | Workers are request-scoped; a DO can hold an outbound socket and state |
| Live runs | A run row with a tick window (`from_tick`, `to_tick`), closed by `stop_run` or the tape finishing | The report is a replay of recorded frames only, so it never looks ahead (MN-RU-2) and its hash replays (MN-RU-1); closing is one conditional UPDATE, so two closers cannot both win |
| Run limits, idempotency | One Durable Object per API key | MN-RU-3, MN-RU-4, MN-API-4, MN-NT-3 need one serialised writer per key |
| Main store | D1 | Stays inside Cloudflare. No interactive transactions: every multi-table unit of work is one atomic `batch()` of conditional SQL. 10 GB cap per database, so finished tapes live in R2 |
| Finished tapes | R2, one compressed object per tape and pool | 864k bar rows per tape-day; replay reads one object instead of 864k rows |
| Notification delivery | Cloudflare Queues fed from the outbox table | Retries with backoff without a long-running worker |
| Secrets | `wrangler secret` only; `.dev.vars` in `.gitignore` | Hackathon rule: no leaked keys |

Because only the DAO layer knows the database, a later change of database touches
`src/dao` and nothing above it.

## 2. Architecture (victorique-architecture)

Requests go down one layer at a time, each through an interface:

```
controller (Hono routes, MCP tools)   unmarshal, auth per route, call one service method, map errors
   │
service                                the rules: validation that is a domain fact, limits, ownership
   │
repository                             multi-table units of work in one transaction; cache seam
   │
dao                                    every SQL statement; one statement per method; one writer per table

core      pure engine: AMM maths, shadow pools, shocks, strategy evaluation, reports. No I/O.
model     branded types, zod schemas, sentinel errors. Leaf package.
platform  adapters: Clock, Random, CoinGecko, Solana, Notifier channels. Interfaces + real impls.
```

- [x] Constructors return interfaces; concrete classes are not exported (the Durable Object class is the one exception: Cloudflare must import it).
- [x] One wiring point: `src/wiring/worker.ts` parses the bindings and builds DAOs, repositories
      and services bottom-up.
- [x] Layer boundaries checked by a tool (house lint rule on import paths), not by review.

## 3. Foundation

- [x] Toolchain configs from AGENTS.md: `tsconfig.json`, `.oxlintrc.json`, `lint/house-rules.js`,
      `stryker.config.json`, `package.json` scripts; lockfile committed.
- [x] `npm run check` passes (lint-gate test proves the lint rules fire).
- [x] House lint rule enforcing the layer import graph, shown to fail on a planted bad import.
- [x] Wrangler config for the Worker, Durable Objects, R2 bucket and D1 binding; `wrangler dev`
      starts and serves the API, MCP and runs on local D1. (Queue binding comes with notifications.)
- [x] `.gitignore` covers `.env`, `.dev.vars`, `node_modules`, Stryker reports.
- [x] Update `docs/mvp-spec.md` Architecture and Hosting rows for Cloudflare.

## 4. Model and core (Fri 11)

- [x] `model`: branded `TokenAmount`, `MicroUsdc`, `Bps`, `Tick`, `TimestampMs`, ids; percent→bps
      zod transform that rejects more than 2 decimals.
- [x] `core/amm` (`src/core/amm.ts`): constant-product swap in `bigint`, rounded down. Properties for MN-SP-1,
      MN-SP-2, MN-SP-3; full-range generators.
- [x] `core/shadow-pool` (`src/core/shadow.ts`, plus entry max-slippage limit): init from tape, fill delay, decay toward tape, 30% reserve rejection,
      network fee and sandwich haircut. Reference model with `fc.commands` for MN-SP-4 to MN-SP-6.
- [x] `core/strategy`: zod schema for strategies, path-specific errors with a fix, JSON Schema
      export. Property: no input executes code (MN-ST-1); invalid never runs (MN-ST-2).
- [x] `core/engine`: replay loop over ticks; no look-ahead (MN-RU-2); deterministic given seed
      (MN-RU-1). Replay of 6 h × 10 pools under 10 s.
- [x] CLI replay of one strategy end to end against a tape file or a seeded synthetic tape
      (`npm run replay -- --strategy examples/volume-breakout.json --synthetic 42`).

## 5. Tape recorder (start Thu 10, finish Fri 11)

- [x] zod schemas for CoinGecko WebSocket messages and REST pool details (MN-TR-3). (From the docs;
      not yet checked against live messages.)
- [x] Pool picker: 8–10 constant-product Solana pools. (Dex list provisional; not run live.)
- [x] Recorder DO: subscribe ≤ 100 per channel (MN-TR-7); append trades deduped by
      (tx hash, pool, swap index) (MN-TR-5, see `spec/tla/TapeDedupe.tla`); 1 s bars with quiet carry-forward; 30 s REST anchors with drift
      and `approximate` flag; reconnect with backoff, REST backfill, gaps recorded (MN-TR-6).
      (Tested against the fake stream and on local `wrangler dev` without a key; not yet run
      against CoinGecko.)
- [x] Credit meter and pool dropping (MN-TR-4).
- [x] Fault-injecting fake socket and fake REST: drop, delay, duplicate, reorder.
- [x] Tape finaliser writes the tape to R2; tape rows append-only (MN-TR-1, MN-TR-2).
- [x] Polling with a Demo key: trades every 15 s, anchors every 60 s, at most 3 pools; a
      failed or overflowing poll is a gap (checked live on `wrangler dev`, 2026-12-11).
- [x] PumpSwap fees from pump.fun's schedule; canonical pools derived from the mint
      (checked against live pools, 2026-12-12).
- [ ] Recording a long tape on the deployed Worker: `tape_5rfg9hry88` started 2026-12-12 on
      3 pools, set to stop after 6 hours. Done when it is finished and replays.

## 6. Scenarios, reports (Sat 12)

- [x] Five shocks and the "first position opened" trigger; MN-SC-1 to MN-SC-3 properties.
- [x] Four presets and hidden holdout schedules (generation in core; hiding them from the API until the run ends, MN-SC-5, is API work).
- [x] Versioned scenarios and strategies (MN-SC-4, MN-ST-4).
- [x] Report: metrics, behaviour checks, shock reactions, stress score (MN-RP-1, MN-RP-2).
- [x] Determinism test: same inputs, same report hash (fresh databases, different ids).

## 7. Agent API and Solana (Sun 13)

- [x] DAOs and repositories for users, api_keys, tapes, frames, scenarios, strategies, runs;
      migration; DAO tests on node:sqlite, smoke on local D1 via `wrangler dev`. (Fills are
      replayed from the run's inputs instead of stored; pools come from tape frames.)
- [x] API keys hashed (MN-API-3); auth middleware per route (MN-API-1, MN-API-2).
- [x] Per-key DO for limits and idempotency; `fc.scheduler` tests (MN-RU-3, MN-RU-4, MN-API-4).
- [x] Hono `/api/v1` and MCP server (Streamable HTTP) over the same services. Tools: get_guide,
      get_strategy_schema, list_tapes, list_pools, get_market, validate_strategy,
      create_strategy, get_strategy, list_strategies, diff_strategies, list_scenarios,
      create_scenario, start_run, start_batch, get_run, get_report, list_runs, compare_runs,
      explain_run, reset_workspace. Remaining quota on every response; holdout scenarios
      through the API (MN-SC-5).
- [x] Devnet memo anchoring (MN-SOL-1, MN-SOL-2, MN-SOL-4); Sign-In With Solana (MN-SOL-3).
- [x] Claude writes and runs a strategy through MCP against the deployed Worker.

## 8. Studies, notifications (Sun 13 – Mon 14)

- [x] Studies with frozen criteria and tape split (MN-SD-1 to MN-SD-3); findings
      (MN-SD-4 to MN-SD-6); read-only share link (MN-SD-7). (The share page in the web app
      and the "findings published" notification wait for sections 9 and 8's outbox.)
- [x] Outbox written atomically (MN-NT-1), Queue delivery with retries (MN-NT-2), rate limits
      (MN-NT-3), link check (MN-NT-4), signed webhooks (MN-NT-5); crash test at every write.
- [x] In-app inbox over SSE, Telegram bot, webhooks, watches on live ticks. (Watches fire
      from `WatchService.onTick`; the recorder in section 5 must call it for each new frame.)

## 9. Web app (Mon 14)

- [x] Vite + React app in `web/`, built into the Worker's static assets, deployed on Cloudflare
      (https://cognis.thrila.dev, 2026-12-11).
- [x] Run view and compare view first, then pools & tapes, scenario builder, strategies,
      connect-an-agent, home.
      Scenario builder draws new scenarios (lanes, drag, keys 1–5, undo, save through
      create_scenario); editing a saved one is not built. States per screen:
      docs/web-states.md (3 gaps left). Spec check: docs/web-spec-audit.md.
- [x] "Data by Coingecko API" footer on every page and a label on every chart.
- [x] Public site from the web rewrite (home, sample tapes, docs) combined with the workspace
      under `/app`; one Tailwind 4 theme with the logo's lime accent; MCP configs use the
      page's own origin (2026-12-13).
- [ ] Live forward-test mode streaming one message per tick.
      Forward tests are built: `start_run` with `live: true` on a recording tape, `get_run`
      shows the report so far, `stop_run` or the tape ending closes it on its exact window; the
      run view shows it live (3 s refresh) with Stop run. Not built: a push stream per tick
      (agents and the web poll); re-replaying the window every tick would cost Worker CPU.

## 10. Sign-in with GitHub and Google (Mon 14)

- [x] Users can hold a GitHub or Google identity beside a wallet (migration; one user per
      identity; DAO tests).
- [x] OAuth 2.0 authorization-code flow with `state` and PKCE (S256) for both providers: the
      state is single-use and expires; the callback never trusts anything but the provider's
      token exchange and user endpoint.
- [x] The callback hands the web app a single-use ticket, never an API key in a URL; the app
      swaps the ticket for a key (only key hashes are stored, MN-API-3).
- [x] Sign-in page: "Continue with GitHub" and "Continue with Google" buttons, shown only
      when that provider is configured; errors in text.
- [x] OAuth apps registered with GitHub and Google for cognis.thrila.dev; client ids and
      secrets set with `wrangler secret`.
- [ ] Checked live: both providers sign in on cognis.thrila.dev and the key works.
      (Both providers are listed live and a forged ticket gets 401; the full click-through
      needs the owner's own GitHub and Google accounts.)

## 11. Make sure everything works (Mon 14)

- [x] End-to-end on the live site: sign in, create a strategy, run it on the recorded tape,
      compare runs, a study, a forward test on the recording tape, notifications, watches.
- [ ] Web app screens checked on the live site (keyboard, dark mode, 320 px).
      (Home, sign-in, privacy and terms checked at 320 px and by keyboard; the signed-in
      screens were checked locally, not yet live.)
- [ ] Telegram webhook set to the live host, and a message delivered.
      (Webhook set with its secret token; delivery needs the owner to link a chat.)
- [ ] Claude writes and runs a strategy through MCP against the live site (section 7).

## 12. Ship (Tue 15)

- [x] README with setup; key scan of the repo and git history.
- [x] `npm audit --omit=dev --audit-level=high` passes.
- [ ] Demo video; submit.
      (Video recorded: design/record-demo.mjs and design/demo-music.py; submit is the owner's.)
