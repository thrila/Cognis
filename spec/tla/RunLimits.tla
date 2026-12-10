---------------------------- MODULE RunLimits ----------------------------
(***************************************************************************)
(* Design for start_run limits on one API key.                             *)
(*                                                                         *)
(* SPEC.md, Runs:                                                          *)
(*   MN-RU-3  Two starts with the same idempotency_key never create two    *)
(*            runs.                                                        *)
(*   MN-RU-4  A key never has more than Limit runs active at once, under   *)
(*            any interleaving of concurrent start_run calls.              *)
(*                                                                         *)
(* Design (docs/CHECKLIST.md section 1): one Durable Object per API key    *)
(* holds the slot count and the idempotency map. A request first reserves  *)
(* a slot in the DO, then the Worker writes the run row to Postgres, then  *)
(* the run starts. The Worker can crash after the Postgres write and       *)
(* before the DO hears about it, so a reservation has a lease; when the    *)
(* lease expires the DO must decide whether the slot is still in use.      *)
(*                                                                         *)
(* Two switches select broken variants, so TLC can show the checks fail:   *)
(*   AtomicReserve = FALSE   check and increment are separate steps, as in *)
(*                           "if (n < 5) { await ...; n++ }"                *)
(*   ReconcileOnExpire = FALSE  an expired lease frees the slot without    *)
(*                           asking Postgres whether the run exists        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Requests,          \* concurrent start_run calls on one key
          IdemKeys,          \* idempotency keys the calls may carry
          NoKey,             \* model value: the call carries no key
          Limit,             \* concurrent run limit (5 in SPEC.md)
          AtomicReserve,
          ReconcileOnExpire

VARIABLES key,      \* key[r]: idempotency key carried by request r
          pc,       \* pc[r]: where request r is
          slots,    \* slot count held in the DO
          owner,    \* owner[k]: request that owns idempotency key k, or NoOwner
          seen,     \* seen[r]: slot count read by r (non-atomic variant only)
          created,  \* requests whose run row exists in Postgres
          running   \* requests whose run is active

vars == <<key, pc, slots, owner, seen, created, running>>

NoOwner == "free"

States == {"start", "checked", "reserved", "running", "done",
           "rejected", "duplicate", "failed", "lost"}

TypeOK ==
  /\ key \in [Requests -> IdemKeys \cup {NoKey}]
  /\ pc \in [Requests -> States]
  /\ slots \in Nat
  /\ owner \in [IdemKeys -> Requests \cup {NoOwner}]
  /\ seen \in [Requests -> Nat]
  /\ created \subseteq Requests
  /\ running \subseteq Requests

Init ==
  /\ key \in [Requests -> IdemKeys \cup {NoKey}]
  /\ pc = [r \in Requests |-> "start"]
  /\ slots = 0
  /\ owner = [k \in IdemKeys |-> NoOwner]
  /\ seen = [r \in Requests |-> 0]
  /\ created = {}
  /\ running = {}

KeyTaken(r) == key[r] # NoKey /\ owner[key[r]] # NoOwner

Claim(r) == IF key[r] = NoKey THEN owner
            ELSE [owner EXCEPT ![key[r]] = r]

Release(r) == IF key[r] = NoKey THEN owner
              ELSE [owner EXCEPT ![key[r]] = NoOwner]

(* Correct design: one DO step checks the key, checks the count and takes  *)
(* the slot. The DO's input gate keeps other requests out while it runs.   *)
ReserveAtomic(r) ==
  /\ AtomicReserve
  /\ pc[r] = "start"
  /\ IF KeyTaken(r)
       THEN /\ pc' = [pc EXCEPT ![r] = "duplicate"]
            /\ UNCHANGED <<slots, owner>>
     ELSE IF slots < Limit
       THEN /\ slots' = slots + 1
            /\ owner' = Claim(r)
            /\ pc' = [pc EXCEPT ![r] = "reserved"]
       ELSE /\ pc' = [pc EXCEPT ![r] = "rejected"]
            /\ UNCHANGED <<slots, owner>>
  /\ UNCHANGED <<key, seen, created, running>>

(* Broken design, step 1: read the count, then await something.            *)
Check(r) ==
  /\ ~AtomicReserve
  /\ pc[r] = "start"
  /\ seen' = [seen EXCEPT ![r] = slots]
  /\ pc' = [pc EXCEPT ![r] = "checked"]
  /\ UNCHANGED <<key, slots, owner, created, running>>

(* Broken design, step 2: act on the count read before the await.          *)
Commit(r) ==
  /\ ~AtomicReserve
  /\ pc[r] = "checked"
  /\ IF KeyTaken(r)
       THEN /\ pc' = [pc EXCEPT ![r] = "duplicate"]
            /\ UNCHANGED <<slots, owner>>
     ELSE IF seen[r] < Limit
       THEN /\ slots' = slots + 1
            /\ owner' = Claim(r)
            /\ pc' = [pc EXCEPT ![r] = "reserved"]
       ELSE /\ pc' = [pc EXCEPT ![r] = "rejected"]
            /\ UNCHANGED <<slots, owner>>
  /\ UNCHANGED <<key, seen, created, running>>

(* The Worker writes the run row and starts the run, and tells the DO.     *)
CreateOk(r) ==
  /\ pc[r] = "reserved"
  /\ created' = created \cup {r}
  /\ running' = running \cup {r}
  /\ pc' = [pc EXCEPT ![r] = "running"]
  /\ UNCHANGED <<key, slots, owner, seen>>

(* The Postgres write fails; the Worker tells the DO to free the slot and  *)
(* the key, so a retry may create the run.                                 *)
CreateFail(r) ==
  /\ pc[r] = "reserved"
  /\ slots' = slots - 1
  /\ owner' = Release(r)
  /\ pc' = [pc EXCEPT ![r] = "failed"]
  /\ UNCHANGED <<key, seen, created, running>>

(* The Worker crashes. The run row may or may not have been written.       *)
CrashBeforeWrite(r) ==
  /\ pc[r] = "reserved"
  /\ pc' = [pc EXCEPT ![r] = "lost"]
  /\ UNCHANGED <<key, slots, owner, seen, created, running>>

CrashAfterWrite(r) ==
  /\ pc[r] = "reserved"
  /\ created' = created \cup {r}
  /\ running' = running \cup {r}
  /\ pc' = [pc EXCEPT ![r] = "lost"]
  /\ UNCHANGED <<key, slots, owner, seen>>

(* The DO's alarm fires for an expired lease.                              *)
Expire(r) ==
  /\ pc[r] = "lost"
  /\ IF ReconcileOnExpire /\ r \in created
       THEN \* the run exists: keep the slot, adopt the run
            /\ pc' = [pc EXCEPT ![r] = "running"]
            /\ UNCHANGED <<slots, owner>>
       ELSE \* no run (or we did not ask): free the slot and the key
            /\ slots' = slots - 1
            /\ owner' = Release(r)
            /\ pc' = [pc EXCEPT ![r] = "failed"]
  /\ UNCHANGED <<key, seen, created, running>>

(* A run ends and returns its slot. The key stays owned, so a retry with   *)
(* the same key returns this run instead of creating another.              *)
Finish(r) ==
  /\ pc[r] = "running"
  /\ r \in running
  /\ running' = running \ {r}
  /\ slots' = slots - 1
  /\ pc' = [pc EXCEPT ![r] = "done"]
  /\ UNCHANGED <<key, owner, seen, created>>

Next ==
  \E r \in Requests :
    \/ ReserveAtomic(r) \/ Check(r) \/ Commit(r)
    \/ CreateOk(r) \/ CreateFail(r)
    \/ CrashBeforeWrite(r) \/ CrashAfterWrite(r)
    \/ Expire(r) \/ Finish(r)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* MN-RU-4 *)
ConcurrentLimit == Cardinality(running) <= Limit

(* MN-RU-3: two created runs never share an idempotency key.               *)
IdempotentStart ==
  \A r1, r2 \in created :
    (r1 # r2 /\ key[r1] # NoKey) => key[r1] # key[r2]

(* Internal: the DO's count never goes negative.                           *)
SlotsNonNegative == slots >= 0
=============================================================================
