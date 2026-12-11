# Handoff for the second agent

> **Status, 2026-12-11:** no second agent joined. The first agent has taken back the tape
> recorder (section 5) and the web app (section 9) and builds them on `feat/recorder` and
> `feat/web`. Each area branch is merged into `chore/cloudflare-foundation` once
> `npm run check` passes. If you join now, ask before starting either area. The rest of this
> note still describes the rules and contracts. One correction: CoinGecko's `OnchainTrade`
> stream carries no swap index. See the MN-TR-5 entry in RELIABILITY-LOG.md and checklist
> section 0.

You are joining a build that is already under way. Read this file first, then do what it
says. It was written on 2026-12-11 by the agent that built the foundation and the core.

## Read before you write any code

1. `AGENTS.md`: the reliability rules. They are hard rules, not style advice: spec first,
   zod at every boundary, no `as` / `!` / `any`, injected `Clock` / `Random`, a fast-check
   property per module, Stryker on changed core modules, and a `RELIABILITY-LOG.md` entry for
   every change.
2. `SPEC.md`: what each feature must do and must never do. The MN-* ids are what your tests
   name. Only the owner changes SPEC.md; propose changes in your log entries.
3. `docs/CHECKLIST.md`: build order and status.
4. `docs/mvp-spec.md` and `docs/ui-spec.md`: product and UI background.
5. `spec/tla/README.md`: the concurrency designs TLC has checked. Build to them.

## Use branches. Always.

- Never commit to `main`, and never commit to `chore/cloudflare-foundation` (the other
  agent's branch).
- Branch from `chore/cloudflare-foundation` until it is merged into `main`; after that, from
  `main`. One branch per area, e.g. `feat/recorder` and `feat/web`:
  `git fetch origin && git switch -c feat/recorder origin/chore/cloudflare-foundation`
- Commit small, one logical change per commit, Conventional Commits 1.0.0 (`feat(recorder):
  ...`), body says why. Commit as each change passes `npm run check`; do not batch.
- Push your branch after each commit. The GitHub CLI is not installed on this machine, so open
  pull requests with the compare link, targeting `chore/cloudflare-foundation`:
  `https://github.com/thrila/Cognis/compare/chore/cloudflare-foundation...<your-branch>`
- Never force-push, never merge a pull request, never skip hooks, never commit secrets.
- To pick up the other agent's newer work, rebase your branch onto
  `origin/chore/cloudflare-foundation` before you push a shared change.

## Who owns what

Two agents edit this repo at once. Stay inside your files so you never edit the same file.

| Area | Owner | Files |
| --- | --- | --- |
| Core engine, reports, CLI, Wrangler config, layer lint rule | first agent | `src/core/**`, `src/model/**`, `wrangler.*`, `lint/**` |
| D1 DAOs, repositories, services, Hono API, MCP, per-key DO, studies, notifications, Solana | first agent | `src/dao/**`, `src/repository/**`, `src/service/**`, `src/controller/**`, `src/wiring/**`, `src/do/**`, `migrations/**` |
| **Tape recorder** (checklist section 5) | **you** | `src/recorder/**`, `src/platform/coingecko*.ts`, their tests |
| **Web app** (checklist section 9) | **you** | `web/**` |
| Shared, edit with care | both | `RELIABILITY-LOG.md` (add your entries at the top of "Entries"; on a merge conflict keep both), `docs/CHECKLIST.md` (tick only your items), `package.json` / `package-lock.json` (add dependencies in their own commit; on a lockfile conflict rerun `npm install` and commit the result) |

If you need a change in a file you do not own (for example a field on `TapeBar`), do not make
it. Write what you need in your log entry and in your PR description, and tell the owner.

## Contracts you build against

- **Recorder output** must be `TapeFrame` / `TapeBar` from `src/core/tape.ts`: one frame per
  1-second tick, one bar per pool, reserves as `TokenAmount` (bigint base units), `quoteUsd`
  as an exact `Ratio` (micro-USDC per quote base unit), volumes as `Fraction`, and
  `lastUpdateTick`. Amounts are never floats. CoinGecko numbers arrive as JSON floats: parse
  them with zod into decimal strings, then use `fractionFromNumber` (`src/model/decimal.ts`)
  or string parsing, never float arithmetic.
- **Trades** are deduped on (tape, pool, tx hash, swap index) with a single
  `INSERT ... ON CONFLICT DO NOTHING`, never select-then-insert (`spec/tla/TapeDedupe.tla`).
  Nobody has yet checked whether CoinGecko's `OnchainTrade` carries a swap index; find out
  first, and if it does not, derive one the same way for stream and backfill.
- **Database** is D1 (SQLite). There are no interactive transactions: each unit of work is
  one atomic `batch()` of conditional SQL. Finished tapes go to R2. Migrations live in
  `migrations/` (first agent); ask for the `trades` and `tape_ticks` tables you need.
- **Web app**: Vite + React + TypeScript + Tailwind + TradingView Lightweight Charts, served
  as static assets by the same Worker as the API. The API is not built yet: put the client in
  `web/src/api/` behind an interface with a mock that returns data shaped like `Report`
  (`src/core/report.ts`) and `RunResult` (`src/core/engine.ts`), and swap in the real
  client later. Every page shows "Data by Coingecko API" in the footer and on every chart.
  Run view and compare view come first.

## Facts that will save you time

- Windows, Git Bash. Node 22.13. npm installs are slow here; run them in the background.
- `npm run check` = `tsc -p .` (TypeScript 7 / tsgo) + type-aware oxlint + vitest. It must pass
  before every commit.
- Imports use `.js` extensions (`import { x } from "./y.js"`): AGENTS.md mandates
  `"module": "NodeNext"`, which requires them. Target is ES2022, so no `findLast` etc.
- TypeScript 7 no longer loads `@types/*` by itself; `tsconfig.json` lists `"types": ["node"]`.
  The web app gets its own tsconfig in `web/`.
- `eval`, `new Function` and `import()` are banned by lint (strategies must never run as
  code).
- Shared test generators (random tapes, shocks, strategies) are in `test/fixtures.ts`.
- Stryker is slow because the property tests are heavy: run it on your own files only,
  e.g. `npx stryker run --mutate "src/recorder/**/*.ts"`, in the background. The break
  threshold is 80%.
- TLC (TLA+) is at `C:\tools\toolbox\tla2tools.jar`; `bash spec/tla/check.sh` runs every
  model. Add a model before writing anything with more than one writer (the recorder's
  stream-plus-backfill path already has one: `TapeDedupe`).
- Secrets (CoinGecko key, devnet keypair) only in `.dev.vars` locally (git-ignored) and
  `wrangler secret` in production. Never in code, logs or commits.
- Deadline: 15 Dec 2026, 23:59 UTC. The owner wants work to keep moving without stopping to
  re-confirm; note open questions in the log and carry on.

## Open questions only the owner can answer

- The CoinGecko API key and the plan's monthly credits (needed before the recorder can run
  for real; build and test against fakes until then).
- The "Must never" lists in SPEC.md are not yet confirmed except the three TLC findings.
