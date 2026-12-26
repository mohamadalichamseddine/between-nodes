This page explains every claim from scratch: what the code does, which lines prove it, and the backend concept behind it.

## 1. What the exercise was {#exercise}

You got the question a developer had sent to an AI assistant, the service's README and code, and **nine claims** the AI made about how the code behaves. For each claim you mark **true or false** and justify it with evidence from the code.

**What it tests:** four ideas and how they depend on each other: [locks](lesson:distributed-locks) (claims 1 to 3), [timeouts](lesson:timeouts) (claims 4 and 5), [idempotency](lesson:idempotency-and-retries) (claims 6, 8 and 9) and [atomicity](lesson:atomicity) (claims 1 and 7).

**The skill being trained:** every part of this code looks right on its own. The lock is well made, the timeouts are there, the idempotency key is there. The mistakes are in the **timing**: what still holds after 8 seconds, after 20 seconds, or when a second request arrives.

| # | Claim, in short | Verdict |
|---|---|---|
| 1 | One winner for the lock, and it frees itself after a crash | True |
| 2 | The lock makes payouts from one account take turns | False |
| 3 | A slow payout can't delete the next holder's lock | True |
| 4 | Accepted, duplicate and timeout together mean "sent, once" | True |
| 5 | `GATEWAY_TIMEOUT` means the merchant wasn't paid | False |
| 6 | Repeating a request after a timeout can pay twice | True |
| 7 | Giving a number back never leads to a number used twice | False |
| 8 | A repeated request waits and returns the first result | False |
| 9 | Repeating a request after "insufficient funds" is fine | True |

## 2. Background you need {#background}

### Why payouts need a number and a turn {#numbers}

The bank wants each account's payouts numbered 1, 2, 3 and so on. This protects both sides:

- **No doubles:** the same payout arriving twice has the same number, so the bank pays it once.
- **No gaps:** if number 7 is missing, number 8 waits. Nothing gets lost unnoticed.

A number like this is called a **sequence number**. It creates work for the service: two payouts must never get the same number, and no number may be left unused. With 8 instances working at the same time, they have to agree on "who gets the next number". That's what the lock is for.

### A lock in Redis {#redis-lock}

The instances share no memory, so the lock is a key in Redis, such as `payout:lock:acc-1`. If the key exists, someone holds the lock.

| Need | How | In the code |
|---|---|---|
| Only one instance can take it | `SET key value NX`: write only if the key doesn't exist, in one step | {ref:set-nx} |
| It must not stay forever if the holder crashes | `PX 8000`: Redis deletes the key after 8,000 ms. This time limit is called a **TTL** (time to live) | {ref:lock-ttl} |
| A holder may only remove its own lock | The value is a new random text for each lock. The release compares it first | {ref:new-owner}, {ref:delete-script} |

**Why the release is a script.** "Read the value, compare it, delete the key" as three steps from our code would leave gaps in which the lock could expire and change hands. Redis runs a whole Lua script without any other command in between.

### {{python: Threads, futures and `wait` || java: `CompletableFuture` and `orTimeout` || typescript: Promises, `Promise.race` and `Promise.allSettled`}} {#promises}

:::only python
A **thread** lets a program do several things at once, and a **thread pool** keeps threads ready for work. `threads.submit(f, x)` hands `f(x)` to one of them and returns a **future** right away: a placeholder for the result. Waiting for a future and doing the work are two different things: when you stop waiting, the work continues.

| Function | When it returns | What happens to the work |
|---|---|---|
| `wait(futures, timeout=20)` | When all are done, or after 20 seconds | It carries on in its threads |
| `future.done()` | Immediately, with yes or no | Nothing |
| `future.exception()` | When the work is done, with the error, or `None` if it succeeded | Nothing is lost: you see every error |

`submit` ({ref:at-most}) waits for all three requests at once. A request that isn't done after 20 seconds is reported as `GATEWAY_TIMEOUT` ({ref:too-late}). The thread that sends it doesn't notice.
:::

:::only java
A **`CompletableFuture`** is a placeholder for the result of work that runs in another thread. Waiting for it and doing the work are two different things: when you stop waiting, the work continues.

| Method | What it does | What happens to the work |
|---|---|---|
| `supplyAsync(work, threads)` | Starts the work in another thread and returns a future right away | It runs |
| `future.orTimeout(20, SECONDS)` | Makes the future fail with a `TimeoutException` if there's no result after 20 seconds | It carries on in its thread. Its result is ignored |
| `future.handle(…)` | Turns the result or the error into a normal value | Nothing is lost: you see every error |
| `future.join()` | Waits for the result | Nothing |

`atMost` ({ref:at-most}) starts a request and puts the time limit on its future. If the time is up, the caller gets an error ({ref:too-late}). The thread that sends the request doesn't notice.
:::

:::only typescript
A **promise** stands for work that has already started. Waiting for it and doing the work are two different things: when you stop waiting, the work continues.

| Function | When it finishes | What happens to the other promises |
|---|---|---|
| `Promise.race([a, b])` | As soon as the first one finishes | They keep running. Their results are ignored |
| `Promise.allSettled([a, b])` | When all have succeeded or failed | Nothing is lost: you get every result |

`atMost` ({ref:at-most}) uses `race` between the real work and a timer. If the timer wins, the caller gets an error. The work doesn't notice.
:::

### Idempotency keys {#keys}

A caller that gets no answer will ask again. To let the service recognize the repeated request, the caller sends the same **idempotency key** both times. The service remembers the result under that key and returns it instead of doing the work again.

This only works if the key is remembered at the right moment. Claims 6, 8 and 9 are three different answers to one question: **what does the service know about this key when the second request arrives?**

## 3. The code, step by step {#walkthrough}

**One payout through {{python: `pay_out.py` || java: `PayoutService.java` || `payOut.ts`}}:**

| Step | Lines | What happens |
|---|---|---|
| 1. Seen before? | {n:check-result} | Looks for a stored result under the caller's key, and returns it if there is one |
| 2. Take the lock | {n:take-lock-or-busy} | Tries every 100 ms for up to 12 seconds, then gives up with `ACCOUNT_BUSY` |
| 3. Take a number | {n:take-number} | The larger of the bank's next number and our own ({ref:take}) |
| 4. Fee and signature | {n:fee-and-sign} | Asks the bank for the fee and signs the payout. Without a fee, the number is given back, which is right: nothing was sent yet |
| 5. Send | {n:submit-call} | Through all three gateways at the same time, each for at most 20 seconds |
| 6. Nobody accepted | {n:refused} | Gives the number back and answers `not_sent`. Nothing is stored |
| 7. Accepted | {n:build-and-store} | Stores the result for 24 hours and returns it |
| 8. Always | {n:finally} | Releases the lock, and logs a warning if it had already expired |

**Sending, in {{python: `submit.py` || java: `Submitter.java` || `submit.ts`}}:**

| Step | Lines | What happens |
|---|---|---|
| 1. Start | {n:all-gateways} | {{python: `threads.submit` || java: The loop || `map`}} starts all three requests at once, so the whole step takes at most about 20 seconds, not 60 |
| 2. Limit the wait | {n:at-most} | {{python: One limit of 20 seconds for all three || Each request races against a timer}} |
| 3. Translate | {n:to-answer} | Every result becomes "accepted" or "not accepted, with a code" |

**Put the times next to each other.** This comparison finds the biggest problem of the module:

| Setting | Default | Line |
|---|---|---|
| The lock expires after | **8 s** | {ref:lock-ttl} |
| Each question to the bank may take | 3 s, and there are two of them | {ref:bank-timeout} |
| The gateways may take | **20 s** | {ref:gateway-timeout} |

The work can take 26 seconds. The lock lasts 8.

## 4. The nine claims {#claims}

### Claim 1: one winner, and no lock left behind {#claim-1}

**Verdict: True.**

**Evidence:**
- One command does everything: `SET key value PX ttl NX` ({ref:set-nx}).
- Redis answers `OK` if it wrote the key and nothing (`null`) if the key existed. {{python: redis-py turns these into `True` and `None`, and the code checks for exactly that || The code checks for exactly that}} ({ref:reply-ok}).
- The expiry is part of the same command, 8 seconds by default ({ref:lock-ttl}).

**Timeline:**

```text
TIME    INSTANCE 1                INSTANCE 2                REDIS
0 ms    SET lock A PX 8000 NX     SET lock B PX 8000 NX     runs A's first: OK
                                                            runs B's: key exists, null
1 ms    has the lock              waits 100 ms, tries again
50 ms   crashes
8.0 s                                                       deletes the key
8.1 s                             SET … NX → OK
```

**The question that finds it:** "Is this one command or several?" and "What's left behind if the instance dies on the next line?"

**Concept:** [atomicity: put the check into the write](lesson:atomicity#atomicity-tools).

### Claim 2: the lock makes payouts take turns {#claim-2}

**Verdict: False.** Only for the first 8 seconds.

**Evidence:**
- The lock expires 8 seconds after it was taken ({ref:lock-ttl}).
- Sending may take 20 seconds ({ref:gateway-timeout}), after up to two calls to the bank.
- No line extends the lock. Look for a timer or a `PEXPIRE` command: there is none.

**Timeline** (the gateways need 15 seconds):

```text
TIME    INSTANCE 1                    INSTANCE 2
0.0 s   locks the account
0.2 s   takes number 7, sends it
1.0 s                                 wants the same account, waits
8.0 s   (the lock expires)
8.1 s   still waiting for gateways    locks the account
8.3 s   still waiting for gateways    takes number 8, sends it
15.2 s  payout 7 accepted
```

:::box warn The trap
`finally` looks like proof: "the lock is released only at the end". But a lock with a time limit can end in **two** ways, and only one of them is in the code you're reading. The other one is a number in {{python: `config.py` || java: `Config.java` || `config.ts`}}.
:::

**What breaks:** the account's payouts overlap, and everything that relied on taking turns becomes unsafe. Claim 7 shows what that does to the payout numbers.

**The fix:** extend the lock while working (every few seconds, with a script that checks the value first), or choose a time limit longer than the slowest payout. Both make an overlap rare. Neither rules it out, because an instance can pause at any moment, for example when its machine is overloaded.

**The question that finds it:** "How long can the work take, and how long does the lock last?"

**Concept:** [locks: the lock can expire while its holder is still working](lesson:distributed-locks#locks-idea).

### Claim 3: the slow payout can't delete the next lock {#claim-3}

**Verdict: True.**

**Evidence:**
- Every call to {{python: `lock_account` || `lockAccount`}} creates a new random value ({ref:new-owner}).
- The release deletes the key only if it still holds that value ({ref:delete-script}), in one step.
- If nothing was deleted, `release` returns {{python: `False` || `false`}}, and the code logs a warning ({ref:expired-warning}).

**What would happen with a plain `DEL`:** instance 1 finishes at 15.2 s and deletes the lock that now belongs to instance 2. A third payout gets in next to the second one, and so on for the whole day.

:::box warn The trap: true, despite the real problem next to it
It's tempting to answer "false" because the lock did expire, and that's bad. But the claim doesn't say the lock is safe. It says who can delete it, and that part is right. Judge the sentence in front of you, not the code's reputation.
:::

**Remember it like this:** the random value protects the **release**, not the **work**.

**Concept:** [locks: an owner-only release](lesson:distributed-locks#locks-tools).

### Claim 4: accepted, duplicate and timeout {#claim-4}

**Verdict: True.**

**Evidence:**
- The answers become: accepted, accepted (a duplicate means the bank already has it, {ref:duplicate}), and not accepted with `GATEWAY_TIMEOUT`.
- `refusal` finds the third one. The "not sent" branch also needs that **nobody** accepted ({ref:none-accepted}), and two did.
- All three gateways delivered the same signed payout with the same number. The bank pays it once.

**Why sending one payout three times is safe here:** the number and the content are the same each time, so the bank can recognize the copies. That's idempotency, provided by the bank.

**The question that finds it:** "Which of these answers decides the result?"

### Claim 5: a timeout means nothing was paid {#claim-5}

**Verdict: False.** It means nobody knows.

**Evidence:**
- {{python: `wait` returns after 20 seconds, whether the requests are done or not ({ref:race}). The threads that send them keep running. || java: `orTimeout` makes the future fail after 20 seconds ({ref:race}). The thread that sends the request keeps running. || typescript: `Promise.race` returns as soon as the timer fires ({ref:race}). The request to the gateway keeps running.}}
- {{python: `timeout=None` switches off httpx's own time limit ({ref:gateway-post}), so nothing else ends the request either. || java: The request gets no time limit of its own ({ref:gateway-post}), so nothing else ends it either. || typescript: The `finally` on that line clears the **timer**. It's there so a fast answer doesn't leave a timer behind.}}
- `send` accepts only the payout ({ref:send-signature}). There's no way to tell it to stop.
- The error becomes "not accepted" ({ref:to-answer}), the same as a real refusal.

**Timeline** (all gateways are slow):

```text
TIME    SERVICE                              BANK
0.2 s   sends payout 7 through 3 gateways
20.2 s  the timers fire
        answers not_sent, GATEWAY_TIMEOUT
21.0 s                                       receives payout 7 from gateway 2
                                             pays the merchant
```

Compare it with {{python: `bank.py` ({ref:bank-abort}): there, the limit is given to the request itself, so httpx really closes the connection. || java: `Bank.java` ({ref:bank-abort}): there, the limit is given to the request itself, which really closes the connection. || `bank.ts` ({ref:bank-abort}): there, `AbortSignal.timeout` really closes the connection.}} That's fine for questions, because asking changes nothing. For a payout it wouldn't be enough either: closing our side doesn't take back what the bank has already received.

**The fix:** three outcomes instead of two: `sent`, `not_sent` and `pending`. A pending payout keeps its number, and a background job asks the bank what happened to it. This is called **reconciliation**.

**The question that finds it:** "Did somebody say no, or did nobody answer?"

**Concept:** [timeouts: every remote call has three outcomes](lesson:timeouts#timeouts-idea).

### Claim 6: repeating a request after a timeout {#claim-6}

**Verdict: True.** The merchant can be paid twice.

**Evidence:**
- After a timeout, the function returns at {ref:refused-return}. The result is stored later, at {ref:store-result}, so nothing is remembered under the key.
- The repeated request finds no result ({ref:read-result}) and starts from the beginning.
- `take` asks the bank which number it expects ({ref:ask-bank}). If payout 7 has arrived, the answer is 8.

**Timeline** (continues from claim 5):

```text
TIME    CALLER                     SERVICE                        BANK
20.2 s  gets GATEWAY_TIMEOUT
21.0 s                                                            pays payout 7
25.0 s  sends it again, same key   no stored result
25.1 s                             the bank expects 8: takes 8
25.4 s  gets sent, number 8                                       pays payout 8
```

The caller did everything right: it used the same key both times. The service forgot the first attempt.

**When it goes well, it's luck.** If the bank has *not* received payout 7 yet, the repeated request gets number 7 again. With the same amount and the same fee, it's the very same payout, and the bank pays it once.

**The fix:** store the key together with the payout number **before** sending. A repeated request that finds an unfinished payout asks the bank about that number, and never takes a new one.

**The question that finds it:** "What does the service remember after a failure, and is that enough for the next attempt?"

**Concept:** [idempotency: decide what a failure stores](lesson:idempotency-and-retries#idempotency-tools).

### Claim 7: giving a number back {#claim-7}

**Verdict: False.** The counter can move backwards, and a number can be handed out twice.

**Evidence:**
- {{python: `give_back` || `giveBack`}} writes the old number without reading the current value ({ref:give-back-write}).
- `take` protects itself with the larger of two numbers ({ref:larger}). That helps only if one of the two is up to date.
- The bank's number doesn't include payouts that are still on their way.

**Timeline:**

```text
TIME    PAYOUT A             PAYOUT B              OUR NUMBER   BANK EXPECTS
0.2 s   takes 7, sends it                          8            7
8.0 s   (its lock expires)
8.3 s                        takes 8, sends it     9            7
20.2 s  times out,                                 7            7
        gives 7 back
21 s    the next payout takes max(7, 7) = 7        8            7
22 s    the one after takes max(8, 8) = 8          9            8
        → payout B is already using number 8
```

Two payouts now carry number 8. The bank accepts the one that arrives first and refuses the other with `NUMBER_ALREADY_USED`. That's the refused payout from the developer's question.

:::box warn The trap
"The larger of the two" sounds like a safety net, and often it is one. Ask what each number knows: ours was just overwritten, and the bank's doesn't know about payouts it hasn't received.
:::

**The comment tells you the rule.** It says the number is for a payout "that the bank never received" ({ref:give-back-note}). After `NO_FEE_QUOTE` that's certain. After a timeout it isn't, but the code calls it anyway ({ref:give-back-call}).

**The fix:** give a number back only after a definite refusal, and only if nobody has moved the counter since. As one step in Redis:

```text
if redis.call('GET', KEYS[1]) == ARGV[1] then       -- still "my number + 1"?
  return redis.call('SET', KEYS[1], ARGV[2])        -- yes: set it back to my number
end
return 0                                            -- no: leave it alone
```

**The question that finds it:** "What could have changed since I last looked at this value?"

**Concept:** [atomicity: the lost update](lesson:atomicity#check-then-act).

### Claim 8: the second request returns the first result {#claim-8}

**Verdict: False.** Both requests pay.

**Evidence:**
- The stored result is read once, before the lock ({ref:read-result}, then {ref:take-lock}).
- After waiting for the lock, the code goes straight to a new number ({ref:take-number}).

**Timeline** (a double click, one key):

```text
TIME    REQUEST 1                 REQUEST 2 (same key)
0.0 s   stored result? no
0.1 s   locks the account
0.5 s                             stored result? no
0.6 s                             waits for the lock
3.0 s   number 7 accepted
        stores the result
        releases the lock
3.1 s                             gets the lock, takes 8
6.0 s                             number 8 accepted: paid twice
```

:::box warn The trap
Half of the claim is true: the second request really waits. A lock decides **when** something runs, not **whether** it should still run. After waiting, whatever you checked before may be out of date.
:::

**A smaller fix:** read the stored result again after getting the lock. That closes this case, but not the one where the lock expires. **The better fix** is to claim the key before any work: `SET key "in progress" NX PX …`. Only one request can win, with or without a lock.

**The question that finds it:** "Was this check made before or after the wait?"

**Concept:** [idempotency: claim the key before working](lesson:idempotency-and-retries#idempotency-tools).

### Claim 9: repeating a request after "insufficient funds" {#claim-9}

**Verdict: True.**

**Evidence:**
- The refused payout returns without storing a result ({ref:refused}), so the next attempt runs the whole flow.
- Its number was given back ({ref:give-back-call}).
- The bank doesn't use up the number of a refused payout (README), so 7 is still the next one.

**Why the same lines are right here and wrong in claim 6.** The code is identical. What differs is what we know:

| Answer | What we know | Give the number back? | Run it again? |
|---|---|---|---|
| `INSUFFICIENT_FUNDS` from every gateway | It wasn't paid | Yes, or the next payouts wait for number 7 | Yes |
| `GATEWAY_TIMEOUT` | Nothing | No | Only after asking the bank |

**Concept:** [idempotency: undo only after a definite failure](lesson:idempotency-and-retries#idempotency-tools).

### Also worth noticing {#extras}

- **One code for several answers.** If one gateway answers `INSUFFICIENT_FUNDS` and the other two time out, the caller sees only the first code that isn't "accepted" ({ref:refused}). It can look like a definite refusal although two answers are unknown.
- **A lost connection has the same problem as a timeout.** Any error without a code becomes `CONNECTION_LOST` ({ref:error-code}), and is treated as "not sent". The connection can break after the bank received the payout.
- **After 24 hours the key is forgotten** ({ref:result-ttl}). Repeating a request after that pays again, even if the first one was `sent`.

## 5. Traps {#traps}

| What sounds right | Why it isn't |
|---|---|
| "The lock is released in `finally`, so it's held until then" | It also ends by itself after 8 seconds |
| "The lock expired, so its release must be broken too" | The release checks the value and leaves other locks alone |
| "The request is stopped after 20 seconds" | Only the waiting is stopped |
| "`not_sent` means it wasn't sent" | It's also what the code says when it doesn't know |
| "The caller used an idempotency key, so it can safely repeat" | Only if the service remembers the first attempt |
| "It takes the larger number, so it can't go backwards" | {{python: `give_back` || `giveBack`}} can, and the bank's number may be behind |
| "The second request waits, so it sees the result" | It looked before waiting, and doesn't look again |

## 6. The concepts this exercise trains {#concepts}

**[Atomicity](lesson:atomicity), from this angle:** taking the lock and releasing it are each one step, so they're safe without any help. Taking a number is a read and a write, so it's safe only while the lock holds. Giving a number back doesn't look at all before it writes.

**[Locks](lesson:distributed-locks), from this angle:** a well-built lock with the wrong duration is still the wrong lock. Compare its time limit with everything that happens inside.

**[Timeouts](lesson:timeouts), from this angle:** the word `not_sent` turns "I don't know" into "no". Every later mistake (the number handed back, the forgotten key) starts there.

**[Idempotency](lesson:idempotency-and-retries), from this angle:** the bank's side is idempotent, because it recognizes a payout by its number. The service's side isn't, because it remembers only the successes.

### How the four topics connect: one bad run {#one-bad-run}

1. A takes the lock and takes number 7. Taking a number is safe only because A holds the lock (**atomicity**).
2. The gateways are slow, and the lock expires at 8 s. B gets in and takes 8 (**locks**).
3. A times out at 20 s, but one gateway had already passed the payout on (**timeouts**).
4. A sets the counter back to 7 and stores no result. The caller repeats the request, and the merchant is paid again (**idempotency**).
5. A's release finds B's value, deletes nothing and logs a warning: the one part that behaves correctly.

## 7. A model answer {#model-answer}

| # | Verdict | Justification |
|---|---|---|
| 1 | True | `SET … PX … NX` is one command ({ref:set-nx}), so only one instance gets `OK`, and the expiry of 8 s ({ref:lock-ttl}) is set together with the lock |
| 2 | False | The lock expires after 8 s ({ref:lock-ttl}), sending can take 20 s ({ref:gateway-timeout}), and nothing extends it. A second payout can start while the first is still being sent |
| 3 | True | The script deletes the key only if it still holds this lock's random value ({ref:delete-script}). Otherwise `release` returns {{python: `False` || `false`}} and a warning is logged ({ref:expired-warning}) |
| 4 | True | "Duplicate" counts as accepted ({ref:duplicate}), and the "not sent" branch needs that no gateway accepted ({ref:none-accepted}). The bank pays one number once |
| 5 | False | {{python: `wait` stops waiting, not the requests ({ref:race}), and they have no time limit of their own ({ref:gateway-post}). || java: `orTimeout` stops waiting, not the request ({ref:race}), which has no time limit of its own ({ref:gateway-post}). || `Promise.race` stops waiting, not the request ({ref:race}), and `send` can't be cancelled ({ref:send-signature}).}} The bank may still execute the payout |
| 6 | True | A timeout returns ({ref:refused-return}) before the result is stored ({ref:store-result}), so the repeated request runs again. If the bank already has payout 7, it gets number 8: a second payment |
| 7 | False | {{python: `give_back` || `giveBack`}} overwrites the counter without checking it ({ref:give-back-write}). While another payout is still on its way, the bank's number is too low as well, so a number is handed out twice |
| 8 | False | The result is read before the lock ({ref:read-result}) and not again after it ({ref:take-lock}). The second request takes a new number and pays again |
| 9 | True | A refusal stores nothing and gives the number back ({ref:refused}). The bank definitely didn't pay, so running it again is right, with the same number |
