# Cognis web app

The public site and the workspace, served as a static SPA by the Cognis Worker
(`wrangler.jsonc` points `assets.directory` at `web/dist`). `/api/*` and `/mcp*` go to the
Worker first; any other path that is not a file gets `shell.html` from the Worker, for client-side routing.

## Run it

```sh
npm install
npm run web:dev        # http://127.0.0.1:5173, proxying /api and /mcp to :8787
npm run web:check      # tsgo + oxlint + vitest
npm run web:build      # writes web/dist
```

Run `wrangler dev` in another terminal if you want the live API and guide. Without it the
public pages use the checked-in sample data and the live panels show their offline state.

## Configuration

Copy `web/.env.example` to `web/.env` if you need `VITE_API_BASE` (an API origin for dev or
preview). Everything in a `VITE_` variable is inlined into the browser bundle, so never put a
server secret there.

The public pages are readable without an account. The workspace under `/app` needs sign-in:
GitHub, Google, a Solana wallet, or a pasted API key. The key is kept in memory with
`sessionStorage` as the only persisted copy (SPEC.md MN-WEB-2), so it ends with the tab.

## Layout

- `src/pages/` — public pages (landing, sample tapes, docs, privacy, terms, not found) and the
  workspace screens (runs, run view, compare, library, scenario builder, connect, sign-in).
- `src/App.tsx` — the public pages (`src/pages/routes.tsx`); `src/Workspace.tsx` — the `/app` shell, one script per
  screen. Both are routed by `src/platform/router.ts`.
- `src/draw` — the last step of the build: draws the public pages into `dist`, so they can be read before any script
  loads. A new public page goes in `DRAWN_PAGES`. `public/_redirects` shows `front.html` at `/`.
- `src/components/landing/` — hero, token rail, two-worlds chart, feature tiles, steps, close.
- `src/components/charts/` — Chart.js equity chart plus its accessible data table.
- `src/components/layout/` — header, fixed 50vh footer reveal, page scroll manager.
- `src/lib/` — the public pages' env/schema parsing, API client and formatting.
- `src/api/`, `src/hooks/`, `src/domain/` — the workspace's API client, data hooks and pure
  logic (including `domain/mcp.ts`, the MCP configs built from the page's origin).
- `src/data/demo.ts` — fixed illustrative fixtures, always labelled "Simulated".
- `scripts/brand.py` — regenerates the marks, wordmarks, favicon, Apple icon and OG card
  from `brand/cognislogo-source.png`; `public/brand/` holds the generated output.

Every chart says "Simulated", and the footer credits CoinGecko on every page. The accent is
the logo green `#AEF244` on neutral surfaces.
