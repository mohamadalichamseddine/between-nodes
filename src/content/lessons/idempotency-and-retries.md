---
summary: The same request twice must cause one effect.
module: merchant-payouts
concept: Idempotency
---

## The idea {#idempotency-idea}

**An operation is idempotent when doing it twice has the same effect as doing it once.**

**Why it matters: duplicates are normal.** The same request arrives twice all the time:

- A client times out and retries ([chapter 3](lesson:timeouts)), but the first attempt had worked.
- A user double-clicks "Pay".
- A message queue delivers a message again because the consumer crashed before acknowledging it.
- A batch job restarts and replays work it had partly done.

Preventing every duplicate is expensive or impossible, so you **make duplicates harmless** instead.

**Which operations are idempotent:**

| Operation | Idempotent? | Why |
|---|---|---|
| Set the balance to 15 | Yes | The second time it's already 15 |
| Add 5 to the balance | **No** | Each run adds 5 more |
| Delete order 42 | Yes | The second time there's nothing to delete |
| Create a new order | **No** | Each run creates another one |
| Insert transfer `(tx 0xab, log 3)` only if it doesn't exist | Yes | The fact has a unique identity |
| HTTP `GET`, `PUT`, `DELETE` | Yes, by definition | HTTP methods meant to be safely repeatable |
| HTTP `POST` | **No**, unless you make it so | It usually creates something |

**Two terms that come up in every interview:**

- **At-least-once delivery:** everything arrives, some things more than once. This is what queues and retries actually give you.
- **Exactly-once effect:** at-least-once delivery plus idempotent processing. "Exactly-once delivery" across a network isn't achievable; exactly-once *effect* is.

## What goes wrong

**A retry after an unknown outcome repeats the effect:**

```text
request (pay 50)        → provider charges → answer lost → client times out
retry   (pay 50)        → provider charges again           → customer paid 100
```

**Two identical requests at the same moment slip past a "seen it?" check:**

```text
t=0     request 1 (key K): "have I seen K?" → no → starts the work
t=10ms  request 2 (key K): "have I seen K?" → no → starts the work   ← check-then-act
...     both do the work; each stores its result at the end
```

**A replay re-applies an increment.** A job saves each transfer with "insert if new", then adds its amount to the recipient's balance. If it crashes before recording that the batch is done, it runs the batch again (a **replay**):

```text
first run   save transfer T1 (5 to Alice)   → saved                       Alice: 0 → 5
            crash before marking the batch done
replay      save transfer T1 again          → already there, skipped  ✓
            add 5 to Alice again            → runs again              ✗  Alice: 5 → 10
```

The transfer isn't duplicated, but the balance is: one transfer of 5, and Alice is credited 10. The fix is [point 3 below](#idempotency-tools): increment only when the insert was new.

## How it's solved {#idempotency-tools}

**1. Idempotency keys for requests.** The client generates a unique key per logical operation (not per attempt) and sends it with every retry, for example in an `Idempotency-Key` header. The server:

```text
1. claim the key atomically:   SET idem:<user>:<key> "in-progress" NX EX 86400
     - claimed      → do the work
     - already set  → if "in-progress": answer "still processing" (or wait)
                      if a stored result: return that result, don't do the work again
2. do the work
3. store the result under the key, with a TTL (24 h is common)
```

The details that matter:

- **Claim before working, not after.** Checking at the start and storing only at the end leaves the concurrent-duplicate gap shown above.
- **Scope the key per user,** so two users can't collide.
- **Keep results for longer than realistic retries,** but not forever.
- **Decide what a failure stores.** After a *definite* failure, let a retry run again. After an *unknown* outcome, keep it pending and reconcile ([chapter 3](lesson:timeouts)). Don't let a retry run blindly.

**2. Natural keys and "insert if new" for facts.** When the data has its own identity (an order ID, a blockchain transaction hash plus log index), use it as the key:

- a **unique index** on it, so the database refuses a second copy;
- an **upsert that never overwrites** (MongoDB `$setOnInsert`), so a replay changes nothing.

**3. Side effects only for new facts.** If processing an event also updates something else (a balance, a counter, an email), do that **only when the event was actually new**, in the **same transaction** as the insert. In MongoDB, `upsertedCount === 1` tells you the upsert inserted.

**4. A deduplication table for messages.** Record each processed message ID in the same transaction as the work. Before processing, skip IDs already recorded.

**5. Prefer idempotent operations by design.** "Set status to SHIPPED" is safer than "advance status by one". A conditional write ("set to SHIPPED where status = PACKED") is idempotent *and* atomic.

**6. Checkpoints after success.** A job that records "done up to here" must record it **after** the work succeeds. A crash then replays some work, which is harmless if the work is idempotent. Saving it before, or in a `finally`, skips work forever when something fails.

**7. Undo only after a definite failure.** Releasing what you reserved (a seat, stock, a sequence number) is only safe when you **know** the action didn't happen.

## Retries done right

- **Retry only what's safe to repeat:** idempotent operations, or ones protected by an idempotency key.
- **Retry only errors that might pass:** timeouts, connection errors, "503 Service Unavailable", "429 Too Many Requests". Don't retry "400 Bad Request" or "insufficient funds".
- **Back off with jitter,** and cap the attempts. Unlimited fast retries turn a slow service into a dead one (a **retry storm**).

## Choosing

1. **Will this run more than once?** Assume yes.
2. **Does the data have a natural identity?** Use a unique index and "insert if new".
3. **Is it a client request with side effects** (payments, sends, orders)? Require an idempotency key, claimed atomically before the work.
4. **Is it a consumer or a batch job?** Make each step idempotent and save checkpoints only after success.

## Real code example: the payouts code {#idempotency-payouts}

:::box The answers to review M4 are in this section
To work them out yourself, take M4. [Merchant Payouts](module:merchant-payouts) first.
:::

The [running example](readme:merchant-payouts) has an idempotency key, but it's checked and stored at the wrong moments.

| Step | Code | Detail |
|---|---|---|
| Key | {{python: `payout:result:{merchant_id}:{request_key}` || java: `"payout:result:" + merchantId + ":" + requestKey` || `payout:result:${merchantId}:${requestKey}`}} ({ref:result-key}) | Scoped per merchant, good |
| Check | {{python: `store.read(result_key)` || `store.read(resultKey)`}} ({ref:read-result}) | Only **reads** the key (it doesn't mark it as taken), and runs **before** the lock. A retry that arrives while the first request is still working sees nothing, waits for the lock, then sends the payment again |
| Store | {{python: `store.write(result_key, result, RESULT_TTL)` || java: `store.write(resultKey, result, RESULT_TTL)` || `store.write(resultKey, result, resultTtl)`}} ({ref:store-result}) | **Only after a successful send,** with a 24 h TTL ({ref:result-ttl}) |
| Failure | every failure path returns without storing (e.g. {line:refused-return}) | A retry after any failure runs the whole flow again |

What follows from this design:

1. **A retry within 24 h of a success** returns the stored result. After 24 h, the send runs again.
2. **A retry after a definite failure** (insufficient funds) runs again. That's correct.
3. **A retry after a timeout** runs again. That's dangerous: the first payout may be out there.
4. **Two concurrent requests with one key** both pass the check before either stores, so both send.

**Giving the number back after a timeout** ({ref:give-back-call} → {ref:give-back}) is an "undo after an unknown outcome":

```text
A: number 7, all gateways time out, but one had passed it on → given back: counter = 7
next payout: take uses max(bank's next number, 7)
  - if the bank already has payout 7 → it expects 8 → uses 8: no clash, by luck
  - if it hasn't received it yet     → uses 7 again → one of the two is refused: NUMBER_ALREADY_USED
```

{{python: `give_back`'s || `giveBack`'s}} own comment says it's for "a payout that the bank never received" ({ref:give-back-note}), but it's called for every failure, including `GATEWAY_TIMEOUT`. The fix is to give the number back only after definite rejections, and treat timeouts as pending until reconciled.

## Traps {#idempotency-traps}

- **"Failed requests store nothing, so retries are safe."** Safe only if the failure was definite.
- **"The upsert makes the whole operation idempotent."** Only the guarded write. Check every other write in the same flow.
- **"Rolling back on failure is always correct."** Only when you know the action didn't happen.
- **"The idempotency check protects against concurrent duplicates."** Not if the check and the store are separate steps with the work in between.

## Say it in an interview {#idempotency-interview}

> "I assume at-least-once delivery and make processing idempotent. Clients send an idempotency key; the server claims it atomically before doing the work and stores the result with a TTL that covers realistic retries. For data with a natural identity, I use a unique index and insert-if-new, and apply side effects only for new facts, in the same transaction. Checkpoints are saved only after success. And I never undo after an unknown outcome; I reconcile first."

## Check yourself {#idempotency-check}

:::details Which of these are idempotent: "set status to PAID", "add 10 points", "delete cart 7", "POST /orders"?
"Set status to PAID" and "delete cart 7" are. "Add 10 points" and "POST /orders" aren't, unless you add an idempotency key or make them conditional.
:::

:::details Two requests with the same idempotency key arrive 10 ms apart. What happens if the server checks at the start and stores at the end? How do you fix it?
Both see no stored result and both do the work. Fix: claim the key atomically first (`SET idem:K in-progress NX`), so the second request sees it's taken and waits or returns "in progress".
:::

:::details What's the difference between at-least-once delivery and exactly-once effect?
At-least-once: every message arrives, some more than once. Exactly-once effect: the result is as if each message were processed once, achieved with at-least-once delivery plus idempotent processing.
:::

:::details Why is "save the checkpoint late + idempotent work" safer than "save it early"?
Saving early and crashing skips work forever. Saving late and crashing replays work, which is harmless if the work is idempotent.
:::

:::details Why is giving the payout number back after GATEWAY_TIMEOUT wrong, but fine after INSUFFICIENT_FUNDS?
"Insufficient funds" is a definite rejection: the number is unused. A timeout is unknown: the payout may be at the bank, so handing the number back can lead to reuse.
:::
