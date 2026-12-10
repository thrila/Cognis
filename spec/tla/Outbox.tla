------------------------------ MODULE Outbox ------------------------------
(***************************************************************************)
(* Design for the notification outbox and its delivery workers.            *)
(*                                                                         *)
(* SPEC.md, Notifications and watches:                                     *)
(*   MN-NT-1  Once notify_user returns an id, the notification is never    *)
(*            lost, including across a crash at any write point.           *)
(*   MN-NT-2  A delivery recorded as sent is never sent again.             *)
(*                                                                         *)
(* One notification with one dedupe_key and one channel is enough to show  *)
(* every interleaving that matters; more notifications only add copies.    *)
(*                                                                         *)
(* Create: notify_user may be retried by the agent (Attempts). A retry     *)
(* whose dedupe_key matches an existing notification merges into it and    *)
(* returns its id. Inserts are guarded by a unique constraint.             *)
(*                                                                         *)
(* Deliver: Cloudflare Queues deliver at least once, so several Workers    *)
(* may try the same delivery. A Worker claims the row with a conditional   *)
(* update that takes a lease and a fencing token, sends, then records      *)
(* sent. A Worker may crash at any step; an expired lease returns the row  *)
(* to pending.                                                             *)
(*                                                                         *)
(* Switches for broken variants:                                           *)
(*   AtomicCreate = FALSE  notification and delivery rows are two writes   *)
(*   Fenced = FALSE        starting a send and recording sent do not check *)
(*                         the fencing token, and a lease may expire while *)
(*                         its holder is mid-send (no send timeout shorter *)
(*                         than the lease)                                 *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Attempts,     \* notify_user calls with the same dedupe_key
          Workers,      \* queue consumers
          NoWorker,     \* model value
          MaxClaims,    \* bound on claims, to keep the state space finite
          AtomicCreate,
          Fenced

VARIABLES notif,      \* the notification row exists
          apc,        \* apc[a]: where attempt a is
          returned,   \* some notify_user call has returned the id
          dstatus,    \* delivery row: none, pending, claimed, sending, sent
          holder,     \* Worker holding the lease
          token,      \* fencing token: incremented on every claim
          wpc,        \* wpc[w]: where Worker w is
          wtok,       \* wtok[w]: token Worker w claimed with
          received,   \* times the receiver got the message
          resentAfterSent  \* a send reached the receiver after sent was recorded

vars == <<notif, apc, returned, dstatus, holder, token, wpc, wtok,
          received, resentAfterSent>>

TypeOK ==
  /\ notif \in BOOLEAN
  /\ apc \in [Attempts -> {"start", "inserted", "returned", "crashed"}]
  /\ returned \in BOOLEAN
  /\ dstatus \in {"none", "pending", "claimed", "sending", "sent"}
  /\ holder \in Workers \cup {NoWorker}
  /\ token \in 0..MaxClaims
  /\ wpc \in [Workers -> {"idle", "claimed", "sending", "delivered"}]
  /\ wtok \in [Workers -> 0..MaxClaims]
  /\ received \in Nat
  /\ resentAfterSent \in BOOLEAN

Init ==
  /\ notif = FALSE
  /\ apc = [a \in Attempts |-> "start"]
  /\ returned = FALSE
  /\ dstatus = "none"
  /\ holder = NoWorker
  /\ token = 0
  /\ wpc = [w \in Workers |-> "idle"]
  /\ wtok = [w \in Workers |-> 0]
  /\ received = 0
  /\ resentAfterSent = FALSE

DeliveryVars == <<dstatus, holder, token, wpc, wtok, received, resentAfterSent>>

---------------------------------------------------------------------------
(* notify_user *)

(* Dedupe hit: merge and return the existing id.                           *)
Merge(a) ==
  /\ apc[a] = "start"
  /\ notif
  /\ apc' = [apc EXCEPT ![a] = "returned"]
  /\ returned' = TRUE
  /\ UNCHANGED <<notif, DeliveryVars>>

(* Correct design: one transaction writes both rows, then returns the id.  *)
CreateAtomic(a) ==
  /\ AtomicCreate
  /\ apc[a] = "start"
  /\ ~notif
  /\ notif' = TRUE
  /\ dstatus' = "pending"
  /\ apc' = [apc EXCEPT ![a] = "returned"]
  /\ returned' = TRUE
  /\ UNCHANGED <<holder, token, wpc, wtok, received, resentAfterSent>>

(* Broken design: two writes in sequence.                                  *)
InsertNotification(a) ==
  /\ ~AtomicCreate
  /\ apc[a] = "start"
  /\ ~notif
  /\ notif' = TRUE
  /\ apc' = [apc EXCEPT ![a] = "inserted"]
  /\ UNCHANGED <<returned, DeliveryVars>>

InsertDelivery(a) ==
  /\ apc[a] = "inserted"
  /\ dstatus' = "pending"
  /\ apc' = [apc EXCEPT ![a] = "returned"]
  /\ returned' = TRUE
  /\ UNCHANGED <<notif, holder, token, wpc, wtok, received, resentAfterSent>>

CrashCreate(a) ==
  /\ apc[a] = "inserted"
  /\ apc' = [apc EXCEPT ![a] = "crashed"]
  /\ UNCHANGED <<notif, returned, DeliveryVars>>

---------------------------------------------------------------------------
(* Delivery *)

Holds(w) == holder = w /\ token = wtok[w]

(* UPDATE deliveries SET status='claimed', holder=w, token=token+1         *)
(*   WHERE status='pending'                                                *)
Claim(w) ==
  /\ wpc[w] = "idle"
  /\ dstatus = "pending"
  /\ token < MaxClaims
  /\ dstatus' = "claimed"
  /\ holder' = w
  /\ token' = token + 1
  /\ wtok' = [wtok EXCEPT ![w] = token + 1]
  /\ wpc' = [wpc EXCEPT ![w] = "claimed"]
  /\ UNCHANGED <<notif, apc, returned, received, resentAfterSent>>

(* Fenced: UPDATE ... SET status='sending' WHERE holder=w AND token=t.     *)
(* If that updates no row, the Worker drops the job.                       *)
BeginSend(w) ==
  /\ wpc[w] = "claimed"
  /\ IF Fenced
       THEN IF Holds(w) /\ dstatus = "claimed"
              THEN /\ dstatus' = "sending"
                   /\ wpc' = [wpc EXCEPT ![w] = "sending"]
              ELSE /\ wpc' = [wpc EXCEPT ![w] = "idle"]
                   /\ UNCHANGED dstatus
       ELSE /\ wpc' = [wpc EXCEPT ![w] = "sending"]
            /\ UNCHANGED dstatus
  /\ UNCHANGED <<notif, apc, returned, holder, token, wtok, received, resentAfterSent>>

(* The HTTP call reaches the receiver.                                     *)
Deliver(w) ==
  /\ wpc[w] = "sending"
  /\ received' = received + 1
  /\ resentAfterSent' = (resentAfterSent \/ dstatus = "sent")
  /\ wpc' = [wpc EXCEPT ![w] = "delivered"]
  /\ UNCHANGED <<notif, apc, returned, dstatus, holder, token, wtok>>

(* Fenced: UPDATE ... SET status='sent' WHERE holder=w AND token=t.        *)
MarkSent(w) ==
  /\ wpc[w] = "delivered"
  /\ IF ~Fenced \/ Holds(w)
       THEN dstatus' = "sent"
       ELSE UNCHANGED dstatus
  /\ wpc' = [wpc EXCEPT ![w] = "idle"]
  /\ UNCHANGED <<notif, apc, returned, holder, token, wtok, received, resentAfterSent>>

(* A Worker can die at any step; its lease stays until it expires.         *)
CrashWorker(w) ==
  /\ wpc[w] # "idle"
  /\ wpc' = [wpc EXCEPT ![w] = "idle"]
  /\ UNCHANGED <<notif, apc, returned, dstatus, holder, token, wtok, received, resentAfterSent>>

(* Lease expiry. Fenced design: a send has a timeout shorter than the      *)
(* lease, so a lease never expires while its live holder is mid-send.      *)
Expire ==
  /\ dstatus \in {"claimed", "sending"}
  /\ Fenced => ~(holder # NoWorker /\ wpc[holder] = "sending" /\ Holds(holder))
  /\ dstatus' = "pending"
  /\ holder' = NoWorker
  /\ UNCHANGED <<notif, apc, returned, token, wpc, wtok, received, resentAfterSent>>

Next ==
  \/ \E a \in Attempts :
       Merge(a) \/ CreateAtomic(a) \/ InsertNotification(a)
       \/ InsertDelivery(a) \/ CrashCreate(a)
  \/ \E w \in Workers :
       Claim(w) \/ BeginSend(w) \/ Deliver(w) \/ MarkSent(w) \/ CrashWorker(w)
  \/ Expire

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
(* MN-NT-1, as a safety property: once an id is returned, a delivery row   *)
(* exists, so a Worker will pick it up. (Without the row nothing ever      *)
(* tries to deliver it: the notification is lost.)                         *)
NotificationKept == returned => dstatus # "none"

(* MN-NT-2 *)
SentNeverResent == ~resentAfterSent
=============================================================================
