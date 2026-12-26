---
summary: Fast shared memory for caches, locks and counters, what it can lose, and a quick reference.
technology: Redis
languages: [python, java, typescript]
---

The first part explains Redis **from zero**: what it is and how the parts you'll meet most often behave. The last part is the **quick reference**: one line per command.

The quick reference shows raw commands. {{typescript: The ioredis client exposes each as a method with the same name, e.g. `redis.set(key, value, 'EX', 30)`. || python: The redis-py client exposes each as a method with the same name, e.g. `redis.set(key, value, ex=30)`. Only `DEL` is called `redis.delete`, because `del` is a Python keyword. || java: The Jedis client exposes each as a method with the same name, e.g. `redis.set(key, value, SetParams.setParams().ex(30))`.}}

## What it is

Redis is an **in-memory key-value store**: a giant dictionary living in RAM, shared over the network. Reads and writes take well under a millisecond. Typical uses are caches, locks, counters and queues.

Because it lives in memory, Redis is **not the place for your source of truth**. Depending on its configuration it can lose recent writes on a restart, and it can **evict** (delete) keys when memory fills up. Data you can't afford to lose belongs in MongoDB or PostgreSQL. Redis only holds copies.

## The commands you need

```text
SET stock:lamp "15"          → store a value under a key
GET stock:lamp               → "15"   (or nil if the key doesn't exist)
DEL stock:lamp stock:chair   → delete one or more keys
```

In {{typescript: TypeScript with the **ioredis** client || python: Python with the **redis-py** client || java: Java with the **Jedis** client}}:

:::only typescript
```typescript
await redis.set('stock:lamp', '15');
const raw = await redis.get('stock:lamp'); // '15' or null
await redis.del('stock:lamp', 'stock:chair');
```
:::

:::only python
```python
redis.set("stock:lamp", "15")
raw = redis.get("stock:lamp")    # "15" or None
redis.delete("stock:lamp", "stock:chair")
```
:::

:::only java
```java
redis.set("stock:lamp", "15");
String raw = redis.get("stock:lamp");   // "15" or null
redis.del("stock:lamp", "stock:chair");
```
:::

## TTL: expiry

TTL (time to live) makes a key delete itself after some time.

:::only typescript
```typescript
await redis.set(key, value, 'EX', 300);   // expires in 300 seconds = 5 minutes
```
:::

:::only python
```python
redis.set(key, value, ex=300)    # expires in 300 seconds = 5 minutes
```
:::

:::only java
```java
redis.set(key, value, SetParams.setParams().ex(300));   // expires in 300 seconds = 5 minutes
```
:::

**Important: Redis has no default TTL.** If you don't pass {{typescript: `EX` (or `PX` for milliseconds) || `ex` (or `px` for milliseconds)}}, the key stays **forever**, until someone deletes it or Redis evicts it.

## NX: only if it doesn't exist

:::only typescript
```typescript
await redis.set(key, value, 'NX');  // writes ONLY if the key doesn't exist yet
```
:::

:::only python
```python
redis.set(key, value, nx=True)    # writes ONLY if the key doesn't exist yet
```
:::

:::only java
```java
redis.set(key, value, SetParams.setParams().nx());   // writes ONLY if the key doesn't exist yet
```
:::

`NX` means "not exists". There's also `XX`: only if it already exists. You can combine options: {{typescript: `redis.set(key, value, 'EX', 30, 'NX')` || python: `redis.set(key, value, ex=30, nx=True)` || java: `redis.set(key, value, SetParams.setParams().ex(30).nx())`}}.

## Atomic operations and locks {#redis-atomic}

Each single Redis command is atomic. A **sequence** of commands is not.

An example setting: a company runs **two copies of a background worker** (two separate processes, often on different machines) for redundancy. Only one should work on a given job at a time, so before working each one calls `acquire()` to take a lock in Redis. "Worker A" and "worker B" are those two processes, calling it at nearly the same moment. The comments show what each one sees.

:::only typescript
```typescript
const holder = await redis.get(key);   // worker A: null      worker B: null
if (holder === null) {
  await redis.set(key, id, 'EX', 30);  // worker A sets       worker B sets
  return true;                          // BOTH return true. The lock is broken.
}
```
:::

:::only python
```python
holder = redis.get(key)            # worker A: None      worker B: None
if holder is None:
    redis.set(key, my_id, ex=30)   # worker A sets       worker B sets
    return True                    # BOTH return True. The lock is broken.
```
:::

:::only java
```java
String holder = redis.get(key);                       // worker A: null      worker B: null
if (holder == null) {
    redis.set(key, myId, SetParams.setParams().ex(30));   // worker A sets       worker B sets
    return true;                                      // BOTH return true. The lock is broken.
}
```
:::

The same thing as a timeline:

| Time | Worker A | Worker B | Value in Redis |
|---|---|---|---|
| 1 | `GET lock` → {{python: None || null}} | | (none) |
| 2 | | `GET lock` → {{python: None || null}} | (none) |
| 3 | `SET lock A` → returns {{python: True || true}} | | A |
| 4 | | `SET lock B` → returns {{python: True || true}} | B |

Between A's `GET` and A's `SET`, B also ran `GET` and saw {{python: None || null}}, so both think they hold the lock. The fix is one atomic command, `SET key id NX EX 30`: Redis checks and sets in one step, so only one worker succeeds.

## The cache-aside pattern {#cache-aside}

```text
read:  value = GET key
       if missing: value = read MongoDB; SET key value   (fill the cache)
write: update MongoDB; DEL key                          (invalidate the cache)
```

**Invalidate** means delete the cached copy, so the next read refills it from MongoDB with fresh data.

Often the two halves run in **different processes**. In a shop, for example, the service behind the product page does the "read" half, and the warehouse service does the "write" half: it updates `stock` in MongoDB, then `DEL`s the affected keys. On write, the writer **deletes** the cached value rather than writing the new one into Redis. That's simpler and safer: the writer doesn't need to know the final count, and two writers can't leave the cache holding an older value written last. The next read fills the cache on demand.

## The race that makes TTL important

1. The product page misses the cache for lamps and reads lamp = 5 from MongoDB.
2. The warehouse updates the lamps to 15 in MongoDB and runs `DEL stock:lamp`.
3. The product page, a moment late, runs `SET stock:lamp 5`. That's the **old** value.

Now the cache says 5 while the database says 15. Without a TTL, the stale 5 stays until the number of lamps changes again, which could be never. A TTL is the safety net that limits staleness to, say, 5 minutes.

## {{typescript: ioredis-mock || python: fakeredis || java: jedis-mock}}

A fake in-memory Redis used in tests.

## Redis quick reference {#redis-reference}
### Strings (plain key → value)

| Command | What it is |
|---|---|
| `SET key value` | Stores a value under a key, replacing any old value and its TTL. |
| `SET … EX seconds` / `PX ms` | Also gives the key a time to live in seconds / milliseconds. |
| `SET … NX` | Writes only if the key doesn't exist yet (returns nil otherwise); the basis of a lock. |
| `SET … XX` | Writes only if the key already exists. |
| `SET … KEEPTTL` | Replaces the value but keeps the key's existing TTL. |
| `GET key` | Returns the value, or nil if the key doesn't exist. |
| `GETDEL key` | Returns the value and deletes the key in one step. |
| `MSET` / `MGET` | Sets / gets several keys in one command. |
| `INCR` / `INCRBY n` | Adds 1 / n to a number stored in a key, atomically. |
| `DECR` / `DECRBY n` | Subtracts 1 / n, atomically. |

### Keys and expiry

| Command | What it is |
|---|---|
| `DEL key …` | Deletes one or more keys. |
| `UNLINK key …` | Deletes keys, freeing the memory in the background (non-blocking). |
| `EXISTS key` | Returns 1 if the key exists, else 0. |
| `EXPIRE key seconds` | Sets a TTL on an existing key. |
| `TTL key` | Seconds left before expiry; -1 means no TTL (lives forever), -2 means the key doesn't exist. |
| `PERSIST key` | Removes the TTL so the key lives forever. |
| `TYPE key` | Returns the kind of value stored (string, hash, list…). |
| `SCAN cursor MATCH pattern` | Iterates over keys in small batches; safe in production. |
| `KEYS pattern` | Lists all matching keys at once; blocks the server, so avoid it in production. |

### Hashes (a key holding a small object)

| Command | What it is |
|---|---|
| `HSET key field value` | Sets a field inside the hash. |
| `HGET key field` | Gets one field. |
| `HGETALL key` | Gets every field and value. |
| `HDEL key field` | Removes a field. |
| `HINCRBY key field n` | Adds n to a numeric field, atomically. |

### Lists (ordered, used as simple queues)

| Command | What it is |
|---|---|
| `LPUSH` / `RPUSH` | Adds values to the start / end of a list. |
| `LPOP` / `RPOP` | Removes and returns a value from the start / end. |
| `BLPOP key timeout` | Like LPOP, but waits until a value arrives (blocking consumer). |
| `LRANGE key start stop` | Returns a range of elements (0 -1 = all). |

### Sets and sorted sets

| Command | What it is |
|---|---|
| `SADD` / `SREM` | Adds / removes members of a set (no duplicates). |
| `SISMEMBER` / `SMEMBERS` | Checks one member / returns all members. |
| `ZADD key score member` | Adds a member with a score to a sorted set. |
| `ZRANGE` / `ZRANGEBYSCORE` | Returns members by rank / by score range, in score order. |
| `ZINCRBY` | Adds to a member's score, atomically (leaderboards, counters). |

### Streams and pub/sub (messaging)

| Command | What it is |
|---|---|
| `XADD stream * field value` | Appends an entry to a stream (a durable, append-only log). |
| `XREADGROUP` | Reads new entries as part of a consumer group, so each entry goes to one consumer. |
| `XACK` | Marks an entry as processed; unacknowledged entries can be re-delivered. |
| `PUBLISH channel message` | Sends a message to everyone currently subscribed; nothing is stored. |
| `SUBSCRIBE channel` | Listens for messages on a channel. |

### Atomic groups of commands

| Command | What it is |
|---|---|
| `MULTI` … `EXEC` | Queues commands and runs them together without other clients' commands in between. |
| `WATCH key` | Makes the next `EXEC` fail if the key changed after WATCH (optimistic locking). |
| `EVAL script` | Runs a Lua script on the server as one atomic step (e.g. "delete the lock only if I own it"). |
| Pipeline | A client feature ({{typescript: `redis.pipeline()` || python: `redis.pipeline(transaction=False)` || java: `redis.pipelined()`}}) that sends many commands in one round trip; faster, but not atomic. {{python: Without that option, redis-py also puts `MULTI` and `EXEC` around them. ||}} |

### Server behaviour worth knowing

| Item | What it is |
|---|---|
| No default TTL | A key without EX/PX/EXPIRE lives until deleted or evicted. |
| `maxmemory-policy` | What Redis does when memory is full, e.g. evict least-recently-used keys or refuse writes. |
| RDB / AOF | Optional persistence (snapshots / append log); without AOF, recent writes can be lost on restart. |
| Single-threaded commands | Each command runs alone, so one command is atomic; a sequence of commands is not. |
| `FLUSHALL` | Deletes every key in Redis; dangerous. |
