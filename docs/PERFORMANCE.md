# Network and execution performance check

Date: 2026-12-28. Measured from the owner's machine in Lagos, Nigeria (IP 105.118.4.191).
Cloudflare's `/cdn-cgi/trace` reported colo **CDG** (Paris): this connection reaches no
African Cloudflare edge. The machine was busy (load average above 10) and these are single
`curl`/`fetch` samples on fresh connections, not a benchmark. Read them as orders of
magnitude and as a reason to measure again with `scripts/net-probe.mjs` under quiet
conditions and from more than one network.

## What was measured

| Endpoint | Status | Time (total) | Notes |
| --- | --- | --- | --- |
| `cognis.thrila.dev/cdn-cgi/trace` | 200 | 2.17 s TTFB | conn 1.36 s, TLS 1.78 s: the edge itself is slow to reach |
| `cognis.thrila.dev/api/v1/guide` | 200 | 6.87 s cold; 2.84 s TTFB | warm call 3.17 s |
| `cognis.thrila.dev/api/v1/tapes` | 401 | 3.18 s | 166 bytes: the wait is the round trip, not the payload |
| `cognis.thrila.dev` static favicon | 200 | 2.6–9.1 s | first connection expensive; CDN hit still slow |
| `*.workers.dev` static favicon | 200 | 4.64 s | |
| `www.cloudflare.com` | 200 | 2.3 s TTFB | |
| `garuda.markets` | 200 | 0.72 s | |
| Solana public RPC | 200 | 0.90 s | |
| `api.coingecko.com/api/v3/ping` | 200 | 1.22 s | |
| `api-v3.raydium.io` pools list | 200 | 2.0 s (all), 5.9 s (standard) | used by `get_pool_edge` |
| `dlmm.datapi.meteora.ag/pools` | 200 | 1.9–4.0 s | page of 3–10 pools; replaced the old `dlmm-api` path, which now answers 404 |
| `lite-api.jup.ag/swap/v1/quote` | 200 | 3.04 s | |
| `lite-api.jup.ag/tokens/v2/recent` | 200 | 3.24 s | |
| `api.helius.xyz` | 401 | 9.9 s | slowest of all, before any body |

The earlier `dlmm-api.meteora.ag/pair/all`, `/pair/all_by_groups` and `/pair/...` paths were
all 404; the current base URL (`https://dlmm.datapi.meteora.ag`, docs 2026-12-28) answers
`/pools` with `filter_by`, `sort_by`, `page_size` and `page`.

Local dev servers on `:8790` (Worker/workerd) and `:5173` (Vite) were not listening when
probed, so there is no local-server timing in this table.

## What this means

- **The network dominates every request from here.** A cold HTTPS connection to Cloudflare
  costs about 1.4–1.8 s (TCP + TLS) and the first byte about 2.2–2.8 s. A 166-byte 401 took
  over 3 s. Server CPU is not the bottleneck for a Lagos user on a fresh connection.
- **There is no Cloudflare edge in Lagos (as seen from here).** Traffic goes to Paris, so
  every request pays a Europe round trip. Cloudflare Workers execute in the colo nearest the
  caller, which is CDG for this network.
- **`get_pool_edge` adds two concurrent venue calls.** Meteora answers in 1.9–4.0 s and
  Raydium in about 2–8 s from this connection (25-pool pages reached the old 8 s timeout
  on a loaded machine), so each feed has a 15 s timeout and no retry, and the service asks
  for 12 pools per orientation. A call
  therefore waits for the slower venue, roughly 2–4 s here; if one venue fails the other's
  answer is still returned and the failure is listed in `unavailable`.
- **Reusing a connection would help most.** These samples opened a fresh connection per
  request. An MCP client or web app that keeps HTTP/2/3 connections alive avoids most of the
  TLS cost on later calls; the single-shot figures above are the worst case.
- **Execution latency is not measurable here yet.** Cognis has no live order path; the only
  execution is the paper engine and the read-only pool signal tool. The executor's own CPU
  time was not benchmarked (the machine was loaded by other jobs). Anything claiming
  low-latency execution would need a host near the RPC/validator and a dedicated RPC, plus
  priority fees or bundles — none of which is built or promised here.

## Suggested follow-ups (not done in this change)

1. Run `node scripts/net-probe.mjs` from Lagos and from at least one other location at
   different times of day; compare with `curl` connection reuse.
2. Add timings to the web client for its own API calls, or a small speed check page, so the
   site's own users report real latency instead of guesses.
3. When a live RPC is chosen, benchmark it from the deployment region (not from a laptop)
   and compare direct RPC versus a provider with regional endpoints.
4. Consider keeping the pool signal answer warm (short cache per pair) so repeated calls do
   not pay two venue round trips each time.

The probe used for the numbers above is reproducible with `scripts/net-probe.mjs` (public
endpoints only; no keys or credentials).
