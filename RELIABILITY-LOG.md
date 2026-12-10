# Reliability log

One entry per change, newest first. The rules for this log are in `AGENTS.md`, section 14.
Copy the template for each entry. Escapes (bugs found after a change was marked done) get
their own entry, with **Type: escape**.

## Template

```
### YYYY-MM-DD — short title of the change
- **Type:** feature | fix | setup | escape
- **Spec:** SPEC.md section(s) touched; owner confirmed: yes / no / not needed
- **Gates and what each caught:**
  | Gate | Ran? | Caught | Details |
  | --- | --- | --- | --- |
  | tsc (tsgo) | yes/no | n | e.g. TS2532 at src/x.ts:12, unhandled undefined |
  | oxlint | | | |
  | zod parse at boundary | | | |
  | property tests (fast-check) | | | include seed and shrunk counterexample |
  | reference model (fc.commands) | | | |
  | race test (fc.scheduler) | | | |
  | crash / fault tests | | | |
  | Stryker | | | score, and surviving mutants worth noting |
  | npm audit | | | |
- **Shown to fail on a planted bug:** which tests, and how (mutant killed / broken by hand)
- **Rules bent or disabled:** rule, location, reason (or "none")
- **Not verified:** what, and why
- **Time:** total, and time lost to tooling
- **Proposed spec changes:** (or "none")
```

## For escapes

```
### YYYY-MM-DD — escape: what went wrong
- **Type:** escape
- **Found by:** later test / owner / in use
- **Introduced in:** the change entry above where it entered
- **Should have been caught by:** gate, and why it was not (missing test, narrow generator, ...)
- **Fix and new check:** the test that now covers it
```

## Entries

### 2026-12-10 — build checklist for Cloudflare (docs only)
- **Type:** setup
- **Spec:** none touched. Added `docs/CHECKLIST.md`: build order, Cloudflare platform choices
  (Hono on Workers, Durable Objects for the recorder, live runs and per-key limits, Postgres via
  Hyperdrive, R2 for finished tapes, Queues for delivery) and the victorique-architecture
  layers. Owner confirmed: not needed for the checklist; the "Must never" lists are still
  unconfirmed and listed as an open decision.
- **Gates and what each caught:** none ran; no code.
- **Shown to fail on a planted bug:** none; no tests.
- **Rules bent or disabled:** none.
- **Not verified:** Durable Object outbound WebSocket lifetime under alarms, Hyperdrive
  latency from Workers, and R2 read time for a tape-day are assumptions until measured.
- **Time:** about 20 minutes.
- **Proposed spec changes:** none to AGENTS.md.

### 2026-12-10 — spec: real-time ingestion over CoinGecko WebSocket (docs only)
- **Type:** setup
- **Spec:** SPEC.md "Tape recorder" rewritten stream-first (OnchainTrade, OnchainOHLCV 1 s,
  OnchainPoolStats), 1-second ticks, REST reserve anchors with roll-forward and drift flag,
  credit budgeting; MN-TR-3 reworded, MN-TR-4 replaced, MN-TR-5 to MN-TR-7 added.
  `docs/mvp-spec.md` matched. Owner confirmed: no.
- **Gates and what each caught:** none ran; no code yet. MN-TR-5 (dedupe across stream and
  backfill) is a candidate for `fc.scheduler` with reordered and duplicated messages; the
  reconnect path needs fault-injecting fakes for the socket (AGENTS.md section 9).
- **Shown to fail on a planted bug:** none; no tests exist yet.
- **Rules bent or disabled:** none.
- **Not verified:** the plan's monthly credit allowance and whether `OnchainTrade` payloads
  carry base and quote amounts for every Solana DEX; check against CoinGecko docs and a live
  socket on day 1.
- **Time:** about 15 minutes.
- **Proposed spec changes:** none to AGENTS.md.

### 2026-12-10 — spec: studies and findings, network fees (docs only)
- **Type:** setup
- **Spec:** SPEC.md: new section "Studies and findings" (MN-SD-1 to MN-SD-7); "Shadow pools and
  fills" now charges network fees and an optional sandwich haircut. `docs/mvp-spec.md` and
  `docs/ui-spec.md` updated to match. Owner confirmed: no.
- **Gates and what each caught:** none ran; no code yet. MN-SD-1 to MN-SD-3 are candidates for
  a reference model with `fc.commands` (study state machine); MN-SD-4 and MN-SD-5 for
  properties over generated studies.
- **Shown to fail on a planted bug:** none; no tests exist yet.
- **Rules bent or disabled:** none.
- **Not verified:** nothing was run. The 5,000-lamport base fee is Solana's per-signature fee
  as commonly documented; confirm against current Solana docs before coding.
- **Time:** about 20 minutes.
- **Proposed spec changes:** none to AGENTS.md.

### 2026-12-10 — product specs and SPEC.md feature sections (docs only)
- **Type:** setup
- **Spec:** SPEC.md: added shared representation decisions and nine feature sections (tape
  recorder, shadow pools and fills, scenarios, strategies, runs, reports, agent API,
  notifications, Solana anchoring); added `docs/mvp-spec.md` and `docs/ui-spec.md`. Owner
  confirmed: no (every section marked "not yet").
- **Gates and what each caught:**
  | Gate | Ran? | Caught | Details |
  | --- | --- | --- | --- |
  | tsc (tsgo) | no | — | no code yet |
  | oxlint | no | — | no code yet |
  | zod parse at boundary | no | — | specified for every boundary; nothing to run |
  | property tests (fast-check) | no | — | each MN-* line is written to become one |
  | reference model (fc.commands) | no | — | planned for shadow pools/fills and runs |
  | race test (fc.scheduler) | no | — | planned for run limits (MN-RU-4, MN-API-4) and notifications (MN-NT-3) |
  | crash / fault tests | no | — | planned for the notification outbox (MN-NT-1) |
  | Stryker | no | — | no code yet |
  | npm audit | no | — | no dependencies yet |
- **Shown to fail on a planted bug:** none; no tests exist yet.
- **Rules bent or disabled:** none. Product docs changed the web app from Next.js to Vite +
  React because Next.js's build type-check uses the TypeScript JavaScript API (AGENTS.md,
  Stack section).
- **Not verified:** nothing in this change was run; the "must never" lists need the owner's
  confirmation before features are built on them. CoinGecko endpoint fields and rate limits
  are still to be checked against the docs.
- **Time:** about 1 hour of spec writing; no tooling time.
- **Proposed spec changes:** none to AGENTS.md.
