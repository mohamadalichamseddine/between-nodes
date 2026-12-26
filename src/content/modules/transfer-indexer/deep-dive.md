This page explains every claim from scratch: what the code does, which lines prove it, and the backend concept behind it.

## 1. What the exercise was {#exercise}

You got the question a developer had sent to an AI assistant, the service's README and code, and **nine claims** the AI made about how the code behaves. For each claim you mark **true or false** and justify it with evidence from the code.

**What it tests:** mainly [idempotency and retries](lesson:idempotency-and-retries) (claims 1, 3 and 9) and [atomicity](lesson:atomicity) (claims 2 and 5). The rest are about exact numbers, calling a remote service too often, and caches.

**The skill being trained:** the README makes promises, and the code has a line for each of them. You have to ask what each line does **when something goes wrong halfway**.

| # | Claim, in short | Verdict |
|---|---|---|
| 1 | A failed batch is tried again | False |
| 2 | Transfers applied at the same time are all counted | True |
| 3 | Reading the same blocks twice is harmless | False |
| 4 | Losing Redis doesn't lose the position or the balances | True |
| 5 | Two transfers in one transaction are refused | False |
| 6 | Amounts are always exact | False |
| 7 | One request to the provider per transfer, all at once | True |
| 8 | A cached balance is at most 5 minutes old | False |
| 9 | The replay test would pass with balances counted twice | True |

## 2. Background you need {#background}

### Blocks, transactions and logs: how they nest

```text
Block 10
 ├─ Transaction 0xaaa  (Alice sends Bob 5 USDC)   → logs: [ Transfer(Alice→Bob, 5) ]
 ├─ Transaction 0xbbb  (a swap on an exchange)    → logs: [ Transfer(…), Transfer(…), Swap(…) ]
 └─ Transaction 0xccc  (approve a spender)        → logs: [ Approval(…) ]
```

- **A block contains transactions.** A transaction is an *instruction* (call this contract's function with these arguments). It isn't made of logs: logs are the **output** of running it. Each transaction produces zero, one or many logs, of many kinds, possibly from several contracts.
- **A failed transaction produces no logs at all.** Everything it did is undone.
- **"Event" and "log" are the same thing seen from two sides.** An event is what a contract's code declares and emits (`emit Transfer(...)`). A log is the record of it stored on chain.
- The indexer asks only for **Transfer logs from one token contract**, and the RPC provider filters out everything else. That's correct for a balance indexer: an **Approval** moves no tokens (it only grants permission), and the tokens a **Swap** moves also appear as Transfer logs from the token contracts. Other indexers read other logs; a trading platform would index `Swap` logs for prices and volumes.

### Transaction vs transfer

- **A transaction** is a signed request from an address to do something: call a token's `transfer`, swap, approve. It has a hash (txHash), a sender and a fee.
- **A transfer** is one movement of tokens, recorded as a Transfer log.
- One transaction causes **zero, one or many** transfers. A payment causes 1, a swap causes 2 (send token A, receive token B), an approve causes 0. That's why the unique key is **txHash + logIndex**, not txHash alone.

Bank analogy: the transaction is the instruction you signed, and the transfers are the money movements on your statement that it caused.

### Anatomy of a log: address, topics, data

| Part | What it holds |
|---|---|
| `address` | Which contract wrote the log (e.g. the USDC contract) |
| `topics` | Up to 4 searchable values, each exactly 32 bytes |
| `data` | The remaining values, not searchable |

The token contract declares the event like this (Solidity):

```text
event Transfer(address indexed from, address indexed to, uint256 value);
```

Fields marked `indexed` go into **topics**. The rest go into **data**. A real Transfer log:

```text
topics[0] = 0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef  ← "this is a Transfer"
topics[1] = 0x0000000000000000000000001111111111111111111111111111111111111111  ← from (Alice)
topics[2] = 0x0000000000000000000000002222222222222222222222222222222222222222  ← to (Bob)
data      = 0x0000000000000000000000000000000000000000000000000000000000000005  ← amount = 5
```

- **`topics[0]`** is the hash of the event name `Transfer(address,address,uint256)`, which works like a type label. The indexer filters with {{typescript: `getLogs({ address: token, topics: [TRANSFER_TOPIC] })` || python: `get_logs(token, TRANSFER_TOPIC, …)` || java: `getLogs(token, TRANSFER_TOPIC, …)`}}: "only this token's Transfer logs".
- **{{typescript: `.slice(26)` || python: `[26:]` || java: `.substring(26)`}}**: each topic is 64 hex characters (32 bytes), but an address is 40 (20 bytes). The string is `0x` (2) + 24 padding zeros + 40 address characters. {{typescript: `slice(26)` || python: `[26:]` || java: `substring(26)`}} drops the first 26, and {{typescript: `'0x' + …` || `"0x" + …`}} puts the prefix back.
- **{{typescript: `BigInt(log.data)` || python: `int(log.data, 16)` || java: `new BigInteger(…, 16)`}}** turns the hex amount into an integer.
- **Why the split:** nodes index topics, so you can filter on them ("every Transfer *to* Bob" = filter on `topics[2]`). `data` is cheaper but not filterable. Like an envelope: the post office sorts by the labels outside (topics), not the letter inside (data).

### MongoDB: the update operators this code uses {#mongo-operators}

**`$set`** writes fields:

:::only typescript
```typescript
updateOne({ _id: 'tokenA' }, { $set: { block: 499 } })
// before: { _id: 'tokenA', block: 0 }   after: { _id: 'tokenA', block: 499 }
```
:::

:::only python
```python
update_one({"_id": "tokenA"}, {"$set": {"block": 499}})
# before: {"_id": "tokenA", "block": 0}   after: {"_id": "tokenA", "block": 499}
```
:::

:::only java
```java
updateOne(eq("_id", "tokenA"), set("block", 499))
// before: { _id: "tokenA", block: 0 }   after: { _id: "tokenA", block: 499 }
```
:::

**`$inc`** adds a number to a field. Use a negative number to subtract. If the field doesn't exist, it starts from 0.

:::only typescript
```typescript
updateOne({ address: BOB }, { $inc: { balance: 5 } })
// before: { address: BOB, balance: 10 }   after: { address: BOB, balance: 15 }
```
:::

:::only python
```python
update_one({"address": BOB}, {"$inc": {"balance": 5}})
# before: {"address": BOB, "balance": 10}   after: {"address": BOB, "balance": 15}
```
:::

:::only java
```java
updateOne(eq("address", BOB), inc("balance", 5))
// before: { address: BOB, balance: 10 }   after: { address: BOB, balance: 15 }
```
:::

`$inc` is **atomic**: if two programs run `$inc +5` on the same document at the same moment, MongoDB applies both and the result is +10. No increment is lost.

**{{typescript: `upsert: true` || python: `upsert=True` || java: `upsert(true)`}}** means *update the document if it exists, otherwise insert a new one*. The name is update + insert.

:::only typescript
```typescript
updateOne({ address: CAROL }, { $inc: { balance: 2 } }, { upsert: true })
// Carol had no document → MongoDB creates { address: CAROL, balance: 2 }
```
:::

:::only python
```python
update_one({"address": CAROL}, {"$inc": {"balance": 2}}, upsert=True)
# Carol had no document → MongoDB creates {"address": CAROL, "balance": 2}
```
:::

:::only java
```java
updateOne(eq("address", CAROL), inc("balance", 2), new UpdateOptions().upsert(true))
// Carol had no document → MongoDB creates { address: CAROL, balance: 2 }
```
:::

**`$setOnInsert`** sets fields **only when the upsert inserts a new document**. If the document already exists, it does nothing.

:::only typescript
```typescript
updateOne({ txHash: 'T', logIndex: 0 }, { $setOnInsert: evt }, { upsert: true })
// 1st call: no match → inserts evt.
// 2nd call: match found → changes nothing. Still one document.
```
:::

:::only python
```python
update_one({"txHash": "T", "logIndex": 0}, {"$setOnInsert": event}, upsert=True)
# 1st call: no match → inserts event.
# 2nd call: match found → changes nothing. Still one document.
```
:::

:::only java
```java
updateOne(and(eq("txHash", "T"), eq("logIndex", 0)), new Document("$setOnInsert", details), new UpdateOptions().upsert(true))
// 1st call: no match → inserts the details.
// 2nd call: match found → changes nothing. Still one document.
```
:::

That is how you make "write this event" safe to repeat. Running it twice has the same effect as running it once. That property is called **idempotent**.

### MongoDB: what updateOne's result tells you {#mongo-result}

{{python: `update_one` || `updateOne`}} returns an object:

:::only typescript
```typescript
const res = await transfers.updateOne(filter, { $setOnInsert: evt }, { upsert: true });
res.matchedCount   // 1 if an existing document matched the filter, else 0
res.modifiedCount  // 1 if an existing document actually changed
res.upsertedCount  // 1 if a NEW document was inserted, else 0
```
:::

:::only python
```python
result = await transfers.update_one(query, {"$setOnInsert": event}, upsert=True)
result.matched_count    # 1 if an existing document matched the filter, else 0
result.modified_count   # 1 if an existing document actually changed
result.upserted_id      # the _id of the NEW document if one was inserted, else None
```
:::

:::only java
```java
UpdateResult result = transfers.updateOne(filter, new Document("$setOnInsert", details), UPSERT);
result.getMatchedCount();    // 1 if an existing document matched the filter, else 0
result.getModifiedCount();   // 1 if an existing document actually changed
result.getUpsertedId();      // the _id of the NEW document if one was inserted, else null
```
:::

{{typescript: `res.upsertedCount === 1` || python: `result.upserted_id is not None` || java: `result.getUpsertedId() != null`}} is how you know "this is the first time I've seen this event". The code ignores this value: see [claim 3](#claim-3).

**Careful: {{typescript: `upsertedCount === 0` || python: `upserted_id is None` || java: `getUpsertedId() == null`}} only means "nothing was inserted".** In general the existing document might still have been *changed* ({{typescript: `modifiedCount: 1` || python: `modified_count` is 1 || java: `getModifiedCount()` is 1}}), for example with `$set`. Here the update is **only `$setOnInsert`**, which never changes an existing document, so there are just two outcomes:

| Situation | {{typescript: upsertedCount || python: upserted_id || java: getUpsertedId()}} | {{typescript: matchedCount || python: matched_count || java: getMatchedCount()}} | {{typescript: modifiedCount || python: modified_count || java: getModifiedCount()}} |
|---|---|---|---|
| New event | {{typescript: 1 || the new _id}} | 0 | 0 |
| Already stored | {{typescript: 0 || python: None || java: null}} | 1 | always 0 |

That's why `$setOnInsert` suits events: a Transfer log is an **immutable fact**, so you insert it once and never touch it again, and {{typescript: `upsertedCount` || python: `upserted_id` || java: `getUpsertedId()`}} gives a clean yes/no to "is this new?".

### MongoDB: one write is atomic, several are not {#mongo-transactions}

- One operation on **one document** is atomic: it fully happens or doesn't happen.
- **Several operations are not atomic together.** If the program crashes between operation 1 and operation 2, operation 1 has happened and operation 2 hasn't.

To make several writes all-or-nothing you use a **transaction**. First, where `client` comes from: it's the **`MongoClient`**, the connection to the MongoDB server. The hierarchy is client → database → collection:

:::only typescript
```typescript
const client = await MongoClient.connect(url);   // connection to the server (main.ts calls it "mongo")
const db = client.db();                          // a database
const transfers = db.collection('transfers');    // a collection
```
:::

:::only python
```python
client = AsyncMongoClient(url)             # connection to the server
db = client.get_default_database()         # the database that the url names
transfers = db["transfers"]                # a collection
```
:::

:::only java
```java
MongoClient client = MongoClients.create(url);             // connection to the server
MongoDatabase db = client.getDatabase("indexer");          // a database
var transfers = db.getCollection("transfers");             // a collection
```
:::

Then the transaction:

:::only typescript
```typescript
const session = client.startSession();           // a session groups operations together
try {
  await session.withTransaction(async () => {    // BEGIN
    await transfers.updateOne(filter, update, { upsert: true, session });
    await balances.updateOne(a, b, { session });
  });                                            // COMMIT if the function finished, ROLLBACK if it threw
} finally {
  await session.endSession();                    // cleanup: a correct use of finally
}
```
:::

:::only python
```python
async def writes(session):
    await transfers.update_one(query, update, upsert=True, session=session)
    await balances.update_one(a, b, session=session)

async with client.start_session() as session:    # a session groups operations together
    await session.with_transaction(writes)       # BEGIN, then writes(session), then COMMIT,
                                                 # or ROLLBACK if it raised an error
```
:::

:::only java
```java
try (ClientSession session = client.startSession()) {      // a session groups operations together
    session.withTransaction(() -> {                        // BEGIN
        transfers.updateOne(session, filter, update, UPSERT);
        balances.updateOne(session, a, b);
        return null;
    });                                                    // COMMIT if it finished, ROLLBACK if it threw
}
```
:::

- If the function finishes, all its writes are saved together. If it {{python: raises an error || throws}}, or the process dies, **none** are kept.
- Other readers never see a half-done transaction.
- **Every operation must pass {{typescript: `{ session }` || the session}}.** One that doesn't runs outside the transaction and is kept even on rollback.
- {{python: `with_transaction` || `withTransaction`}} may run your function **more than once** on temporary errors, so don't put one-time side effects (emails, HTTP calls) inside it.
- It's the same as SQL's `BEGIN … COMMIT / ROLLBACK`.

Transactions need MongoDB running as a "replica set", which production setups are. {{typescript: In tests, `MongoMemoryReplSet` provides one. || Tests can start one in a container.}}

### MongoDB: unique and compound indexes {#mongo-indexes}

An index has two possible jobs:

1. **Speed**: find documents by those fields quickly, like a book's index. Every index does this.
2. **A rule**: with {{typescript: `{ unique: true }` || python: `unique=True` || java: `unique(true)`}}, MongoDB rejects duplicates, like a SQL `UNIQUE` constraint.

Indexes are created **per collection**:

:::only typescript
```typescript
db.collection('balances').createIndex({ address: 1 })                            // fast lookup by address (1 = ascending)
db.collection('transfers').createIndex({ txHash: 1, logIndex: 1 }, { unique: true }) // compound + unique
```
:::

:::only python
```python
db["balances"].create_index([("address", 1)])                                    # fast lookup by address (1 = ascending)
db["transfers"].create_index([("txHash", 1), ("logIndex", 1)], unique=True)     # compound + unique
```
:::

:::only java
```java
db.getCollection("balances").createIndex(ascending("address"));                 // fast lookup by address
db.getCollection("transfers").createIndex(ascending("txHash", "logIndex"),
        new IndexOptions().unique(true));                                       // compound + unique
```
:::

- **Each collection has its own indexes**, and uniqueness is checked within that collection only.
- **Compound index**: built on several fields together. A compound unique index enforces the **combination**, while each field can repeat on its own:

| txHash | logIndex | Allowed? |
|---|---|---|
| T | 0 | ✔ |
| T | 1 | ✔ same txHash, different logIndex |
| U | 0 | ✔ same logIndex, different txHash |
| T | 0 | ✘ E11000 duplicate key |

- **The rule applies to every write, not just inserts.** {{python: `insert_one`, `insert_many`, an upsert that inserts, `replace_one`, and an `update_one` || `insertOne`, `insertMany`, an upsert that inserts, `replaceOne`, and an `updateOne`}} that changes a key field into a collision all throw **E11000 duplicate key**.
- **You need it even with upsert.** Two workers running the same upsert at the same moment can both see "no match" and both insert. The unique index makes the second one fail.
- Calling {{python: `create_index` || `createIndex`}} again with the same definition does nothing, so running it at every startup (as {{typescript: `ensureIndexes()` || python: `ensure_indexes()` || java: `Indexes.ensure()`}} does) is safe.
- Senior detail: creating a unique index **fails** if the collection already contains duplicates. That matters here, because an older version of the indexer may have stored some.
- A document missing an indexed field counts as `null`, so two documents both missing it collide. Each index also slows writes a little and uses memory.

### Redis: TTL and NX {#redis-ttl}

TTL (time to live) makes a key delete itself after some time.

:::only typescript
```typescript
await redis.set(key, value, 'EX', 300);   // expires in 300 seconds = 5 minutes
```
:::

:::only python
```python
await redis.set(key, value, ex=300)   # expires in 300 seconds = 5 minutes
```
:::

:::only java
```java
redis.set(key, value, SetParams.setParams().ex(300));   // expires in 300 seconds = 5 minutes
```
:::

**Important: Redis has no default TTL.** If you don't pass {{python: `ex` (or `px` for milliseconds) || java: `ex` (or `px` for milliseconds) || typescript: `EX` (or `PX` for milliseconds)}}, the key stays **forever**, until someone deletes it or Redis evicts it. See [claim 8](#claim-8).

:::only typescript
```typescript
await redis.set(key, value, 'NX');  // writes ONLY if the key doesn't exist yet
```
:::

:::only python
```python
await redis.set(key, value, nx=True)  # writes ONLY if the key doesn't exist yet
```
:::

:::only java
```java
redis.set(key, value, SetParams.setParams().nx());  // writes ONLY if the key doesn't exist yet
```
:::

`NX` means "not exists". There's also `XX`: only if it already exists. You can combine options: {{typescript: `redis.set(key, value, 'EX', 30, 'NX')` || python: `redis.set(key, value, ex=30, nx=True)` || java: `redis.set(key, value, SetParams.setParams().ex(30).nx())`}}.

### Redis: the cache-aside pattern {#cache-aside}

```text
read:  value = GET key
       if missing: value = read MongoDB; SET key value   (fill the cache)
write: update MongoDB; DEL key                          (invalidate the cache)
```

**Invalidate** means delete the cached copy, so the next read refills it from MongoDB with fresh data.

In this system the two halves run in **different services**: the Balance API does the "read" half ({{typescript: `balanceRoute.ts` || python: `api.py` || java: `BalanceController.java`}}), and the indexer does the "write" half (it updates `balances` in MongoDB, then `DEL`s the keys with {{typescript: `invalidateMany` || python: `invalidate_many` || java: `invalidateMany`}}). On write, the writer **deletes** the cached value rather than writing the new one into Redis. That's simpler and safer: the writer doesn't need to know the final balance, and two writers can't leave the cache holding an older value written last. The next read fills the cache on demand.

**A race that leaves an old value in the cache:**

1. The API misses the cache for Bob and reads Bob = 5 from MongoDB.
2. The indexer updates Bob to 15 in MongoDB and runs `DEL bal:bob`.
3. The API, a moment late, runs `SET bal:bob 5`. That's the **old** value.

Now the cache says 5 while the database says 15. Without a TTL, the stale 5 stays until Bob's balance changes again, which could be never. A TTL is the safety net that limits staleness to, say, 5 minutes. That's why it matters that this code never sets one ([claim 8](#claim-8)).

### {{typescript: JavaScript: number vs bigint || python: Python: float vs int || java: Java: double vs BigInteger}} {#bigint}

:::only typescript
A JS `number` is a 64-bit floating-point value. It stores integers **exactly only up to 2^53 = 9,007,199,254,740,992** (`Number.MAX_SAFE_INTEGER` is that minus one). Above that, numbers get **rounded**:

```typescript
Number(1234567890123456789n)            // 1234567890123456800  ← last digits changed
```

With 18 decimals, 2^53 base units is about **0.009 tokens**. So almost every real transfer amount is bigger than what a `number` can hold exactly.

`bigint` holds integers of any size exactly. You write them with an `n`: `5n`, `10n ** 18n`. `BigInt('0x10')` parses hex, giving `16n`.
:::

:::only python
A Python `float` is a 64-bit floating-point value. It stores integers **exactly only up to 2^53 = 9,007,199,254,740,992**. Above that, numbers get **rounded**:

```python
int(float(1234567890123456789))         # 1234567890123456768  ← last digits changed
```

With 18 decimals, 2^53 base units is about **0.009 tokens**. So almost every real transfer amount is bigger than what a `float` can hold exactly.

A Python `int` holds integers of any size exactly: `10 ** 18` is no problem. `int("0x10", 16)` parses hex, giving `16`.
:::

:::only java
A Java `double` is a 64-bit floating-point value. It stores integers **exactly only up to 2^53 = 9,007,199,254,740,992**. Above that, numbers get **rounded**:

```java
String.format("%.0f", 1234567890123456789.0)   // 1234567890123456800  ← last digits changed
```

With 18 decimals, 2^53 base units is about **0.009 tokens**. So almost every real transfer amount is bigger than what a `double` can hold exactly.

A `BigInteger` holds integers of any size exactly. A `long` is exact too, but it ends at about 9 × 10^18, which is only 9 tokens. `new BigInteger("10", 16)` parses hex, giving `16`.
:::

### {{typescript: JavaScript: async/await and Promise.all || python: Python: async/await and asyncio.gather || java: Java: many threads at once}} {#promise-all}

:::only typescript
```typescript
await Promise.all(items.map((x) => doAsync(x)));
```

- `map` **starts every call immediately**, so they run concurrently, all at once.
- `Promise.all` waits for all of them. If one fails, it **rejects immediately, but it does not stop the others**. They keep running in the background.
- There's no limit on concurrency. 2,000 items means 2,000 simultaneous calls.
:::

:::only python
```python
await asyncio.gather(*(do_async(x) for x in items))
```

- `gather` **starts every call right away**, so they run concurrently, all at once.
- It waits for all of them. If one fails, `await` **raises that error immediately, but the others aren't stopped**. They keep running in the background.
- There's no limit on concurrency. 2,000 items means 2,000 simultaneous calls.
:::

:::only java
```java
allAtOnce(items, x -> work(x));   // the helper in TransferIndexer.java
```

- `supplyAsync` **starts every call right away**, each on a virtual thread of its own, so they run concurrently, all at once.
- `join()` waits for each result and throws if that call failed. **The other calls aren't stopped**: `allAtOnce` lets them finish before the error goes on to the caller.
- There's no limit on concurrency. 2,000 items means 2,000 simultaneous calls.
:::

### {{typescript: JavaScript || python: Python || java: Java}}: try / finally {#try-finally}

:::only typescript
```typescript
try {
  doWork();
} finally {
  cleanup();   // runs whether doWork succeeded OR threw
}
```

After `finally` runs, any error from `try` still continues upward to the caller. `finally` is for cleanup that must always happen, such as closing a file. It's wrong for "commit my progress", because progress should only be committed when the work **succeeded**. See [claim 1](#claim-1).

**With a `catch` too, the order is try → catch → finally:**

```typescript
try {
  doWork();            // 1. runs first
} catch (err) {
  handle(err);         // 2. runs only if doWork threw
} finally {
  cleanup();           // 3. ALWAYS runs last: after try if it succeeded, after catch if it threw
}
```

`finally` runs even if `catch` re-throws or returns. In `runOnce` there is **no catch**, so on an error the order is: try (throws) → finally (saves the cursor) → the error continues up to the `catch` in `main.ts`.
:::

:::only python
```python
try:
    do_work()
finally:
    clean_up()   # runs whether do_work succeeded OR raised an error
```

After `finally` runs, any error from `try` still continues upward to the caller. `finally` is for cleanup that must always happen, such as closing a file. It's wrong for "commit my progress", because progress should only be committed when the work **succeeded**. See [claim 1](#claim-1).

**With an `except` too, the order is try → except → finally:**

```python
try:
    do_work()              # 1. runs first
except Exception as error:
    handle(error)          # 2. runs only if do_work raised an error
finally:
    clean_up()             # 3. ALWAYS runs last: after try if it succeeded, after except if it failed
```

`finally` runs even if `except` raises again or returns. In `run_once` there is **no except**, so on an error the order is: try (raises) → finally (saves the cursor) → the error continues up to the `except` in `main.py`.
:::

:::only java
```java
try {
    doWork();
} finally {
    cleanUp();   // runs whether doWork succeeded OR threw
}
```

After `finally` runs, any error from `try` still continues upward to the caller. `finally` is for cleanup that must always happen, such as closing a file. It's wrong for "commit my progress", because progress should only be committed when the work **succeeded**. See [claim 1](#claim-1).

**With a `catch` too, the order is try → catch → finally:**

```java
try {
    doWork();                        // 1. runs first
} catch (RuntimeException e) {
    handle(e);                       // 2. runs only if doWork threw
} finally {
    cleanUp();                       // 3. ALWAYS runs last: after try if it succeeded, after catch if it threw
}
```

`finally` runs even if `catch` re-throws or returns. In `runOnce` there is **no catch**, so on an error the order is: try (throws) → finally (saves the cursor) → the error continues up to the `catch` in `IndexerMain.java`.
:::

## 3. The code, step by step {#walkthrough}

**One batch, in {{typescript: `transferIndexer.ts` || python: `transfer_indexer.py` || java: `TransferIndexer.java`}}** ({ref:run-once}). {{typescript: `main.ts` || python: `main.py` || java: `IndexerMain.java`}} calls {{typescript: `runOnce` || python: `run_once` || java: `runOnce`}} in an endless loop ({ref:main-loop}). Say the newest block is 1000, and the indexer starts from block 0:

| Step | Lines | What happens |
|---|---|---|
| 1. Choose the blocks | {n:pick-range} | Newest is 1000, minus 12 confirmations is 988. The last finished block is -1, so this batch is blocks 0 to 499 |
| 2. Fetch the logs | {n:get-logs} | All transfers of our token in those blocks, in one request |
| 3. Decode | {n:decode-all} | Turns each log into a transfer, and asks the provider for its block's time |
| 4. Apply | {n:apply-all} | Stores each transfer and changes two balances |
| 5. Clean the cache | {n:invalidate} | Deletes the cached balance of every address that changed |
| 6. Save the position | {n:save-cursor} | Saves 499. It's in a `finally` block, so it runs whatever happened before |

The next call covers blocks 500 to 988. After that, {{typescript: `runOnce` || python: `run_once` || java: `runOnce`}} returns 0 and the loop waits 4 seconds for new blocks.

**One transfer, in {{typescript: `apply` || python: `_apply` || java: `apply`}}** ({ref:apply}):

| Step | Lines | Safe to repeat? |
|---|---|---|
| Store the transfer | {n:store-transfer} | Yes: the second time, `$setOnInsert` changes nothing |
| Change both balances | {n:inc-balances} | No: `$inc` adds again each time |

**One balance request, in {{typescript: `balanceRoute.ts` || python: `api.py` || java: `BalanceController.java`}}:** look in Redis ({ref:route-cache}). If it isn't there, read MongoDB ({ref:route-read}) and store a copy in Redis ({ref:route-fill}).

**Notice the pattern.** The work of a batch is many separate writes in two databases, followed by one write that says "done". Every bad moment is a gap between two of those writes.

## 4. The nine claims {#claims}

The examples use the test's two transfers: **Alice sends Bob 5 in block 10, and Bob sends Carol 2 in the same transaction.** The right balances are Alice -5, Bob 3, Carol 2.

### Claim 1: a failed batch is tried again {#claim-1}

**Verdict: False.** The loop tries again, but from the next batch.

**Evidence:**
- The position is saved in a `finally` block ({ref:finally-block}), so it's saved after a failure too.
- The loop catches the error, waits and calls {{typescript: `runOnce` || python: `run_once` || java: `runOnce`}} again ({ref:main-catch}).
- {{typescript: `runOnce` || python: `run_once` || java: `runOnce`}} begins by reading the saved position ({ref:read-cursor}), which has already moved past the failed blocks.

**Timeline:**

```text
TIME     INDEXER                                     SAVED POSITION
0 s      batch 500–988: fetches 2,000 transfers      499
2 s      the provider answers a call with an error   499
2 s      finally: saves 988                          988
2 s      {{typescript: main.ts || python: main.py || java: main()}} logs the error and waits            988
6 s      {{python: run_once || runOnce}}: starts from block 989             988
later    blocks 500–988 are never read again
```

:::box warn The trap
Each half of the claim is true: the error does reach the loop, and the loop does run again. What matters is **what state** the next attempt starts from.
:::

**The fix:** save the position as the last step inside the normal flow, and let the error stop the function before it:

:::only typescript
```typescript
const events = await Promise.all(logs.map((log) => this.decode(log)));
await Promise.all(events.map((evt) => this.apply(evt, touched)));
await this.cache.invalidateMany([...touched]);
await this.cursor.set(this.config.token, toBlock); // only reached if nothing failed
```
:::

:::only python
```python
events = await asyncio.gather(*(self._decode(log) for log in logs))
await asyncio.gather(*(self._apply(event, touched) for event in events))
await self._cache.invalidate_many(touched)
await self._cursor.save(self._config.token, to_block)    # only reached if nothing failed
```
:::

:::only java
```java
List<TransferEvent> events = allAtOnce(logs, this::decode);
allAtOnce(events, event -> apply(event, touched));
cache.invalidateMany(touched);
cursor.set(config.token(), toBlock);   // only reached if nothing failed
```
:::

This makes replays more common, so claim 3 must be fixed too.

**The question that finds it:** "When this fails, where does the next attempt start?"

**Concept:** [save the checkpoint only after the work succeeded](lesson:idempotency-and-retries#idempotency-tools).

### Claim 2: transfers applied at the same time are all counted {#claim-2}

**Verdict: True.**

**Evidence:**
- All transfers of a batch are applied together ({ref:apply-all}).
- Each balance changes through one `$inc` ({ref:inc-balances}), and MongoDB applies it to the document as one step.

**Two ways to add 5 and 3 to a balance of 10:**

```text
READ, ADD, WRITE BACK              $inc
A reads 10                         A: add 5 → 15
B reads 10                         B: add 3 → 18
A writes 15
B writes 13  (A's 5 is lost)
```

:::box warn The trap
"Many writes to the same document at the same time" sounds dangerous. It's only dangerous when the new value was calculated from an old copy.
:::

**The question that finds it:** "Does this write depend on a value that was read earlier?"

**Concept:** [atomicity: one update to one document is one step](lesson:atomicity#atomicity-tools).

### Claim 3: reading the same blocks twice is harmless {#claim-3}

**Verdict: False.** The transfers are safe, the balances aren't.

**Evidence:**
- Storing the transfer is safe to repeat ({ref:set-on-insert}).
- The two `$inc` updates come after it and run every time ({ref:inc-balances}). Nothing checks whether the transfer was new.

**Timeline** (a deploy stops the indexer at a bad moment):

```text
INDEXER                                  ALICE  BOB  CAROL
instance 1: stores both transfers
instance 1: changes the balances         -5     3    2
instance 1: is stopped by the deploy,
            before saving its position
instance 2: starts from the old position,
            reads block 10 again
instance 2: both transfers exist already
instance 2: changes the balances again   -10    6    4
```

**The fix:** change the balances only when the transfer is new, and make the three writes one transaction:

:::only typescript
```typescript
await session.withTransaction(async () => {
  const stored = await transfers.updateOne(
    { txHash: evt.txHash, logIndex: evt.logIndex },
    { $setOnInsert: evt },
    { upsert: true, session },
  );
  if (stored.upsertedCount === 0) return; // already counted
  await balances.updateOne({ address: evt.from }, { $inc: { balance: negated } }, { upsert: true, session });
  await balances.updateOne({ address: evt.to }, { $inc: { balance: amount } }, { upsert: true, session });
});
```
:::

:::only python
```python
async def store_and_count(session):
    stored = await transfers.update_one(
        {"txHash": event["txHash"], "logIndex": event["logIndex"]},
        {"$setOnInsert": event},
        upsert=True, session=session,
    )
    if stored.upserted_id is None:
        return    # already counted
    await balances.update_one({"address": event["from"]}, {"$inc": {"balance": negated}}, upsert=True, session=session)
    await balances.update_one({"address": event["to"]}, {"$inc": {"balance": amount}}, upsert=True, session=session)

await session.with_transaction(store_and_count)
```
:::

:::only java
```java
session.withTransaction(() -> {
    var stored = transfers.updateOne(session,
            and(eq("txHash", event.txHash()), eq("logIndex", event.logIndex())),
            new Document("$setOnInsert", event.details()),
            UPSERT);
    if (stored.getUpsertedId() == null) return null;   // already counted
    balances.updateOne(session, eq("address", event.sender()), inc("balance", negated), UPSERT);
    balances.updateOne(session, eq("address", event.receiver()), inc("balance", amount), UPSERT);
    return null;
});
```
:::

**Why the check isn't enough without the transaction:** the instance could stop right after storing the transfer. The next one finds it already stored, skips the balances, and that transfer is never counted. The check would turn "counted twice" into "never counted".

**The question that finds it:** "If this ran again from the top, which lines would change something?"

**Concepts:** [idempotency: act only on new facts](lesson:idempotency-and-retries#idempotency-tools) and [atomicity: several writes need a transaction](lesson:atomicity#atomicity-tools).

### Claim 4: losing Redis loses nothing important {#claim-4}

**Verdict: True.**

**Evidence:**
- {{typescript: `main.ts` || python: `main.py` || java: `IndexerMain.java`}} creates a `MongoCursorStore` ({ref:choose-cursor}). The position is a document in MongoDB ({ref:mongo-cursor}).
- When a balance isn't in Redis, the API reads it from MongoDB ({ref:route-read}) and stores a copy again ({ref:route-fill}).

:::box warn The trap
{{java: There's also a store || typescript: `cursorStore.ts` also has a store || python: `cursor_store.py` also has a store}} that uses Redis ({ref:redis-cursor}). If you stop reading there, the claim looks false. Click the class name: nothing creates one.
:::

The unused class is a risk of its own. Someone could switch to it later, and Redis may drop data when its memory is full or when it restarts. The position is the only record of what has been done, so it belongs in a database that keeps its data.

**The question that finds it:** "Which of these is really used?"

### Claim 5: two transfers in one transaction are refused {#claim-5}

**Verdict: False.** Both are stored.

**Evidence:**
- The unique index covers `txHash` and `logIndex` together ({ref:transfer-index}).
- The test data contains this very case: two transfers of the same block share a transaction hash ({ref:same-transaction}).

**The rule:** an index on two fields refuses a repeated pair, not a repeated value. The [table above](#mongo-indexes) shows the four cases.

**The question that finds it:** "Unique on what, exactly?"

### Claim 6: amounts are always exact {#claim-6}

**Verdict: False.** They pass through {{typescript: a JavaScript number || python: a `float` || java: a `double`}}.

**Evidence:**
- {{typescript: `Number(BigInt(word))` || python: `float(int(word, 16))` || java: `doubleValue()`}} turns an exact value into a rounded one ({ref:to-number}).
- {{typescript: `toLocaleString('fullwide')` || python: The format `.0f` || java: The format `%.0f`}} prints the rounded value without an exponent ({ref:fullwide}), so nothing looks wrong.
- The `Decimal128` made from that text ({ref:to-decimal}) is an exact copy of a rounded number.

**One amount on its way to the database:**

| Step | Value |
|---|---|
| On the blockchain | 1234567890123456789 |
| {{typescript: `BigInt(word)` || python: `int(word, 16)` || java: `new BigInteger(…)`}} | 1234567890123456789 |
| {{typescript: `Number(...)` || python: `float(...)` || java: `doubleValue()`}} | {{python: 1234567890123456768 || 1234567890123456800}} |
| Stored | {{python: 1234567890123456768 || 1234567890123456800}} |

{{python: 21 units are missing || That's 11 units too many}}, from one transfer. Over millions of transfers, the balances no longer match the chain.

**The fix:** {{typescript: `return BigInt(word).toString();` || python: `return str(int(word, 16))` || java: `return new BigInteger(word.substring(2), 16).toString();`}}, and a test with an amount above 2^53.

**The question that finds it:** "Which types does this value pass through on its way?"

**Concept:** {{typescript: number vs bigint || python: float vs int || java: double vs BigInteger}}, [above](#bigint).

### Claim 7: one request per transfer, all at once {#claim-7}

**Verdict: True.**

**Evidence:**
- {{typescript: `decode` || python: `_decode` || java: `decode`}} fetches the block of its own transfer ({ref:get-block}).
- {{typescript: `map` starts `decode` for every transfer immediately ({ref:decode-all}). `Promise.all` waits, but doesn't slow anything down. || python: `asyncio.gather` starts `_decode` for every transfer immediately ({ref:decode-all}). It waits for them, but doesn't slow anything down. || java: `allAtOnce` starts `decode` for every transfer immediately, each on its own thread ({ref:decode-all}). It waits for them, but doesn't slow anything down.}}
- {{typescript: By itself, `ethers` would share one request between equal questions asked within a quarter of a second. `main.ts` turns that off ({ref:make-provider}). || Nothing keeps a block that was already fetched, so transfers of the same block ask for it again.}}

**What breaks:** 3,000 requests where 400 would do. This is called the **N+1 problem**: one call per item, when one call per different value is enough. The provider answers some of them with status 429 ("too many requests"){{typescript: . `ethers` waits and tries those again by itself, up to 12 times. If that isn't enough, || ,}} the batch fails, and because of claim 1 its transfers are skipped. Two mistakes that look small on their own become lost data together.

**The fix:** ask once for each block, and only a few at a time. {{typescript: `p-limit` is a small library that does the second part || python: A **semaphore** does the second part: it lets at most 10 in || java: A pool of 10 threads does the second part}}:

:::only typescript
```typescript
const limit = pLimit(10); // at most 10 requests at the same time
const numbers = [...new Set(logs.map((l) => l.blockNumber))]; // each block once
const blocks = await Promise.all(
  numbers.map((n) => limit(() => this.provider.getBlock(n))),
);
```
:::

:::only python
```python
limit = asyncio.Semaphore(10)    # at most 10 requests at the same time

async def fetch(number):
    async with limit:
        return await self._provider.get_block(number)

numbers = {log.block_number for log in logs}    # each block once
blocks = await asyncio.gather(*(fetch(number) for number in numbers))
```
:::

:::only java
```java
try (var threads = Executors.newFixedThreadPool(10)) {   // at most 10 requests at the same time
    var running = logs.stream().map(Log::blockNumber).distinct()   // each block once
            .map(number -> CompletableFuture.supplyAsync(() -> provider.getBlock(number), threads))
            .toList();
    List<Block> blocks = running.stream().map(CompletableFuture::join).toList();
}
```
:::

**The question that finds it:** "Is something remote called once per item? How many run at the same time?"

### Claim 8: a cached balance is at most 5 minutes old {#claim-8}

**Verdict: False.** It never expires.

**Evidence:**
- `BALANCE_TTL_SECONDS` is defined ({ref:ttl-constant}), and nothing reads it.
- The write to Redis passes {{typescript: `NX` but no `EX` || python: `nx` but no `ex` || java: `nx` but no `ex`}} ({ref:cache-set}), and Redis has no default expiry.

**Timeline** (Bob's balance goes from 5 to 15):

```text
TIME    BALANCE API             INDEXER               REDIS
0 ms    reads Bob = 5 (MongoDB)                       empty
1 ms                            Bob is now 15
2 ms                            deletes Bob's entry   empty
3 ms    stores Bob = 5                                5
later   everyone sees 5 until Bob's next transfer
```

The indexer did everything right, and the cache is still wrong. An expiry is the safety net for this: with {{typescript: `EX 300` || `ex` set to 300}}, the mistake would last at most 5 minutes.

:::box warn The trap
A constant with a good name looks like proof. It only proves that somebody meant to use it.
:::

**The fix:** {{typescript: `redis.set(key(address), balance.toString(), 'EX', BALANCE_TTL_SECONDS)` || python: `redis.set(cache_key(address), str(balance), ex=BALANCE_TTL_SECONDS)` || java: `redis.setex(key(address), BALANCE_TTL_SECONDS, balance.toString())`}}.

**The question that finds it:** "Where is this setting used?"

**Concept:** [the race that makes an expiry important](lesson:redis#cache-aside).

### Claim 9: the replay test can't see a double count {#claim-9}

**Verdict: True.**

**Evidence:**
- The test runs the same blocks twice, which is the right idea ({ref:replay-test}).
- Then it only counts the stored transfers ({ref:count-only}). That number stays 2, because storing is safe to repeat.

**The fix:** check what the test's name promises:

:::only typescript
```typescript
expect(await balanceOf(ALICE)).toBe(-5n);
expect(await balanceOf(BOB)).toBe(3n);
expect(await balanceOf(CAROL)).toBe(2n); // these fail today
```
:::

:::only python
```python
assert await balance_of(ALICE) == -5
assert await balance_of(BOB) == 3
assert await balance_of(CAROL) == 2    # these fail today
```
:::

:::only java
```java
assertEquals(-5, balanceOf(ALICE));
assertEquals(3, balanceOf(BOB));
assertEquals(2, balanceOf(CAROL));   // these fail today
```
:::

**The question that finds it:** "If the code were broken, would this test fail?"

## 5. Traps {#traps}

| What sounds right | Why it isn't |
|---|---|
| "The error reaches the loop, and the loop retries" | It retries from a position that already moved |
| "Many updates to one balance at once: that's a race" | `$inc` is one step, and additions can happen in any order |
| "The transfer is stored only once, so it's counted only once" | Storing and counting are separate writes, and only the first is protected |
| "{{typescript: `BigInt` || python: `int` || java: `BigInteger`}} and `Decimal128` are exact" | They are, but a {{typescript: `Number` || python: `float` || java: `double`}} sits between them |
| "There's a Redis version of the position, so it may be lost" | It exists, but nothing uses it |
| "The constant says 300 seconds" | Nothing reads the constant |

## 6. The concepts this exercise trains {#concepts}

The README's rules come down to one sentence: **the same transfer may arrive more than once, and it must count exactly once.** Claims 1 and 3 are the two ways to break it.

**[Idempotency](lesson:idempotency-and-retries), from this angle:** an operation is idempotent when doing it twice has the same effect as doing it once. "Set the balance to 15" is. "Add 5" isn't, so it needs a guard.

**Checkpoints, from this angle:** the position is a bookmark that means "everything up to here is done".

| When it's saved | After a crash |
|---|---|
| Too early | The work is **skipped**, and nobody notices |
| After the work | The work is **repeated**, which is fine if it's idempotent |

So save it late, and make the work safe to repeat. One without the other isn't enough.

**[Atomicity](lesson:atomicity), from this angle:** one `$inc` is one step, so claim 2 is true. A transfer needs three writes, and three steps have two gaps where an instance can stop.

**Caching, from this angle:** deleting the old copy is the normal way to refresh a cache, and it can lose a race. The expiry limits the damage.

## 7. A model answer {#model-answer}

| # | Verdict | Justification |
|---|---|---|
| 1 | False | The position is saved in `finally` ({ref:finally-block}), even after a failure. The loop's next call starts after the failed batch, so its transfers are skipped |
| 2 | True | Each balance changes through `$inc` ({ref:inc-balances}), which MongoDB applies as one step. No old value is written back, so nothing is lost |
| 3 | False | `$setOnInsert` protects the stored transfer ({ref:set-on-insert}), but both `$inc` updates run again ({ref:inc-balances}). A replay doubles the balances |
| 4 | True | {{typescript: `main.ts` || python: `main.py` || java: `IndexerMain.java`}} uses the MongoDB store for the position ({ref:choose-cursor}), and the API reads MongoDB when Redis is empty ({ref:route-read}) |
| 5 | False | The unique index is on `txHash` and `logIndex` together ({ref:transfer-index}), and two transfers of one transaction have different log indexes |
| 6 | False | {{typescript: `Number(BigInt(word))` || python: `float(int(word, 16))` || java: `doubleValue()`}} rounds above 2^53 ({ref:to-number}). Everything after it is exact, but works with a rounded value |
| 7 | True | {{typescript: `decode` || python: `_decode` || java: `decode`}} calls {{typescript: `getBlock` || python: `get_block` || java: `getBlock`}} for each transfer ({ref:get-block}) and all of them start at once ({ref:decode-all}) |
| 8 | False | The constant is never used ({ref:ttl-constant}), and `set` passes no expiry ({ref:cache-set}). The entry stays until the address has another transfer |
| 9 | True | It only counts transfers ({ref:count-only}), and that number stays 2 even when the balances are doubled |
