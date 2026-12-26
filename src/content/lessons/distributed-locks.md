---
summary: Making processes on different machines take turns.
module: merchant-payouts
concept: Locks
---

## The idea {#locks-idea}

**A lock makes workers take turns: while one holds it, the others wait.** The code that runs while holding the lock is the **critical section**. This is called **mutual exclusion**.

**Inside one program,** a lock is a variable in memory that every thread can see (a *mutex*). **Across machines,** there's no shared memory, so the lock has to live in a system every process can reach: Redis, a database row, or a coordination service like ZooKeeper or etcd. That's a **distributed lock**.

**When you need one.** Use a lock when several steps must not overlap and can't be made into one atomic operation. Often that's because the steps call something slow or external. Examples:

- Only one worker should run the nightly billing job.
- An account's payouts must be sent one at a time, in order.
- Only one process should refresh an expensive cache entry.

If an atomic operation ([chapter 1](lesson:atomicity)) or an idempotent write, one that's harmless to repeat ([chapter 4](lesson:idempotency-and-retries#idempotency-tools)), can do the job, prefer it. Locks add waiting, failure modes and a dependency on the lock store.

**A distributed lock needs three parts:**

1. **An atomic acquire,** so two processes can't both win.
2. **An expiry (TTL),** because the holder can crash. Without one, a crashed holder keeps the lock forever and everyone else is stuck. That situation is a **deadlock**.
3. **An owner-only release,** so a process can only remove *its own* lock.

**The hard truth:** the TTL that saves you from crashed holders creates a new problem. **A lock can expire while its holder is still working.** The holder doesn't crash; it's just slow. A slow network call, a long garbage-collection pause or a frozen virtual machine is enough. The holder doesn't know it lost the lock, and a second process takes it. So a TTL lock gives **at most one holder at a time according to the lock store**. It does not guarantee that only one process is actually doing the work.

## What goes wrong

**1. Releasing someone else's lock.** With a plain `DEL`:

```text
0.0s  A acquires the lock, starts a slow job
5.0s  the TTL runs out: the lock is gone, A doesn't know
5.1s  B acquires the lock
6.0s  A finishes and runs DEL lock      ← deletes B's lock
6.1s  C acquires the lock: B and C are both inside
```

**2. The lock expiring mid-work.** Even with a correct release:

```text
0.0s  A acquires the lock (TTL 5s), starts a job that takes 8s
5.0s  the lock expires
5.1s  B acquires the lock and starts the same job
8.0s  A finishes: A and B overlapped for 3 seconds
```

**3. Acquiring with two commands.** "`GET` the key; if it's empty, `SET` it" is check-then-act, so two processes can both see it empty and both win ([chapter 1](lesson:atomicity#check-then-act)).

**4. Renewing a lock that's no longer yours.** The fix for #2 is to renew the lock while working. A **watchdog** is a timer in the holder's process that extends the TTL every few seconds. But the watchdog runs inside that same process, so if the process freezes (a garbage-collection pause, an overloaded machine, a slow network), the renewal arrives late. With a plain `PEXPIRE` (no check):

```text
0.0s  A acquires the lock (TTL 5s, token A); the watchdog will renew every 1.5s
1.5s  A's watchdog renews: the lock now expires at 6.5s
2.0s  A freezes for 6 seconds
6.5s  the lock expires
6.6s  B acquires the lock (token B)
8.0s  A wakes up; its overdue renewal runs at once: PEXPIRE lock 5000
      ← extends B's lock; A thinks it still holds the lock, and A and B both work
```

## How it's solved {#locks-tools}

**A Redis lock, built correctly, step by step:**

```text
acquire:  token = random unique value (a UUID), new for every acquire
          SET lock:<resource> <token> NX PX 5000     → "OK" = you hold it, null = someone else does
wait:     if null, retry every 50 ms until a deadline (e.g. 10 s), then give up and report "busy"
work:     do the critical section, and keep it shorter than the TTL
renew:    (for long work) every TTL/3, run a Lua script: if GET lock == token then PEXPIRE lock 5000
          if it returns 0, stop working: you lost the lock
release:  run a Lua script: if GET lock == token then DEL lock
```

**Each part, and why it's there:**

| Part | How | Why |
|---|---|---|
| **Acquire** | `SET lock <token> NX PX <ttl>`, one command | Atomic: only one process wins. The TTL frees the lock if the holder crashes. |
| **Token** | A fresh random value per acquire ({{python: `uuid.uuid4()` || java: `UUID.randomUUID()` || `randomUUID()`}}) | Records *who* holds the lock, so the release can check it |
| **Release** | Lua compare-and-delete: delete only if the value is still my token | Can't delete a lock someone else now holds |
| **Waiting** | Retry every N ms until a deadline, then give up | Bounded waiting: return "busy" instead of hanging |
| **Renewal (watchdog)** | While working, extend the TTL every few seconds with a Lua check-then-extend: extend only if the value is still my token | Keeps the lock alive during long work, and tells the holder when it has lost the lock: the token won't match if the lock expired during a pause and someone else took it. Redisson (a Java library) does this automatically. |
| **Fencing token** | Each acquire also gets a number that only goes up; the protected resource rejects writes with an older number than it has seen | The only real protection when a holder lost its lock without knowing |

**Renewal, the correct way: check-then-extend.** Same idea as the release: never change a lock you can't prove is still yours. In normal running the token always matches, because each renewal arrives before the expiry. The check matters only when a renewal arrives too late (what goes wrong #4):

```text
if redis.call("GET", KEYS[1]) == ARGV[1] then          -- still my token?
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])       -- yes: extend the TTL
else
  return 0                                             -- no: someone else's lock, don't touch it
end
```

| A's late renewal at 8.0s | What happens | Result |
|---|---|---|
| Plain `PEXPIRE lock 5000` | Extends the key, which now holds B's token | A carries on, wrongly believing it holds the lock; A and B overlap |
| Check-then-extend script | `GET` returns token B, not token A: nothing is extended, it returns 0 | A learns it lost the lock and stops before doing more damage |

It must be one Lua script, not a `GET` then a `PEXPIRE` sent from your code: between those two calls, the lock could change hands. Renewal makes overlap much rarer but can't rule it out: a frozen process may act once more before its next renewal tells it anything. That's why the last line of defence is a fencing token.

**Fencing tokens, by example.** The lock service hands out increasing numbers: A gets 33, and after A's lock expires, B gets 34. B writes to storage with token 34. Then A wakes up from a pause and writes with token 33. The storage has already seen 34, so it rejects 33. The resource itself enforces the order, so a stale holder can't do damage. This only works if the resource can check the number (a database row with a `last_token` column, for example).

**Choosing a TTL:** longer than the worst-case time of the critical section, including every slow call inside it. Too short, and the lock expires mid-work. Too long, and a crashed holder blocks everyone for that long. If the work time is unpredictable, renew the lock with a watchdog.

**Other places to keep a lock:**

- **A database row lock** (`SELECT … FOR UPDATE` in a transaction). The lock ends when the transaction ends, and the database cleans up if the connection dies.
- **ZooKeeper or etcd.** Consensus systems built for coordination. Their locks are tied to a session or lease, and they provide increasing numbers usable as fencing tokens.
- **Redlock.** A Redis algorithm that takes the lock on several independent Redis servers. It's debated: it still can't protect against a paused holder without fencing.

## Choosing

1. **Can you avoid the lock?** Use one atomic operation, a conditional write, or make the work idempotent so overlaps are harmless.
2. **Do you need it for efficiency only** (avoiding duplicate work, where an occasional overlap is just wasted effort)? A Redis lock with a TTL and a token-checked release is enough.
3. **Do you need it for correctness** (an overlap would corrupt data or send money twice)? Add fencing tokens checked by the resource, or a lock that's part of the same database transaction as the data.

## Real code example: the payouts code {#locks-payouts}

:::box The answers to review M4 are in this section
To work them out yourself, take M4. [Merchant Payouts](module:merchant-payouts) first.
:::

The [running example](readme:merchant-payouts) builds the lock correctly, except for one thing: the timing.

- **Acquire with a token** ({ref:lock-account}): a fresh {{python: `uuid.uuid4()` || java: `UUID.randomUUID()` || `randomUUID()`}} ({line:new-owner}), `create(key, owner, ttl)` ({line:try-lock}), retried every 100 ms until 12 s have passed, then {{python: `None` || `null`}}, which the caller turns into `ACCOUNT_BUSY` ({ref:busy}).
- **Release with compare-and-delete** ({ref:release} → {ref:delete-if-equal}): returns {{python: `True` || `true`}} if it deleted its own lock and {{python: `False` || `false`}} if the lock was already gone or held someone else's token. {ref:expired-warning} logs "the account lock had already expired" on {{python: `False` || `false`}}. **So the release can never delete the next holder's lock.**
- **Nothing renews the lock,** and the defaults clash:

| Setting | Default | Line |
|---|---|---|
| Lock TTL | 8 s | {ref:lock-ttl} |
| Gateway timeout | **20 s** | {ref:gateway-timeout} |

One slow send outlives the lock more than twice over. A second process then takes the lock and takes a payout number while the first is still sending. That breaks the number counter, because the account lock exists to protect it: taking a number is a separate read and write, safe only while one process at a time holds the lock ([chapter 1](lesson:atomicity#atomicity-payouts)). For example, if the first process's send then times out, it hands its number back and moves the counter backwards, erasing the second process's reservation, so a number can be handed out twice ([deep dive, claim 2](deep-dive:merchant-payouts#claim-2) and [claim 7](deep-dive:merchant-payouts#claim-7)).

**The key sentence: the token protects the release, not the critical section.** It stops the old holder from deleting the new holder's *lock*. It doesn't stop their *work* from overlapping.

## Traps {#locks-traps}

- **"The lock is extended automatically while work runs."** Only if code does it (a watchdog). Look for a renewal loop or a `PEXPIRE`.
- **"Compare-and-delete makes the lock safe."** It makes the *release* safe. Expiry mid-work is a separate problem.
- **"If release returns false, our process deleted the lock."** No: `false` means nothing was deleted.
- **"A lock guarantees only one process does the work."** Not with a TTL. Only fencing, or a lock inside the same transaction as the data, gives that.

## Say it in an interview {#locks-interview}

> "First I'd try to avoid the lock with an atomic operation or an idempotent write. If I need one, I'd acquire with `SET key token NX PX ttl` and release with a compare-and-delete Lua script, so a holder can only delete its own lock. The TTL must exceed the worst-case work time, or I'd renew it with a watchdog. But a holder can still pause past its TTL, so if overlap would corrupt data, I'd add a fencing token that the protected resource checks."

## Check yourself {#locks-check}

:::details Why does a distributed lock need a TTL, and what new problem does the TTL create?
Without a TTL, a holder that crashes keeps the lock forever (deadlock). With one, a holder that's merely slow can lose the lock mid-work without knowing, so two processes overlap.
:::

:::details A's lock expired and B now holds it. What happens when A releases with a plain DEL? With compare-and-delete?
Plain `DEL` deletes B's lock, so a third process can get in alongside B. Compare-and-delete sees B's token, deletes nothing and returns 0; B's lock is untouched.
:::

:::details What does the token NOT protect?
The critical section. Once A's lock has expired, A keeps working while B does the same. The token only stops A from deleting B's lock afterwards.
:::

:::details Explain fencing tokens in two sentences.
Every acquire gets a number that only goes up, and the protected resource rejects any write with a number older than the newest it has seen. A holder that lost its lock during a pause then can't overwrite the new holder's work.
:::

:::details Why must the token be unique per acquire, not per process?
A process can acquire the same lock many times. A per-process token would let an old, expired acquisition delete a newer acquisition made by the same process.
:::
