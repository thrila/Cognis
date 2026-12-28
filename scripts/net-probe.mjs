#!/usr/bin/env node
// Network probe for the endpoints Cognis depends on (docs/PERFORMANCE.md).
// Public endpoints only: no keys, no credentials, no trades. Each request uses a fresh
// connection, so times include DNS, TCP, TLS and the first byte; they are samples, not a benchmark.
// Usage: node scripts/net-probe.mjs [--json]

const PROBES = [
  { name: "cognis https trace", url: "https://cognis.thrila.dev/cdn-cgi/trace" },
  { name: "cognis guide", url: "https://cognis.thrila.dev/api/v1/guide" },
  { name: "cognis tapes (401 expected)", url: "https://cognis.thrila.dev/api/v1/tapes" },
  { name: "cloudflare www", url: "https://www.cloudflare.com/" },
  { name: "garuda markets", url: "https://garuda.markets/" },
  { name: "coingecko ping", url: "https://api.coingecko.com/api/v3/ping" },
  { name: "raydium pools", url: "https://api-v3.raydium.io/pools/info/mint?mint1=So11111111111111111111111111111111111111112&mint2=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&poolType=all&poolSortField=default&sortType=desc&pageSize=5&page=1" },
  { name: "meteora dlmm pools", url: "https://dlmm.datapi.meteora.ag/pools?page_size=3&sort_by=volume_24h%3Adesc" },
  { name: "jupiter recent tokens", url: "https://lite-api.jup.ag/tokens/v2/recent" },
  {
    name: "solana public rpc health",
    url: "https://api.mainnet-beta.solana.com",
    init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }) },
  },
];

async function probeOne(p) {
  const started = performance.now();
  try {
    const res = await fetch(p.url, { ...p.init, signal: AbortSignal.timeout(20_000), redirect: "manual" });
    const headersMs = performance.now() - started;
    await res.arrayBuffer();
    const totalMs = performance.now() - started;
    return { name: p.name, status: res.status, headers_ms: Math.round(headersMs), total_ms: Math.round(totalMs) };
  } catch (error) {
    return { name: p.name, status: null, error: String(error?.message ?? error), total_ms: Math.round(performance.now() - started) };
  }
}

const results = [];
for (const p of PROBES) results.push(await probeOne(p));

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    const status = r.status === null ? `ERR ${r.error}` : String(r.status);
    console.log(`${r.name.padEnd(30)} ${status.padEnd(8)} ${String(r.total_ms).padStart(6)} ms` + (r.headers_ms === undefined ? "" : `  (headers ${r.headers_ms} ms)`));
  }
}
