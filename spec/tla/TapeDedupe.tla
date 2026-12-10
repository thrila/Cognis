---------------------------- MODULE TapeDedupe ----------------------------
(***************************************************************************)
(* Design for storing trades from two overlapping sources on one tape.     *)
(*                                                                         *)
(* SPEC.md, Tape recorder:                                                 *)
(*   MN-TR-5  A trade with the same tx hash and pool is never stored twice *)
(*            (stream and REST backfill overlap).                          *)
(*                                                                         *)
(* The recorder Durable Object handles stream messages and backfill        *)
(* responses. Every Postgres call is an await, and the DO lets other       *)
(* events in while it waits, so the two handlers interleave. Each source   *)
(* may also hand the same trade over more than once.                       *)
(*                                                                         *)
(* One pool. Trades t1 and t2 are two different swaps in the same          *)
(* transaction (an arbitrage bot can do this); t3 is in another            *)
(* transaction.                                                            *)
(*                                                                         *)
(* Switches:                                                               *)
(*   AtomicInsert = FALSE    SELECT to check, await, then INSERT           *)
(*   KeyIncludesIndex = FALSE  dedupe key is (tx hash, pool) as MN-TR-5    *)
(*                           says, without the swap's index in the tx      *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS AtomicInsert, KeyIncludesIndex, MaxCopies

Trades == {"t1", "t2", "t3"}
Sources == {"stream", "backfill"}

TxOf(t) == IF t = "t3" THEN "tx2" ELSE "tx1"
Key(t) == IF KeyIncludesIndex THEN t ELSE TxOf(t)

VARIABLES copies,  \* copies[s][t]: deliveries of t still to come from source s
          hpc,     \* hpc[s]: idle, or checked (broken variant)
          cur,     \* cur[s]: trade source s is handling
          seen,    \* seen[s]: what source s's SELECT found
          stored   \* stored[t]: rows on the tape for trade t

vars == <<copies, hpc, cur, seen, stored>>

TypeOK ==
  /\ copies \in [Sources -> [Trades -> 0..MaxCopies]]
  /\ hpc \in [Sources -> {"idle", "checked"}]
  /\ cur \in [Sources -> Trades \cup {"none"}]
  /\ seen \in [Sources -> BOOLEAN]
  /\ stored \in [Trades -> Nat]

(* Each source delivers each trade 1..MaxCopies times (duplicates).        *)
Init ==
  /\ copies \in [Sources -> [Trades -> 1..MaxCopies]]
  /\ hpc = [s \in Sources |-> "idle"]
  /\ cur = [s \in Sources |-> "none"]
  /\ seen = [s \in Sources |-> FALSE]
  /\ stored = [t \in Trades |-> 0]

KeyPresent(t) == \E u \in Trades : stored[u] > 0 /\ Key(u) = Key(t)

Take(s, t) == copies' = [copies EXCEPT ![s][t] = @ - 1]

(* INSERT ... ON CONFLICT (tape, pool, key) DO NOTHING                     *)
InsertAtomic(s, t) ==
  /\ AtomicInsert
  /\ hpc[s] = "idle"
  /\ copies[s][t] > 0
  /\ Take(s, t)
  /\ stored' = IF KeyPresent(t) THEN stored
               ELSE [stored EXCEPT ![t] = @ + 1]
  /\ UNCHANGED <<hpc, cur, seen>>

(* Broken: SELECT ... then await ...                                       *)
Check(s, t) ==
  /\ ~AtomicInsert
  /\ hpc[s] = "idle"
  /\ copies[s][t] > 0
  /\ Take(s, t)
  /\ seen' = [seen EXCEPT ![s] = KeyPresent(t)]
  /\ cur' = [cur EXCEPT ![s] = t]
  /\ hpc' = [hpc EXCEPT ![s] = "checked"]
  /\ UNCHANGED stored

(* ... then INSERT if the SELECT found nothing.                            *)
Insert(s) ==
  /\ hpc[s] = "checked"
  /\ cur[s] \in Trades
  /\ stored' = IF seen[s] THEN stored
               ELSE [stored EXCEPT ![cur[s]] = @ + 1]
  /\ hpc' = [hpc EXCEPT ![s] = "idle"]
  /\ cur' = [cur EXCEPT ![s] = "none"]
  /\ UNCHANGED <<copies, seen>>

Next ==
  \/ \E s \in Sources, t \in Trades : InsertAtomic(s, t) \/ Check(s, t)
  \/ \E s \in Sources : Insert(s)

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
(* MN-TR-5: no trade is on the tape twice.                                 *)
TradeStoredOnce == \A t \in Trades : stored[t] <= 1

(* The tape must also keep every real trade (SPEC.md: "append every trade  *)
(* event"). Checked once both sources have delivered everything.           *)
Drained ==
  /\ \A s \in Sources, t \in Trades : copies[s][t] = 0
  /\ \A s \in Sources : hpc[s] = "idle"

NoTradeDropped == Drained => \A t \in Trades : stored[t] >= 1
=============================================================================
