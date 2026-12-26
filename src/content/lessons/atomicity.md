---
summary: A step nobody can get into the middle of.
module: merchant-payouts
concept: Atomicity
---

## The idea {#atomicity-idea}

**An operation is atomic when nobody can see it half-done or act in the middle of it.** It happens completely, as one indivisible step, or (if it fails) not at all.

**Why this is a problem at all.** A backend serves many requests at the same time: several threads, several processes, often several machines. Each request is a sequence of small steps (read this, compute that, write this), and the steps of different requests **interleave**: request A does a step, then request B does a step, then A again. Between two of A's steps there's often a network call to a database, which takes about a millisecond. That's a long time, and other requests run in it.

**An everyday picture.** Two people share a bank account holding 100. Both stand at different ATMs and withdraw 80 at the same moment. Each ATM checks "is the balance ≥ 80?", sees 100, says yes, and pays out. The bank paid 160 from an account holding 100. Each check was correct when it was made, but it was out of date by the time the money left.

**The word has two meanings, and interviewers use both:**

| Meaning | What it promises | Example |
|---|---|---|
| **No interleaving** (isolation) | Nobody can act between the check and the write | Redis `SET key value NX`: "set only if absent" in one step |
| **All-or-nothing** | Either every part happens or none does | A database transaction that debits one account and credits another |

## What goes wrong {#check-then-act}

**1. Check-then-act.** The code checks a condition, then acts on it in a separate step. Two users register the same username:

```text
time  request A                         request B                         database
1     SELECT user 'sam' → not found                                       (no sam)
2                                       SELECT user 'sam' → not found     (no sam)
3     INSERT 'sam'                                                        sam (A)
4                                       INSERT 'sam'                      sam (A), sam (B)
      → two accounts with the same username
```

**2. Read-modify-write and the lost update.** The code reads a value, computes a new one, and writes it back. Two deposits of 5 into a balance of 10:

```text
time  request A                  request B                  stored balance
1     read balance → 10                                     10
2                                read balance → 10          10
3     write 10 + 5 = 15                                     15
4                                write 10 + 5 = 15          15   ← should be 20
```

One deposit vanished. Nobody got an error. This is a **lost update**: a write based on an old view of the data silently erases another write. Counters, balances, stock levels and sequence numbers are all exposed to it.

**3. The crash window.** A transfer debits one account, then credits another, as two writes. If the process crashes between them, the money has left one account and arrived nowhere. The time between two writes that must both happen is a **crash window**.

**The questions that find these bugs:**

- Is there a read, then a separate write that depends on what was read? Who else can write in between?
- Is there a check ("is it free?", "does it exist?", "is there enough?"), then a separate action?
- For every pair of writes that belong together: what if the process dies right between them?

## How it's solved {#atomicity-tools}

There are four ways to get atomicity. They're listed from the most preferred to the least.

**1. Make it one operation: a conditional write.** Push the check *into* the write, so the database does both in one step. The database guarantees that a single command or statement isn't interleaved with others on the same data.

| Problem | One atomic operation |
|---|---|
| Deposit 5 | Redis: `INCRBY balance 5`<br>MongoDB: `updateOne({ _id }, { $inc: { balance: 5 } })`<br>SQL: `UPDATE accounts SET balance = balance + 5 WHERE id = 1` |
| Withdraw 80 only if there's enough | SQL: `UPDATE accounts SET balance = balance - 80 WHERE id = 1 AND balance >= 80`, then check that 1 row changed<br>MongoDB: `updateOne({ _id, balance: { $gte: 80 } }, { $inc: { balance: -80 } })`, then check `modifiedCount === 1` |
| Take a lock only if it's free | Redis `SET lock owner NX PX 5000` |
| Username must be unique | A **unique index** on `username`: the second insert fails with a duplicate-key error |

Why a single Redis command is atomic: Redis executes commands **one at a time**, on one thread, so while `INCR` runs, no other client's command runs. Why a single SQL `UPDATE` or MongoDB `updateOne` is atomic: the database locks the row or document for the length of that one statement.

**2. Optimistic concurrency: compare-and-set.** When the new value needs real computation in your code, store a **version number** with the data. Read the value and its version, compute, then write *only if the version hasn't changed*:

```text
read:   { balance: 10, version: 7 }
write:  UPDATE accounts SET balance = 15, version = 8 WHERE id = 1 AND version = 7
        → 1 row changed: you won.  0 rows changed: someone wrote first; re-read and retry.
```

It's called **optimistic** because it assumes conflicts are rare: it doesn't block anyone, it just detects a conflict and retries. Redis has the same idea built in: `WATCH key`, then `MULTI … EXEC` fails if the watched key changed.

**3. Scripts and transactions: group several steps.**

- **Redis Lua script (`EVAL`):** the whole script runs as one command, so nothing else runs between its steps. It's ideal for "read, decide, write" logic, like "delete this key only if it still holds my value".
- **Redis `MULTI` / `EXEC`:** queues commands and runs them together, uninterrupted. You can't read a value and decide inside it; use `WATCH` or Lua for that.
- **Database transaction:** several reads and writes that commit together or not at all (**all-or-nothing**), and that other requests don't see half-done (**isolation**). This is what closes the crash window in the transfer example. How much isolation you get depends on the database's **isolation level**, the subject of [chapter 5](lesson:transaction-isolation).

**4. Pessimistic locking: make others wait.** Take a lock before the critical section and release it after. Inside one database, that's `SELECT … FOR UPDATE` inside a transaction. Across services and machines, it's a **distributed lock**, the subject of [chapter 2](lesson:distributed-locks). It's called **pessimistic** because it assumes conflicts are likely and blocks everyone else in advance.

**What each tool guarantees, and what it doesn't.** 

Two words you'll meet in the table:

- **Interleaving:** another client's command running between two of yours.
- **All or nothing:** if one step fails, the steps already done are undone too (a **rollback**).

| Tool | Guarantees | Doesn't guarantee |
|---|---|---|
| **One Redis command** (`SET … NX PX`, `INCR`, `GETDEL`) | **No interleaving.**<br>Redis runs one command at a time | **Anything across commands.**<br>Others can act between this command and your next one |
| **Redis Lua script** (`EVAL`) | **No interleaving.**<br>The whole script runs with no other command in between | **All or nothing.**<br>If the script fails partway, the writes it already made stay (no rollback) |
| **Redis `MULTI` / `EXEC`** | **No interleaving.**<br>The queued commands run together, uninterrupted | **Deciding on a value read inside it.**<br>Commands are only queued, so you can't branch on a result (use `WATCH` or Lua). No rollback either, like Lua |
| **Redis pipeline** | **Fewer round trips.**<br>Many commands sent in one trip | **No interleaving.**<br>Other clients' commands can run in between |
| **One MongoDB document update** (`$inc`, `$set`) | **All or nothing, no interleaving.**<br>For that one document | **Anything across documents.**<br>Two documents need a transaction |
| **Conditional update** (`WHERE balance >= 80`, version check) | **Check and write together.**<br>Nobody can change the value between them | **Retrying.**<br>When it matches 0 rows, your code must notice and decide |
| **Database transaction** | **All or nothing.**<br>Across several writes; others don't see half of it | **No interleaving (at the default isolation level).**<br>Reads take no lock, so read-then-write can still lose an update ([see the trap](#atomicity-traps)) |
| **Unique index** | **No duplicates.**<br>Two inserts of the same key can't both succeed | **Anything else.**<br>It enforces that one rule only |
| **Separate commands from your code** | **Nothing.**<br>Anyone can act between them | |

## Choosing

1. **Can it be one operation?** A conditional write, an atomic increment, or a unique index. This is the simplest and fastest option, and it can't deadlock.
2. **Does it need logic between the read and the write?** Use optimistic concurrency (a version check), or a Lua script in Redis.
3. **Must several writes happen together?** Use a database transaction.
4. **Does it span systems, or call something slow in the middle?** Only then use a lock ([chapter 2](lesson:distributed-locks)), and know its limits.

## Real code example: the payouts code {#atomicity-payouts}

:::box The answers to review M4 are in this section
To work them out yourself, take M4. [Merchant Payouts](module:merchant-payouts) first.
:::

The running example is a service that pays merchants. Each payout from a merchant's account carries a **payout number** (1, 2, 3…), and the bank accepts each number once, in order. The [README](readme:merchant-payouts) explains the rest.

The code shows all three kinds: an atomic command, an atomic script, and a read-modify-write that isn't atomic.

- **Taking the lock is one command** ({ref:set-nx}): {{python: `set(key, value, px=…, nx=True)` || java: `set(key, value, SetParams.setParams().px(…).nx())` || `set(key, value, 'PX', ttl, 'NX')`}}. The "is it free?" check, the write and the expiry happen together, so two processes can't both win. {{python: With `nx=True`, redis-py returns `True` when it wrote the key and `None` when the key already existed, hence `reply is True` || java: With `nx()`, Jedis returns `"OK"` when it wrote the key and `null` when the key already existed, hence `"OK".equals(reply)` || With `NX`, ioredis returns `"OK"` when it wrote the key and `null` when the key already existed, hence `reply === 'OK'`}} ({ref:reply-ok}). Sending `SETNX` and then `PEXPIRE` instead would be two commands: a crash between them leaves a lock that never expires.
- **Releasing the lock is a Lua script** ({ref:delete-script}): "if the value is still my token, delete it". Doing `GET` then `DEL` from the application would be check-then-act: the lock could change hands between the two calls.
- **Taking a payout number is a read-modify-write** ({ref:take-read-write}): it reads the bank's next number and the stored counter, takes the larger, and writes `number + 1` back in a separate call. Two processes running it at once would both get the same number. Its comment ({ref:needs-lock}) says the caller must hold the account's lock, so **its safety depends on the lock still being valid**, which [chapter 2](lesson:distributed-locks#locks-payouts) shows isn't guaranteed.
- **Giving the number back is a blind overwrite** ({ref:give-back}): it writes `number` without checking the current value. If another process has moved the counter on in the meantime, this sends it backwards: a lost update.

## Traps {#atomicity-traps}

- **"It's atomic, so either both succeed or neither."** For a single `SET NX PX`, the point is that nothing interleaves between the check and the write. Say that, not "all-or-nothing".
- **"INCR (or `$inc`) can race across processes."** False. Single-command increments are atomic. What races is a *sequence*: read then write, or increment then expire.
- **"A pipeline is atomic."** False. It only saves round trips.
- **"Lua rolls back on error."** False. Writes made before the error stay.
- **"A transaction makes the HTTP call inside it safe."** No. A transaction covers only that database's writes.
- **"A transaction locks the rows, so two transactions can't work on the same data at once."** Only half true. A **write** locks the row until commit, but a plain `SELECT` takes **no lock**. So "read, check, write" inside a transaction can still lose an update. Balance 100, two withdrawals of 80, PostgreSQL at its default level (READ COMMITTED):
  ```text
  T1: BEGIN; SELECT balance     → 100        (no lock taken)
  T2: BEGIN; SELECT balance     → 100        (no lock, so T2 isn't stopped)
  T1: check 100 >= 80 ✓
  T1: UPDATE … SET balance = 20              (T1 now locks the row)
  T2: check 100 >= 80 ✓                      (decided on the old value)
  T2: UPDATE … SET balance = 20              (waits: the row is locked by T1)
  T1: COMMIT                                 (lock released)
  T2: gets the lock, writes 20, COMMIT       → 160 paid out, balance 20
  ```
  The lock made T2 **wait**, not **re-read**: it had already decided on 100. Fixes: lock at read time with `SELECT … FOR UPDATE`; or a conditional write, `UPDATE … SET balance = balance - 80 WHERE id = 1 AND balance >= 80` (after the wait, PostgreSQL re-checks the `WHERE` against the new value, so T2 changes 0 rows); or `SERIALIZABLE` isolation, which aborts T2 with an error so your code retries. MongoDB is similar: reads inside a transaction don't lock, and only two **writes** to the same document conflict (a `WriteConflict` error, then retry).

## Say it in an interview {#atomicity-interview}

> "Any check-then-act across separate calls is a race. I'd collapse it into one atomic operation: a conditional update, an atomic increment, a unique index, or `SET NX` in Redis. If I need logic between the read and the write, I'd use optimistic concurrency with a version check, or a Lua script. Where several writes must succeed together, I'd use a transaction, and for every pair of writes I'd ask what happens if we crash between them."

## Check yourself {#atomicity-check}

:::details Two requests each withdraw 80 from a balance of 100 with "read balance, check, write balance − 80". What can happen, and what's the one-statement fix?
Both read 100, both pass the check, and both write 20: 160 is paid out and the balance ends at 20. Fix: `UPDATE accounts SET balance = balance - 80 WHERE id = 1 AND balance >= 80`, then check how many rows changed. The second request changes 0 rows and is refused.
:::

:::details What is a lost update? Give an example.
Two writers each read a value, compute from it, and write back; the second write erases the first. Two deposits of 5 into 10 both write 15. In the payouts code, {{python: `give_back` || `giveBack`}} writes `number` back without checking, which can erase a newer counter.
:::

:::details What's the difference between optimistic and pessimistic concurrency?
Optimistic: don't block. Write only if the version is unchanged, and retry on conflict. Good when conflicts are rare. Pessimistic: take a lock first so others wait. Good when conflicts are frequent or the work can't be retried.
:::

:::details What is the difference between MULTI/EXEC and a pipeline?
Both send several commands together. `MULTI`/`EXEC` runs them as one uninterrupted unit. A pipeline only saves round trips: other clients' commands can run between yours.
:::

:::details Why is taking the account lock safe from races, but taking a payout number isn't?
Taking the lock is one Redis command (`SET … PX … NX`, {ref:set-nx}). Taking a number reads and writes in separate calls ({ref:take-read-write}), so it's safe only while the caller still holds the lock.
:::
