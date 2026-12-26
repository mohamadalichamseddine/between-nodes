---
summary: '"I stopped waiting" is not "it didn''t happen".'
module: merchant-payouts
concept: Timeouts
---

## The idea {#timeouts-idea}

**A timeout means "I stopped waiting". It doesn't mean "it failed", and it doesn't mean "it was cancelled".**

**Why timeouts exist.** A call to another system can hang: the network drops packets, the server is overloaded, a machine freezes. Without a timeout, the caller waits forever, and so does everything waiting on the caller. Threads, connections and memory pile up until the whole service stops. So every remote call needs a limit.

**The catch: you can't tell slow from dead.** When no answer arrives, the other side may never have received the request, or it may be working on it, or it may have finished and the answer got lost on the way back. From the caller's side these look identical. So every remote call has **three** outcomes, not two:

| Outcome | Meaning | Safe reaction |
|---|---|---|
| Success | It happened | Record it |
| Definite failure (e.g. "card declined", "insufficient funds") | It didn't happen | Retry if it makes sense, or release what you reserved |
| **Unknown:** timeout, connection reset, crash | **It may or may not have happened** | Don't assume either way. Record it as pending and **check later**. |

**Checking later is called reconciliation.** You ask the other system what really happened, using an identifier you sent with the request: "what's the status of payment `pay_123`?" or "is transaction `0xabc…` on the chain?"

## What goes wrong

**Treating a timeout as a failure.** A shop charges a card through a payment provider:

```text
0s    shop → provider: "charge 50 to card X"
0.2s  provider charges the card
0.3s  provider's answer is delayed by a network problem
10s   shop's timeout fires → shop shows "payment failed, try again"
12s   customer clicks Pay again → charged a second time
```

The shop treated "I don't know" as "no". The same mistake appears as: releasing a reserved item, refunding, or reusing a sequence number after a timeout.

**Thinking the timeout cancelled the work.** In most code, a timeout only stops the caller from waiting. The request is still out there, and the server may still act on it after the caller has moved on.

## How it's solved

- **Put a timeout on every remote call,** sized from the normal latency. Many clients have two: a **connect timeout** (reaching the server) and a **read timeout** (waiting for the answer).
- **Use a deadline for the whole operation.** If a request has 2 s in total and spends 1.5 s on the first call, the second call gets 0.5 s, not its own full timeout.
- **After a timeout, choose based on idempotency:**
  - If the operation is **idempotent** (safe to repeat, see [chapter 4](lesson:idempotency-and-retries)), retry it, ideally with the same idempotency key.
  - If it **isn't**, don't retry blindly and don't roll back. Record it as **pending** and **reconcile**: ask the other system for the real outcome, then mark it succeeded or failed.
- **When you do retry a call (the idempotent case above), retry politely:** wait longer after each attempt (**exponential backoff**: 100 ms, 200 ms, 400 ms…), add randomness (**jitter**) so thousands of clients don't retry at the same instant, and cap the number of attempts. If after the last timeout the outcome is still unknown: mark it pending and reconcile, not failed.
- **Stop your own side if you can** (close the connection, skip the next steps) to free resources. It doesn't undo the request: if the server already received it, it may still complete it, so the outcome stays unknown.

## {{python: Python futures || java: Java futures || typescript: JavaScript promises}} are not cancellable {#promises}

:::only python
This is the Python half of the topic.

- **A future is a placeholder for work that runs in another thread.** `threads.submit(f, x)` starts `f(x)` and returns the future right away. Nothing you do to the future stops work that has started.
- **`future.result(timeout=5)`** waits up to 5 seconds, then raises `TimeoutError`. The thread keeps running in the background; its result is just ignored.
- **`wait(futures, timeout=5)`** waits for all of them, up to 5 seconds, and never raises. Afterwards, `future.done()` tells you which ones have finished. Use it when you need every result.
- **`future.cancel()`** works only while the work is still waiting for a free thread. Once it runs, `cancel()` returns `False` and changes nothing.
- **Leaving a `with ThreadPoolExecutor()` block waits for every thread.** A timeout inside the block doesn't help then: the code goes on only when the slowest call has finished.
- **`asyncio` is different.** `asyncio.wait_for` really cancels a call made with an async client, which closes our side of the connection.

A timeout on the future only stops waiting:

```python
future = threads.submit(httpx.post, url, json=body, timeout=None)
future.result(timeout=5)
# after 5 s this raises, but the POST is still in flight
# and the server may still process it
```

Real cancellation needs the callee's cooperation, here through httpx's own `timeout`:

```python
httpx.post(url, json=body, timeout=5)
# after 5 s without an answer, this raises and closes our side of the connection;
# if the server already got the request, it may still act on it
```
:::

:::only java
This is the Java half of the topic.

- **A `CompletableFuture` is a placeholder for work that runs in another thread.** `supplyAsync(work, threads)` starts the work. Nothing you do to the future stops that work.
- **`future.orTimeout(5, SECONDS)`** makes the future fail with a `TimeoutException` after 5 seconds. The thread keeps running in the background; its result is just ignored.
- **`CompletableFuture.allOf(a, b)`** waits for all. If one fails, `allOf` fails too, but only once **all of them have finished**.
- **`future.handle((value, error) -> …)`** turns a failure into a normal value. Use it when you need every result, because `join` throws.
- **`future.cancel(true)` doesn't interrupt the work.** Despite its name, on a `CompletableFuture` it only makes the future fail.
- **Streams are lazy.** `items.stream().map(i -> supplyAsync(…)).map(f -> f.join()).toList()` starts the second call only after the first has finished. Collect the futures into a list first, then join them.

A timeout on the future only stops waiting:

```java
CompletableFuture
        .supplyAsync(() -> post(url, body), threads)
        .orTimeout(5, TimeUnit.SECONDS)
        .join();
// after 5 s this throws, but the POST is still in flight
// and the server may still process it
```

Real cancellation needs the callee's cooperation, here through the request's own `timeout`:

```java
HttpRequest request = HttpRequest.newBuilder(url)
        .POST(BodyPublishers.ofString(body))
        .timeout(Duration.ofSeconds(5))
        .build();
client.send(request, BodyHandlers.ofString());
// after 5 s this throws and closes our side of the connection;
// if the server already got the request, it may still act on it
```
:::

:::only typescript
This is the JavaScript half of the topic, and it's tested directly.

- **A promise is a placeholder for work that's already running.** Creating it starts the work. Nothing you do to the promise stops that work.
- **`Promise.race([a, b])`** settles as soon as the first one settles. The other keeps running in the background; its result is just ignored.
- **`Promise.all([...])`** waits for all. If one rejects, `all` rejects immediately, **but the others keep running**.
- **`Promise.allSettled([...])`** waits for all and never rejects. You get `{ status: "fulfilled", value }` or `{ status: "rejected", reason }` for each. Use it when you need every result.
- **`map` starts everything at once.** In `Promise.all(items.map(fn))`, `map` calls `fn` for every item immediately. `Promise.all` only waits.
- **`forEach(async …)` doesn't wait at all.** `forEach` ignores the promises its callback returns, so the code after it runs before the work finishes. Use `for … of` with `await`, or `await Promise.all(items.map(fn))`.

A timeout built from `Promise.race` only stops waiting:

```typescript
const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000));
await Promise.race([fetch(url, { method: "POST", body }), timeout]);
// after 5 s this throws, but the POST is still in flight and the server may still process it
```

Real cancellation needs the callee's cooperation, through an `AbortController`:

```typescript
const ctrl = new AbortController();
const timer = setTimeout(() => ctrl.abort(), 5000);
try { await fetch(url, { method: "POST", body, signal: ctrl.signal }); }
finally { clearTimeout(timer); }
// abort() closes our side of the connection; if the server already got the request, it may still act on it
```
:::

## Choosing

1. **Every remote call gets a timeout.** No exceptions.
2. **On a timeout, ask: is the operation idempotent?** If yes, retry with backoff and the same key. If no, mark it pending and reconcile.
3. **Release reserved resources** (stock, a sequence number, a seat) only after a **definite** failure or a reconciled one, never after an unknown outcome.

## Real code example: the payouts code {#timeouts-payouts}

:::box The answers to review M4 are in this section
To work them out yourself, take M4. [Merchant Payouts](module:merchant-payouts) first.
:::

In the [running example](readme:merchant-payouts), sending a payout to the bank's gateways {{python: gets its time limit from `wait(futures, timeout=…)`. || java: is wrapped in an `orTimeout`. || is wrapped in a `Promise.race` timeout.}}

- {{python: **The timeout only stops waiting** ({ref:at-most}): `wait` returns after 20 s, whether the gateways have answered or not. The threads that send the payout carry on, and `timeout=None` ({ref:gateway-post}) means that the requests have no time limit of their own. **The bank can still execute the payout after `GATEWAY_TIMEOUT` is reported.** || java: **The timeout only stops waiting** ({ref:at-most}): `atMost` puts the limit on the future. When the time is up, the future fails, but the thread that sends the payout carries on, and the request ({ref:gateway-post}) has no time limit of its own. **The bank can still execute the payout after `GATEWAY_TIMEOUT` is reported.** || typescript: **The timeout only stops waiting** ({ref:at-most}): `atMost` races the gateway call against a timer. When the timer wins, it rejects, but the HTTP request to the gateway carries on. `send(instruction)` ({ref:send-signature}) doesn't even accept an abort signal. Its `finally` clears the timer, not the request. **The bank can still execute the payout after `GATEWAY_TIMEOUT` is reported.**}}
- {{python: **All gateways at once** ({ref:all-gateways}): every gateway is sent the payout at the same time, each from its own thread, and `wait` waits for all of them. Reading `future.exception()` collects each success or failure without raising. Since they run in parallel, the whole send takes as long as the slowest gateway: at most about one timeout (20 s), not one per gateway. || java: **All gateways at once** ({ref:all-gateways}): every gateway is sent the payout at the same time, each from its own thread. `handle` turns each success or failure into an answer, so the `join` afterwards never throws. Since they run in parallel, the whole send takes as long as the slowest gateway: at most about one timeout (20 s), not one per gateway. || typescript: **All gateways at once** ({ref:all-gateways}): every gateway is sent the payout at the same time, and `Promise.allSettled` waits for all of them, collecting each success or failure (unlike `Promise.all`, which stops at the first failure). Since they run in parallel, the whole send takes as long as the slowest gateway: at most about one timeout (20 s), not one per gateway.}}
- **The classification is wrong for timeouts** ({ref:to-answer}): a timeout becomes {{python: `Answer(gateway, accepted=False, code="GATEWAY_TIMEOUT")` || java: `new Answer(gateway, false, "GATEWAY_TIMEOUT")` || `{ accepted: false, code: 'GATEWAY_TIMEOUT' }`}}, an *unknown* labelled as a failure. ("Duplicate instruction" counting as accepted is right: the bank already has that payout.)
- **What it causes** ({ref:give-back-call}): any failure, including a timeout, hands the payout number back for reuse. [Chapter 4](lesson:idempotency-and-retries#idempotency-payouts) shows why that's dangerous.

## Traps {#timeouts-traps}

- **"The request is cancelled when the timeout fires."** Only {{typescript: with an abort signal the callee honors || if the request itself has the time limit}}, and even then it may already have been processed.
- **"A timeout means the other side rejected it."** When your own timer fires, or a proxy gives up (`504 Gateway Timeout`), it means you don't know. Only an answer from the service itself can tell you the outcome: `408 Request Timeout` means it never received your whole request, so it did nothing.
- {{python: **"`future.cancel()` stops the call."** Only if it hasn't started yet. || java: **"`future.cancel(true)` stops the call."** On a `CompletableFuture` it only makes the future fail. || typescript: **"`Promise.all` stops the other calls when one fails."** It stops *waiting* for them.}}
- **"There's a timeout, so the operation is bounded."** The *wait* is bounded. The work may still be running.
- **"Retry on timeout is always safe."** Only for idempotent operations.

## Say it in an interview {#timeouts-interview}

> "A timeout is an unknown outcome, not a failure. {{python: A timeout on a future || java: orTimeout || Promise.race}} just stops waiting: the request keeps going and may succeed. So after a timeout I don't roll back or blindly retry. If the operation is idempotent I retry with the same key, with backoff and jitter; otherwise I record it as pending and reconcile, for example by looking up the payment or transaction by its ID. If I need real cancellation I {{typescript: pass an AbortSignal || set the time limit on the request itself}}, knowing it can't undo a request the server already received."

## Check yourself {#timeouts-check}

:::details A payment call times out. What are the possible states of the payment?
Never received; received and declined; received and still processing; or charged, with the answer lost. The timeout tells you none of these, so you reconcile by asking the provider.
:::

:::details What does {{python: `future.result(timeout=5)` do to the work when the time is up? || java: `orTimeout` do to the work when the time is up? || `Promise.race` do to the promise that loses?}}
Nothing. It keeps running; only its result is ignored.
:::

:::only python
:::details When would you use `wait(futures)` instead of calling `result()` on each future?
When you need every outcome even if some fail, like sending to several providers and counting which accepted. `result()` raises the first error it meets, and you lose the other results.
:::
:::

:::only java
:::details Why does the payouts code call `handle` on each future before it joins them?
Because it needs every outcome even if some fail, to see which gateways accepted. `join` throws the first error it meets, and the other results would be lost.
:::
:::

:::only typescript
:::details When would you use `Promise.allSettled` instead of `Promise.all`?
When you need every outcome even if some fail, like sending to several providers and counting which accepted. `Promise.all` rejects on the first failure, and you lose the other results.
:::
:::

:::details What is "reconciling" after a timeout?
Checking the real state later instead of guessing: look up the transaction hash, or query the payment by its ID or idempotency key. Only then mark it succeeded or failed, and only then free what you reserved.
:::

:::only python java
:::details What is still running after the payouts code has reported `GATEWAY_TIMEOUT`?
The thread that sends the payout, and with it the request to the gateway ({ref:gateway-post}). Only the waiting has ended ({ref:race}).
:::
:::

:::only typescript
:::details What does the `finally` in the payouts code's `atMost` clean up, and what does it leave running?
It clears the timer ({ref:race}). The gateway request keeps running.
:::
:::
