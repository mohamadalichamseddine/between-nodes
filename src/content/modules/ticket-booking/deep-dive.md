This page explains every claim from scratch: what the code does, which lines prove it, and the backend concept behind it. The same code is also the running example of [chapter 5](lesson:transaction-isolation#isolation-tickets).

## 1. What the exercise was {#exercise}

You got the question a developer had sent to an AI assistant, the service's README and code, and **eight claims** the AI made about how the code behaves. For each claim you mark **true or false** and justify it with evidence from the code.

The question, shortened:

> I'm on call for next week's big on-sale. booking-service runs as 32 instances, the expirer as 2, on a 3-node MongoDB replica set. What happens when two customers ask for the same seat at once, and how is the per-customer ticket limit enforced when one customer has several tabs open? What does {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} add? When the gateway gives up on a slow hold request, what state are we in? The payment provider retries webhooks, and payments sometimes arrive right around a hold's expiry while the expirer runs: what happens, and does {{python: `with_transaction` || `withTransaction`}}'s retry help? And what does `w=1` cost us?

**What it tests:** mainly [transaction isolation](lesson:transaction-isolation) (claims 1, 2, 4, 6 and 8), plus [locks](lesson:distributed-locks) (claim 3), [idempotency](lesson:idempotency-and-retries) (claim 5) and [timeouts](lesson:timeouts) (claim 7).

**The skill being scored:** reading a claim *exactly*, finding the lines that decide it, and checking the mechanism the claim relies on (a write conflict, a retry, a lock) instead of trusting that it sounds right.

| # | Claim, in short | Verdict |
|---|---|---|
| 1 | Two customers, one seat: the write conflict lets only one through | True |
| 2 | The transaction keeps two tabs under the ticket limit | False |
| 3 | {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} makes hold requests run one at a time | False |
| 4 | If the expirer frees the hold just before payment, the retry catches it | False |
| 5 | A webhook delivered again later creates no second order | True |
| 6 | The expirer's out-of-date list can't free a paid hold | True |
| 7 | After a gateway timeout, no hold exists, so just retry | False |
| 8 | With `w=1`, an order answered with 200 can still be lost | True |

## 2. Background you need {#background}

### The booking words

- **Seat:** one document per seat, such as `{"_id": "evt42:A-12", "status": "available"}`. Its `status` goes `available` → `held` → `sold`, or back to `available` when a hold expires ({ref:seat-status}).
- **Hold:** step 1 of a booking. The customer picks seats, and the service reserves them for 10 minutes ({ref:hold-minutes}) while they pay. A hold document lists its `seat_ids`, its `status` (`active`, then `converted` or `expired`) and `expires_at`.
- **Order:** step 2. Once the customer has paid, the hold becomes an order and the seats become `sold`.
- **Webhook:** an HTTP call *from* the payment provider *to* us (`POST /payments/webhook`, {ref:webhook-route}), saying "this payment succeeded". If the provider doesn't get a 2xx answer, it sends the same call again later. So the same webhook can arrive twice.
- **Expirer:** a background worker that, every 30 s, frees the seats of holds nobody paid for ({{python: `expirer.py` || java: `Expirer.java` || typescript: `expirer.ts`}}). It runs as **2 instances**, so both can find the same expired hold.
- **Instance:** one running copy of a service, with its own memory. booking-service runs as **32 instances** ({ref:api-instances}). Two requests from the same customer can land on two different instances.

### The MongoDB and {{python: PyMongo || driver}} calls this code depends on

| Call in the code | What it does here |
|---|---|
| {{python: `holds.find_one({"_id": hold_id})` || java: `HOLDS.find(eq("_id", holdId)).first()` || typescript: `holds.findOne({ _id: holdId })`}} ({ref:read-hold}) | Reads one document, or {{python: `None` || `null`}}. With no {{python: `session=` || session}}, it runs **outside any transaction**: it sees the latest committed data at that moment, and nothing ties it to what happens later. |
| {{python: `seats.find({...}, session=session)` || java: `SEATS.find(session, ...)` || typescript: `seats.find({...}, { session })`}} ({ref:read-seats}) | Reads **inside** the transaction, from the transaction's snapshot. |
| {{python: `update_one(filter, update)` || `updateOne(filter, update)`}} / {{python: `update_many(filter, update)` || `updateMany(filter, update)`}} | Changes the document(s) that match `filter`. **The filter is the condition:** `{"_id": h, "status": "active"}` changes the hold only if it's still active. Checking and changing happen as one step on each document. |
| {{python: `result.modified_count` || java: `result.getModifiedCount()` || typescript: `result.modifiedCount`}} ({ref:nothing-expired}) | How many documents the update changed. 0 means the condition matched nothing. |
| {{python: `insert_one(doc)` || `insertOne(doc)`}} | Adds a document. It has no filter, so it can't check other documents. It fails only if the `_id` (or another unique index) already exists. |
| {{python: `client.start_session()` + `session.with_transaction(callback)` || java: `CLIENT.startSession()` + `session.withTransaction(callback)` || typescript: `client.withSession(…)` + `session.withTransaction(callback)`}} ({ref:run-hold}) | Starts a transaction, calls {{java: the callback || `callback(session)`}}, and commits. If an operation fails with an error labelled `TransientTransactionError` (such as a `WriteConflict`), it aborts and **calls the callback again**, for up to 120 seconds. Any other exception aborts the transaction and is raised to the caller. |
| {{python: `MongoClient(uri, w=1)` || java: `.writeConcern(WriteConcern.W1)` || typescript: `new MongoClient(uri, { writeConcern: { w: 1 } })`}} ({ref:mongo-client}) | The write concern: a write (and a transaction's commit) is acknowledged once **the primary alone** has it. Every transaction that doesn't set its own write concern inherits it. |

### How MongoDB transactions isolate each other

- **Snapshot isolation.** A transaction reads from a snapshot: the data as it was committed when the transaction began. Other transactions' uncommitted writes are invisible to it.
- **Write conflicts.** If two transactions running at the same time write **the same document**, the later writer gets a `WriteConflict` and its transaction is aborted. That's the only conflict MongoDB detects. **Reads never conflict**, and two transactions that write different documents never conflict.
- **"At the same time" matters.** A transaction that starts after another has committed simply sees its result. No conflict is possible between them.

### The {{python: Python || java: Java || typescript: TypeScript}} this code depends on

:::only python
- **`threading.Lock()`** ({ref:hold-lock}): a lock that threads of **one Python process** share. `with _hold_lock:` ({ref:take-lock}) waits until no other thread of this process holds it. Another instance has its own `_hold_lock`, in its own memory.
- **Closures:** `attempt` ({ref:hold-attempt-def}, {ref:confirm-attempt-def}) is a function defined inside another function. It uses the outer function's variables (`hold_id`, `hold`, `order_id`). **Anything computed outside `attempt` is computed once**, however many times `with_transaction` reruns `attempt`.
- **`def attempt(session, hold=hold)`** ({ref:expire-attempt-def}): the default argument captures the *current* `hold` of the `for` loop. Without it, every `attempt` would see the loop variable's latest value.
- **FastAPI routes written with plain `def`** ({ref:hold-route-def}, {n:webhook-route-def}) run on a pool of worker threads. If the caller disconnects, FastAPI doesn't stop the thread: the function runs to the end.
- **`HTTPException(409, ...)`** turns an exception into an HTTP 409 Conflict response.
:::

:::only java
- **`ReentrantLock`** ({ref:hold-lock}): a lock that threads of **one Java process** share. `HOLD_LOCK.lock()` ({ref:take-lock}) waits until no other thread of this process holds it, and `unlock()` in `finally` releases it even after an error. Another instance has its own `HOLD_LOCK`, in its own memory.
- **Lambdas:** `attempt` ({ref:hold-attempt-def}, {ref:confirm-attempt-def}) is a function defined inside a method. It uses the method's variables (`holdId`, `hold`, `orderId`). **Anything computed outside `attempt` is computed once**, however many times `withTransaction` reruns `attempt`.
- **A lambda in a loop** ({ref:expire-attempt-def}): each round of the `for` loop has its own `hold`, so each `attempt` keeps working on the hold it was created for.
- **Spring routes** ({ref:hold-route-def}, {n:webhook-route-def}) run on a pool of threads. If the caller disconnects, Spring doesn't stop the thread: the method runs to the end.
- **`ResponseStatusException(HttpStatus.CONFLICT, ...)`** becomes an HTTP 409 Conflict response.
:::

:::only typescript
- **One thread, many requests.** Node.js runs your code on one thread, but at every `await` it can switch to another request. So two requests in one instance can interleave between a read and a write, even without threads.
- **`Mutex`** ({ref:hold-lock}, from the `async-mutex` library): a lock that the requests of **one Node.js process** share. `holdLock.runExclusive(…)` ({ref:take-lock}) waits until no other request of this process holds it, runs the function, and releases it, even after an error. Another instance has its own `holdLock`, in its own memory.
- **Closures:** `attempt` ({ref:hold-attempt-def}, {ref:confirm-attempt-def}) is a function defined inside another function. It uses the outer function's variables (`holdId`, `hold`, `orderId`). **Anything computed outside `attempt` is computed once**, however many times `withTransaction` reruns `attempt`.
- **A closure in a loop** ({ref:expire-attempt-def}): with `const hold`, each round of the loop has its own `hold`, so each `attempt` keeps working on the hold it was created for.
- **Express routes** ({ref:hold-route-def}, {n:webhook-route-def}) are async functions here. If the caller disconnects, Express doesn't stop them: the function runs to the end.
- **`res.status(409).json(...)`** sends an HTTP 409 Conflict response.
:::

## 3. The code, step by step {#walkthrough}

**{{python: `hold_seats(event_id, customer_id, seat_ids)` || `holdSeats(eventId, customerId, seatIds)`}}** ({ref:hold-seats}):

| Step | Lines | What happens | Inside the transaction? |
|---|---|---|---|
| 1. New ids | {n:new-hold} | Makes `hold_id` (a random UUID) and `expires_at` (now + 10 min) | No, made once |
| 2. Lock | {n:take-lock} | Takes {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}}, this instance only | No |
| 3. Transaction | {n:run-hold} | Runs `attempt` in a transaction | |
| 4. Event | {n:read-limit} | Reads the event's ticket limit (default 4) | Yes |
| 5. Rule 1: limit | {n:check-limit} | **Reads** the customer's active and converted holds, sums their seats, refuses if the total would pass the limit | Yes, reads only |
| 6. Rule 2: seats free | {n:check-seats} | **Reads** the requested seats, refuses if any is missing or not `available` | Yes |
| 7. Write seats | {n:write-seats} | Sets the seats to `held` by this hold. The filter is `_id` only | Yes |
| 8. Write hold | {n:insert-hold} | **Inserts** a new hold document | Yes |

**{{python: `confirm_order(hold_id, payment_id)` || `confirmOrder(holdId, paymentId)`}}** ({ref:confirm-order}), called by the webhook:

| Step | Lines | What happens | Inside the transaction? |
|---|---|---|---|
| 1. Check | {n:validate-hold} | Reads the hold; refuses if it's missing, not `active`, or expired | **No** |
| 2. New id | {n:new-order-id} | Makes `order_id` | No, made once |
| 3. Order | {n:insert-order} | Inserts the order | Yes |
| 4. Seats | {n:sell-seats} | Sets the seats to `sold`. The filter is `_id` only | Yes |
| 5. Hold | {n:convert-hold} | Sets the hold to `converted`. The filter is `_id` only | Yes |

**{{python: `release_expired_holds()` || `releaseExpiredHolds()`}}** ({ref:expirer}):

| Step | Lines | What happens | Inside the transaction? |
|---|---|---|---|
| 1. List | {n:list-expired} | Finds every `active` hold whose `expires_at` has passed | **No** |
| 2. Claim the hold | {n:claim-expired-hold} | Sets it to `expired`, **only if it's still `active`** | Yes |
| 3. Stop if gone | {n:stop-if-gone} | {{python: `modified_count == 0` || java: `getModifiedCount() == 0` || typescript: `modifiedCount === 0`}}: someone else changed it; touch nothing | Yes |
| 4. Free seats | {n:free-seats} | Sets seats to `available`, **only those this hold still has `held`** | Yes |

**Notice the pattern.** {{python: `confirm_order` || `confirmOrder`}} and the expirer both read outside the transaction. The expirer re-checks the state in its write filters; {{python: `confirm_order` || `confirmOrder`}} doesn't. That difference decides claims 4 and 6.

## 4. The eight claims {#claims}

### Claim 1: two customers, one seat {#claim-1}

> If two customers ask for seat A-12 at the same moment and their requests reach different instances, at most one of them gets it. Both transactions read A-12 as available, but both then write the A-12 document: MongoDB aborts the later writer with a `WriteConflict`, {{python: `with_transaction` || `withTransaction`}} runs `attempt` again, and the rerun's read finds A-12 held and raises `SeatUnavailable`.

**Verdict: True.**

**Evidence:**
- The seat read is inside the transaction: {{python: `seats.find(..., session=session)` || java: `SEATS.find(session, ...)` || typescript: `seats.find(..., { session })`}} ({ref:read-seats}), checked at {ref:refuse-seats}.
- Both transactions write the same document: {{python: `seats.update_many({"_id": {"$in": seat_ids}}, ...)` || java: `SEATS.updateMany(session, in("_id", seatIds), ...)` || typescript: `seats.updateMany({ _id: { $in: seatIds } }, ...)`}} ({ref:write-seats}) includes `evt42:A-12` for both.
- {{python: `with_transaction` || `withTransaction`}} ({ref:with-transaction}) reruns `attempt` on a `TransientTransactionError`, which is the label a `WriteConflict` carries.
- The rerun reads A-12 again from a new snapshot, sees `"held"`, and raises `SeatUnavailable` ({ref:raise-unavailable}); {ref:seat-conflict-answer} answers 409.

**Timeline** (Ana on instance 3, Ben on instance 7):

```text
TIME    ANA (T1, instance 3)                  BEN (T2, instance 7)
0 ms    begin; read A-12: available
1 ms                                          begin; read A-12: available
3 ms    write A-12 → held by Ana's hold
4 ms                                          write A-12 → WriteConflict, T2 aborted
5 ms    insert hold; commit ✓
6 ms                                          {{python: with_transaction || withTransaction}} reruns attempt:
                                              read A-12: held → SeatUnavailable → 409
```

If T1 hasn't committed yet when T2's rerun writes, T2 conflicts again and reruns again, until T1 commits (or aborts and frees the seat).

:::box warn The trap
{{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} looks like what protects the seat, and its comment says so ({ref:lock-comment}). It isn't: the two requests are on different instances, with different locks. The write conflict does the work, and it works only because the read is **inside** `attempt`.
:::

**The question that finds it:** "Do the two transactions write the same document? Is the read repeated when the callback reruns?"

**Concept:** [isolation: write conflicts](lesson:transaction-isolation#isolation-tickets).

### Claim 2: the transaction keeps two tabs under the limit {#claim-2}

> A customer can't get past `max_tickets_per_customer` by asking for different seats from two tabs at once, even if the requests reach different instances. The limit check ({ref:limit-rule}) and the new hold ({ref:insert-hold}) are in one transaction, and MongoDB's snapshot isolation makes the second transaction either see the first one's hold or fail with a write conflict.

**Verdict: False.**

**Evidence:**
- The check only **reads**: {{python: `holds.find(...)` || java: `HOLDS.find(...)` || typescript: `holds.find(...)`}} ({ref:read-customer-holds}) and the sum ({ref:sum-tickets}).
- Each request **writes different documents**: its own seats ({ref:write-seats}) and a **new** hold it inserts ({ref:insert-hold}).
- With different seats, the two transactions have no document in common, so neither gets a `WriteConflict`. And neither can see the other's hold, because it isn't committed yet.

**Timeline** (limit 4, Sam holds nothing; tab 1 asks for A-1, A-2, A-3 on instance 2, tab 2 for B-1, B-2, B-3 on instance 9):

```text
TIME    TAB 1 (T1)                             TAB 2 (T2)
0 ms    begin; Sam's holds: none → 0 + 3 ≤ 4 ✓
1 ms                                           begin; Sam's holds: none → 0 + 3 ≤ 4 ✓
3 ms    write A-1..A-3; insert hold H1
4 ms                                           write B-1..B-3; insert hold H2
5 ms    commit ✓                               (no document in common: no conflict)
6 ms                                           commit ✓          Sam holds 6 tickets
```

This is **write skew**: a rule across several documents (the sum), checked by reads, followed by writes to *different* documents. Snapshot isolation stops two transactions from overwriting the same document, but it doesn't track reads, so it can't stop this.

**The fix:** make every hold request write one shared document. A `counts` collection with one document per customer and event (`{"_id": "evt42:sam", "count": 3}`), updated with a conditional `$inc` that matches only if `count + requested ≤ limit`. Both tabs now write that document, so the second gets a `WriteConflict`, and its rerun sees `count = 3` and refuses.

:::box warn The trap
"It's in a transaction" sounds like "it's safe". A transaction gives all-or-nothing; how much it isolates depends on what the transactions write. Ask: **does the rule depend on documents this transaction reads but doesn't write?**
:::

**The question that finds it:** "Which documents does each request write? Is there one that both must write?"

**Concept:** [isolation: write skew](lesson:transaction-isolation#isolation-anomalies).

### Claim 3: {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} makes holds run one at a time {#claim-3}

> {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} ({ref:hold-lock}, {n:take-lock}) makes hold requests run one at a time, as its comment says ({ref:lock-comment}). Two hold requests never run their checks at the same moment, so the transaction's write conflicts are only a second line of defence.

**Verdict: False.**

**Evidence:**
- {{python: `_hold_lock = threading.Lock()` || java: `HOLD_LOCK = new ReentrantLock()` || typescript: `holdLock = new Mutex()`}} ({ref:hold-lock}) is an object in one {{python: Python || java: Java || typescript: Node.js}} process's memory.
- booking-service runs as **32 instances** ({ref:api-instances}, README), each with its own {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}}. The gateway spreads requests across them.
- Two requests on instances 2 and 9 take two different locks, and both run `attempt` at the same time, as in claim 2's timeline.

**What the lock really does:**
- **Across instances:** nothing. So the write conflict is the *only* thing that stops a double hold (claim 1), and nothing stops the limit race (claim 2).
- **Inside one instance:** it makes all of that instance's hold requests wait for each other, for **any** event and any seat, across several database round trips. With up to 40 requests at once per instance ({ref:api-instances}), that's a queue at the busiest moment of an on-sale.

:::box warn The trap
The code comment ({ref:lock-comment}) says exactly what the claim says. A comment states what the author intended, not what the code does. In a distributed system, ask of every lock: **where does it live, and who else can see it?**
:::

**The question that finds it:** "How many copies of this lock exist?"

**Concept:** [locks: a lock in one instance's memory](lesson:distributed-locks).

### Claim 4: the retry catches an expired hold {#claim-4}

> If the expirer frees a hold after {{python: `confirm_order` || `confirmOrder`}} has checked it ({ref:validate-hold}) but before {{python: `confirm_order` || `confirmOrder`}}'s transaction starts ({ref:run-confirm}), nothing bad happens: the transaction's writes conflict with the expirer's, MongoDB raises a `WriteConflict`, and {{python: `with_transaction` || `withTransaction`}}'s retry reads the hold again, sees it expired, and raises `HoldNotActive`.

**Verdict: False.** Both halves are wrong.

**Evidence:**
- **No conflict.** The claim's own timing has the expirer's transaction committed *before* {{python: `confirm_order` || `confirmOrder`}}'s transaction starts. A `WriteConflict` needs two transactions running at the same time. {{python: `confirm_order` || `confirmOrder`}}'s transaction just sees the expirer's result and writes over it.
- **No re-read.** `attempt` ({ref:confirm-attempt}) reads nothing. It reuses `hold`, read once outside the transaction ({ref:read-hold}). A rerun would write the same thing again.
- **No conditions.** The writes filter on `_id` only: the seats ({ref:sell-seats-filter}) and the hold ({ref:convert-hold}). They match whatever is there.

**Timeline** (Sam's hold H1 holds A-12 and expires at 10:00:00.000):

```text
TIME          WHO          WHAT                                    H1          A-12
09:59:59.950  instance 3   {{python: find_one(H1) || java: find(H1) || typescript: findOne(H1)}}: active, not expired ✓     active      held by H1
10:00:00.010  expirer      H1 → expired, A-12 → available          expired     available
10:00:00.020  instance 6   Ana holds A-12 (hold H2)                expired     held by H2
10:00:00.030  instance 3   begin; insert order O1
                           A-12 → sold (filter: _id only)          expired     sold to Sam
                           H1 → converted (filter: _id only)       converted   sold to Sam
                           commit ✓ (nothing overlapped)
later         instance 6   Ana pays: A-12 → sold to Ana             converted   sold to Ana
```

Two customers paid for A-12.

**The fix:** decide inside the transaction, with conditional writes. Set the hold to `converted` only with the filter {{python: `{"_id": hold_id, "status": "active", "expires_at": {"$gte": now}}` || java: `and(eq("_id", holdId), eq("status", "active"), gte("expires_at", now))` || typescript: `{ _id: holdId, status: 'active', expires_at: { $gte: now } }`}}, and the seats to `sold` only with {{python: `{"hold_id": hold_id, "status": "held"}` || java: `and(eq("hold_id", holdId), eq("status", "held"))` || typescript: `{ hold_id: holdId, status: 'held' }`}}. If either matches fewer documents than expected, raise `HoldNotActive` (which aborts the transaction) and refund the payment.

:::box warn The trap
Two plausible mechanisms in one sentence: "a write conflict will catch it" and "the retry re-reads". Check each: **were the two transactions running at the same time?** and **what exactly does the callback read?**
:::

**The question that finds it:** "Which reads does `attempt` repeat when it reruns?"

**Concept:** [isolation: reads outside the transaction](lesson:transaction-isolation#isolation-tickets), and [idempotency: retries that rerun only part of the work](lesson:idempotency-and-retries).

### Claim 5: a later duplicate webhook creates no second order {#claim-5}

> If the payment provider delivers the same webhook a second time after the first delivery was fully processed (for example because our 200 response was lost on the way back), no second order is created: the second call finds the hold `converted` and is refused with a 409.

**Verdict: True.**

**Evidence:**
- The first call's transaction sets the hold to `converted` ({ref:convert-hold}) and commits.
- The second call reads the hold ({ref:read-hold}), finds a status other than `"active"` ({ref:check-status}), and raises `HoldNotActive` ({ref:raise-inactive}) before writing anything.
- {ref:hold-conflict-answer} turns that into a 409.

**Timeline:**

```text
10:02:00.000  delivery 1: hold H1 active → order O1, seats sold, H1 converted, commit → 200
              (the 200 is lost on the way back to the provider)
10:02:30.000  delivery 2: {{python: find_one(H1) || java: find(H1) || typescript: findOne(H1)}} → converted → HoldNotActive → 409. No order created.
```

:::box warn The trap: true, despite real risks nearby
This claim tests the habit of **rejecting a true claim because of a nearby risk the claim doesn't state**. Two real risks are close by, and neither makes this claim false:
- **Two deliveries processed at the same time** both pass the check at {ref:validate-hold}, because it runs outside the transaction. Each makes its own `order_id` ({ref:new-order-id}), so the two order inserts don't collide, and nothing is unique per `payment_id`. If their seat writes overlap, one gets a `WriteConflict`, and its rerun reuses the old `hold` and writes again. Result: two paid orders for the same seats.
- **The answer is 409, not 200.** For the provider, a 409 means "it failed", so it may keep redelivering and eventually alert someone. An idempotent webhook answers a duplicate with the same success as the first time.

The claim is about a delivery that comes **after** the first one finished. For that case it's exactly right.
:::

**The question that finds it:** "What does the second call read, and when?"

**Concept:** [idempotency: deduplicating retried deliveries](lesson:idempotency-and-retries).

### Claim 6: the expirer's out-of-date list can't free a paid hold {#claim-6}

> The expirer reads its list of expired holds outside any transaction ({ref:list-expired}), so the list can be out of date. Even so, if a hold is paid for ({{python: `confirm_order` || `confirmOrder`}} commits) after the list was read but before the expirer's transaction for that hold, the expirer leaves the hold and its seats alone.

**Verdict: True.**

**Evidence:**
- The hold update matches only a hold that's still `active`: the filter {{python: `{"_id": hold["_id"], "status": "active"}` || java: `and(eq("_id", hold.get("_id")), eq("status", "active"))` || typescript: `{ _id: hold._id, status: 'active' }`}} ({ref:expire-filter}).
- After the payment, the hold is `converted`, so nothing matches, {{python: `modified_count` || java: `getModifiedCount()` || typescript: `modifiedCount`}} is 0, and `attempt` returns 0 ({ref:stop-if-gone}) before the seat update.
- The seat update would also free only seats still `held` by this hold ({ref:free-seats-filter}), and sold seats aren't.

**Timeline:**

```text
10:00:00.005  expirer       find: [H1] (active, expired at 10:00:00.000)
10:00:00.010  instance 3    {{python: confirm_order(H1) || confirmOrder(H1)}} commits: H1 converted, seats sold
10:00:00.020  expirer       begin; update H1 where status = active → matches nothing
                            {{python: modified_count || java: getModifiedCount() || typescript: modifiedCount}} = 0 → return 0; seats untouched
```

If the two transactions overlap instead, both write H1, so one gets a `WriteConflict`. If the expirer is the one rerun, its filter is checked again on the new snapshot and matches nothing.

:::box warn The trap
"A read outside the transaction" is the bug in claim 4, so it's tempting to call this one false by pattern. The difference is what the **writes** check. A stale read is harmless when the write re-checks the state it depends on. **Judge the mechanism, not the pattern.**
:::

**The question that finds it:** "When the list is wrong, what does the write's filter do?"

**Concept:** [isolation: conditional writes](lesson:transaction-isolation#isolation-tickets).

### Claim 7: after a gateway timeout, just retry {#claim-7}

> If the API gateway gives up waiting for `POST /events/{id}/holds` and returns a timeout error to the customer, the hold was not created, so the customer's app can simply send the same request again.

**Verdict: False.**

**Evidence:**
- Nothing stops {{python: `hold_seats` || `holdSeats`}} when the caller goes away. {{python: `create_hold` || `createHold`}} ({ref:hold-route}) {{python: is a plain `def` running on a worker thread, and FastAPI doesn't cancel it when the gateway disconnects || java: runs on one of the server's threads, and Spring doesn't stop it when the gateway disconnects || typescript: is an async function, and Express doesn't stop it when the gateway disconnects}}. The gateway giving up only stops the **waiting**.
- The transaction ({ref:run-locked}) can commit after the gateway has already answered. Then the hold exists, and its seats are `held`.
- The retry reads those seats ({ref:read-seats}), finds them not `available` ({ref:seats-free}), and gets `SeatUnavailable`, so a 409 ({ref:seat-conflict-answer}).

**Timeline:**

```text
0 s     app → gateway → instance 5: hold A-1, A-2 for Sam
        instance 5 waits for {{python: _hold_lock || java: HOLD_LOCK || typescript: holdLock}} behind other requests, then runs the transaction
10 s    gateway gives up → app shows "something went wrong"
11 s    instance 5 commits hold H1 (A-1, A-2 held until 10:10). Nobody receives the hold_id.
12 s    app retries → instance 8: A-1 is held → 409 "not available"
        Sam's own invisible hold blocks his seats for 10 minutes and counts toward his limit.
```

**What a timeout means:** the work **may or may not** have happened. Here the customer can't even find out, because the `hold_id` is made on the server ({ref:new-hold-id}) and was never returned. They can't pay for the hold, and it blocks the seats for 10 minutes ({ref:hold-minutes}) and counts against their limit ({ref:limit-rule}).

**The fix:** an idempotency key. The app sends a key it generates once per "hold these seats" action (or chooses the hold id itself), and the server stores it with the hold. A retry with the same key returns the existing hold instead of being refused.

:::box warn The trap
"Timeout means failed" is the classic mistake. A timeout is a third outcome: **unknown**. Ask: **does anything stop the work when the caller stops waiting?**
:::

**The question that finds it:** "If the server finishes after the caller gave up, what does a retry see?"

**Concept:** [timeouts: the third outcome](lesson:timeouts), and [idempotency keys](lesson:idempotency-and-retries#idempotency-tools).

### Claim 8: with `w=1`, an order answered with 200 can be lost {#claim-8}

> With `w=1` ({ref:mongo-client}), a payment whose webhook got a 200 can still lose its order: {{python: `confirm_order` || `confirmOrder`}}'s commit is acknowledged as soon as the primary has it, and if the primary fails before a secondary copies the commit, the order and the sold seats are rolled back.

**Verdict: True.**

**Evidence:**
- {ref:write-concern}: the client is created with `w=1`.
- {{python: `with_transaction` || `withTransaction`}} is called with no write concern ({ref:run-confirm}), so the transaction inherits the client's `w=1`. The commit returns once db-1, the primary, has it.
- {ref:webhook-answer} then returns the order, and the provider gets a 200.

**Timeline:**

```text
10:05:00.000  instance 3 commits Sam's order on db-1 (w=1: acknowledged) → webhook answers 200
10:05:00.050  db-1 crashes before db-2 or db-3 copied the commit
10:05:10      db-2 is elected primary. It never had the order.
10:06         db-1 rejoins as a secondary and rolls back the writes the others don't have
              order O1 is gone, H1 is active again, A-12 is held again
10:10         the expirer frees A-12, and someone else can buy it. Sam has paid for nothing.
```

**The fix:** remove `w=1` (since MongoDB 5.0 the default is `"majority"`), or pass {{python: `write_concern=WriteConcern("majority")` || java: `TransactionOptions.builder().writeConcern(WriteConcern.MAJORITY).build()` || typescript: `{ writeConcern: { w: 'majority' } }`}} to {{python: `with_transaction` || `withTransaction`}}. A majority commit survives the failover: the new primary is always one of the nodes that has it. The cost is a slightly slower commit (one extra copy over the network).

:::box warn The trap
"Committed" sounds final. In a replica set, a commit is durable only once a majority of nodes has it.
:::

**The question that finds it:** "What write concern does this transaction commit with, and where is it set?"

**Concept:** [isolation: what "committed" means in a cluster](lesson:transaction-isolation#isolation-cluster).

## 5. Traps {#traps}

What the claims (and the code's comments) say that is false, and why it sounds right:

| What it says | Why it sounds right | What's true |
|---|---|---|
| "The check and the insert are in one transaction, so the limit holds" (claim 2) | Transactions are "all-or-nothing" | Snapshot isolation stops conflicting writes to the **same** document, not write skew across different ones |
| "Makes sure two requests can't hold seats at the same moment" ({ref:lock-comment}, claim 3) | The code's own comment says so | A {{python: `threading.Lock` || java: `ReentrantLock` || typescript: `Mutex`}} covers one instance; there are 32 |
| "A write conflict will catch the expired hold" (claim 4) | The two do touch the same documents | Only transactions running at the same time conflict; one that already committed is just overwritten |
| "The retry re-reads the hold" (claim 4) | {{python: `with_transaction` || `withTransaction`}} retries | It reruns only the callback, and the read is outside it |
| "After a gateway timeout, the hold wasn't created" (claim 7) | The customer saw an error | The server kept working; the outcome is unknown |

And the traps in the true claims: claim 5 has real risks nearby (simultaneous deliveries, the 409), and claim 6 has the same "read outside the transaction" pattern as claim 4's bug. Neither makes its claim false.

**Other risks in this code (not claims, but worth knowing):**
- **Concurrent duplicate webhooks create two orders** (see claim 5's trap box). Fix: a unique index on `orders.payment_id`, plus the conditional writes from claim 4.
- **The expirer doesn't adjust anything else.** If a ticket counter is added for claim 2, the expirer must decrement it in the same transaction.
- **`event` may be {{python: `None` || `null`}}** ({ref:read-limit}): an unknown `event_id` {{python: raises `AttributeError` || java: throws a `NullPointerException` || typescript: throws a `TypeError`}}, so a 500 instead of a 404.
- **Paid but refused.** When {{python: `confirm_order` || `confirmOrder`}} refuses (`HoldNotActive`), the customer has already paid. Nothing records the payment for a refund.

## 6. The concepts this exercise trains {#concepts}

**[Transaction isolation](lesson:transaction-isolation), from this angle:** four claims are about one question: **what does the database actually detect?** It detects two transactions running at the same time and writing the same document. It doesn't detect reads (claim 2), transactions that didn't overlap (claim 4), or work done outside the transaction (claims 4 and 6). The safe patterns here are reads inside the callback (claim 1) and conditional writes that re-check the state (claim 6). And the commit itself is only as durable as its write concern (claim 8).

**[Distributed locks](lesson:distributed-locks), from this angle:** a {{python: `threading.Lock` || java: `ReentrantLock` || typescript: `Mutex`}} is not a distributed lock. With 32 instances it protects nothing that matters, and inside one instance it adds a queue. If you need a lock across instances, it has to live somewhere they all share (Redis, the database); here, the database's write conflicts already do the job.

**[Timeouts](lesson:timeouts), from this angle:** the gateway's timeout stops the waiting, not the work. A hold may exist that the customer can't see, can't pay for, and can't get past.

**[Idempotency and retries](lesson:idempotency-and-retries), from this angle:** two retries in one system. The provider's webhook retry is safe *after* the first one finished (claim 5), but not *during* it. The customer's hold retry after a timeout has no idempotency key at all (claim 7). And {{python: `with_transaction` || `withTransaction`}}'s retry reruns only the callback (claim 4).

## 7. A model answer {#model-answer}

| # | Verdict | Justification |
|---|---|---|
| 1 | True | Both transactions read A-12 inside the transaction ({ref:check-seats}) and write the same seat document ({ref:write-seats}), so the later writer gets a `WriteConflict` (`TransientTransactionError`). {{python: `with_transaction` || `withTransaction`}} ({ref:with-transaction}) reruns `attempt`, whose read now sees A-12 held and raises `SeatUnavailable` ({ref:raise-unavailable}, 409 at {ref:seat-conflict-answer}). |
| 2 | False | The check only reads the customer's holds ({ref:count-tickets}); each request writes its own seats and inserts its own new hold ({ref:hold-writes}). With different seats, no document is written by both, so no write conflict, and neither sees the other's uncommitted hold. Write skew: limit 4, two tabs of 3 seats both pass (0 + 3 ≤ 4) and both commit, so Sam holds 6. |
| 3 | False | {{python: `threading.Lock()` || java: `ReentrantLock` || typescript: `new Mutex()`}} ({ref:hold-lock}) lives in one process's memory; the service runs as 32 instances ({ref:api-instances}), each with its own lock. Requests on different instances run at the same time. The write conflict is the only protection for seats, and the ticket limit has none. |
| 4 | False | The expirer committed before {{python: `confirm_order` || `confirmOrder`}}'s transaction started, so they never overlap and no `WriteConflict` happens. Even with a retry, `attempt` ({ref:confirm-attempt}) re-reads nothing: it reuses `hold` from {ref:read-hold}. Its writes filter on `_id` only ({ref:sell-seats-filter}, {n:convert-hold}), so it sells seats the expirer freed, possibly held by someone else by then. |
| 5 | True | The first delivery's transaction sets the hold to `converted` ({ref:convert-hold}). The second delivery reads it ({ref:read-hold}), sees it's not active ({ref:refuse-inactive}), raises `HoldNotActive`, and gets a 409 ({ref:hold-conflict-answer}) before any write. (Simultaneous deliveries are a separate risk.) |
| 6 | True | The hold update matches only `status: "active"` ({ref:expire-filter}). After payment the hold is `converted`, so {{python: `modified_count` || java: `getModifiedCount()` || typescript: `modifiedCount`}} is 0 and `attempt` returns before the seat update ({ref:stop-if-gone}); that update would also match only seats still `held` by this hold ({ref:free-seats-filter}). |
| 7 | False | Nothing cancels {{python: `create_hold` || `createHold`}} ({ref:hold-route}) when the gateway gives up; the transaction ({ref:run-locked}) may still commit. A retry then finds the seats held by that first hold and gets a 409 ({ref:check-seats}, {ref:seat-conflict-answer}), while the invisible hold blocks the seats for 10 minutes ({ref:hold-minutes}) and counts toward the limit ({ref:limit-rule}). A timeout means unknown, not failed. |
| 8 | True | The client sets `w=1` ({ref:mongo-client}) and {{python: `with_transaction` || `withTransaction`}} sets no write concern ({ref:run-confirm}), so the commit is acknowledged once the primary alone has it and the webhook answers 200 ({ref:webhook-answer}). If the primary fails before a secondary copies it, the new primary doesn't have the order, and the old one rolls it back when it rejoins. |
