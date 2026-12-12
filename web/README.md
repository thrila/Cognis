# Cognis web app

The marketing page and agent workspace, served as a static SPA by the Cognis Worker
(`wrangler.jsonc` points `assets.directory` at `web/dist`). `/api/*` and `/mcp*` go to the
Worker first; every other path falls back to `index.html` for client-side routing.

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

Copy `web/.env.example` to `web/.env` and fill the public values. Everything in a `VITE_`
variable is inlined into the browser bundle, so never put a server secret there.

| Variable | Purpose |
| --- | --- |
| `VITE_PRIVY_APP_ID` | Privy app id. Blank keeps the app fully readable with accounts disabled. |
| `VITE_API_BASE` | Optional API origin for dev/preview. Blank uses the same origin. |

The app is readable without an account, a wallet or a key. Accounts are needed only for
actions that touch user data. A session key pasted on `/keys` is kept in `sessionStorage`
for the tab, never in `localStorage`.

Sign-in is email, X (Twitter) or a Solana wallet. Privy creates a managed Solana wallet for
email/X accounts; the key is minted with the existing SIWS challenge/verify API rather than a
new identity endpoint. Privy is loaded on demand as a sibling of the public app, so a bad app
id, blocked vendor script or offline chunk disables accounts without taking the pages down.

## Layout

- `src/pages/` — landing, sample tapes, docs, keys, not found.
- `src/components/landing/` — hero, token rail, two-worlds chart, feature tiles, steps, close.
- `src/components/charts/` — Chart.js equity chart plus its accessible data table.
- `src/components/layout/` — header, fixed 50vh footer reveal, page scroll manager.
- `src/auth/` — auth context, on-demand Privy host, auth gate.
- `src/lib/` — env/schema parsing, API client, session key, formatting, base58.
- `src/data/demo.ts` — fixed illustrative fixtures, always labelled "Simulated".
- `scripts/brand.py` — regenerates the marks, wordmarks, favicon, Apple icon and OG card
  from `brand/cognislogo-source.png`; `public/brand/` holds the generated output.

Every chart says "Simulated", and the footer credits CoinGecko on every page. The accent is
the logo green `#AEF244` on neutral surfaces.
