# TLA+ designs

Designs for the parts of Cognis with more than one writer, checked with TLC (AGENTS.md
section 11). TLC checks the design, not the TypeScript; the `fc.commands` reference models
and `fc.scheduler` tests connect the two.

## Scope

These models check that a design keeps the "Must never" rules in `SPEC.md` under every
interleaving and crash point within small bounds. They do not show that the rules are the
right rules (only the owner can), and they do not cover anything outside the bounds in each
`.cfg` file.

## Run

```
bash spec/tla/check.sh
```

Needs Java and `tla2tools.jar` (TLC 2.19 was used); set `TLA2TOOLS` to its path if it is not
at `C:\tools\toolbox\tla2tools.jar`. Each model has one `.ok.cfg`, the design we will build,
which must pass, and one or more broken variants, which must fail on a named invariant. The
broken variants show each invariant can fail; a check that cannot fail is not evidence.

## Models

| Model | Rules | Design that passes | Broken variants and what TLC finds |
| --- | --- | --- | --- |
| `RunLimits` | MN-RU-3, MN-RU-4 | Per-key Durable Object reserves a slot and the idempotency key in one step; lease expiry asks Postgres whether the run row exists before freeing the slot | `nonatomic`: check, await, increment over-admits (MN-RU-4). `noreconcile`: a Worker crash after the Postgres write, then lease expiry, frees the key and the slot of a live run: a retry creates a second run (MN-RU-3) and admits a run over the limit (MN-RU-4) |
| `Outbox` | MN-NT-1, MN-NT-2 | Notification and delivery rows in one transaction; delivery claimed with a lease and a fencing token; start-send and mark-sent are conditional on the token; a send times out before its lease expires | `nonatomic`: a crash between the two inserts, then an agent retry that dedupes into the orphan, returns an id with no delivery row (MN-NT-1). `unfenced`: a stale Worker records sent while another holds the lease, which then sends again (MN-NT-2) |
| `TapeDedupe` | MN-TR-5 | `INSERT ... ON CONFLICT DO NOTHING` on (tape, pool, tx hash, swap index) | `checktheninsert`: SELECT, await, INSERT from stream and backfill stores a trade twice (MN-TR-5). `txpoolkey`: deduping on (tx hash, pool), as MN-TR-5 is worded, drops the second swap of a transaction that swaps the pool twice |

## Findings

The owner accepted all three on 2026-12-10, and they are now in `SPEC.md` (Tape recorder
MN-TR-5, Runs "Must", Notifications "Must").

1. **MN-TR-5 as worded drops real trades.** A transaction can contain two swaps in one pool.
   The dedupe key needs the swap's position in the transaction as well. Whether CoinGecko's
   `OnchainTrade` carries such an index is not yet checked.
2. **MN-NT-2 depends on time.** It holds only if every send is cut off by a timeout shorter
   than the delivery lease. Without that, no fencing on our side stops a late send from a
   stalled Worker; only the receiver de-duplicating on the notification id does, which the
   second half of MN-NT-2 already requires.
3. **Run leases must reconcile.** The per-key Durable Object must never free a slot on lease
   expiry without first checking Postgres for the run row.
