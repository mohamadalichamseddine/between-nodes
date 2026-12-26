A teaching codebase written for this site. Some parts are correct, to show good patterns; some contain mistakes on purpose.

**What it does.** An online marketplace collects money for its merchants and pays it out to them. Each merchant has one or more **payout accounts** at the bank, and each account pays into one fixed bank account of that merchant. Other services, such as the monthly settlement job and the support tool, ask payouts-service to send a payout: `POST /payouts`.

**The system:**

```text
   settlement job, support tool, other services
              │ HTTP: POST /payouts + Idempotency-Key
              ▼
  ┌──────────────────────────────────────────┐
  │ load balancer                            │
  └────────────────────┬─────────────────────┘
                       ▼
  ┌──────────────────────────────────────────┐
  │ payouts-service: 8 instances             │
  └──┬──────────────────┬─────────────────┬──┘
     │ locks, counters, │ next number,    │ signed
     │ stored results   │ fee quotes      │ payouts
     ▼                  │                 ▼
  ┌─────────────────┐   │   ┌────────────────────────┐
  │ Redis           │   │   │ 3 gateways of the bank │
  └─────────────────┘   │   └─────────────┬──────────┘
                        ▼                 ▼
  ┌──────────────────────────────────────────────────┐
  │ the bank                                         │
  └──────────────────────────────────────────────────┘
```

An **instance** is one running copy of the service, with its own memory. The eight instances share no memory, so everything they must agree on lives in Redis.

**What the service should do:**

1. Pay a merchant once per request, even if the caller sends the same request again.
2. Send the payouts of one account one at a time and in order, whichever instance handles them.
3. Still work when some of the bank's gateways are down: one that accepts is enough.
4. Not block an account for long when an instance crashes in the middle of a payout.

**The bank's rules.** Every payout from an account carries a **payout number**: 1, 2, 3 and so on.

| Rule | What the bank does |
|---|---|
| Each number is used **once** | A different payout with a number that was already used is refused: `NUMBER_ALREADY_USED` |
| Numbers are used **in order** | A payout that skips a number waits at the bank until the missing number arrives |
| The very same payout can arrive several times | It's paid once. The later copies are answered with `DUPLICATE_INSTRUCTION` |
| A refused payout doesn't use up its number | For example `INSUFFICIENT_FUNDS`, when there isn't enough money in the account |

The bank also tells you which number it expects next: the first one it hasn't received yet.

**Several gateways.** The bank has three entrances, called gateways, which all lead to the same accounts. One of them is often slow or down, so the service sends each payout through all three.

**One payout, step by step:**

1. The caller sends the merchant, the account, the amount, a reason and an `Idempotency-Key`: a unique text it chooses for this payout, and sends again if it repeats the request.
2. The service locks the account, so its payouts take turns.
3. It takes the next payout number, asks the bank for the fee, and signs the payout.
4. It sends the signed payout through every gateway.
5. It answers `sent` with the payout number, or `not_sent` with a code.

**The files:**

:::only python
| File | What it does |
|---|---|
| `api.py` | The web endpoint: checks the request and calls `pay_out` |
| `pay_out.py` | The whole flow, from the request to the answer |
| `account_lock.py` | Locks an account in Redis, so its payouts take turns |
| `payout_numbers.py` | Hands out payout numbers, and takes them back |
| `submit.py` | Sends a payout through all gateways and collects the answers |
| `gateways.py`, `bank.py` | The HTTP calls to the gateways and to the bank |
| `shared_store.py` | The few Redis commands the service uses |
| `config.py` | Settings, such as how long to wait |
:::

:::only java
| File | What it does |
|---|---|
| `PayoutController.java` | The web endpoint: checks the request and calls `payOut` |
| `PayoutService.java` | The whole flow, from the request to the answer |
| `AccountLock.java` | Locks an account in Redis, so its payouts take turns |
| `PayoutNumbers.java` | Hands out payout numbers, and takes them back |
| `Submitter.java` | Sends a payout through all gateways and collects the answers |
| `Gateway.java`, `Bank.java` | The HTTP calls to the gateways and to the bank |
| `SharedStore.java` | The few Redis commands the service uses |
| `Config.java` | Settings, such as how long to wait |
| `Instruction.java` | What we ask the bank to do, and its signature |
| `Http.java`, `Json.java` | Small helpers |
| `PayoutsApplication.java` | Starting up |
:::

:::only typescript
| File | What it does |
|---|---|
| `api.ts` | The web endpoint: checks the request and calls `payOut` |
| `payOut.ts` | The whole flow, from the request to the answer |
| `accountLock.ts` | Locks an account in Redis, so its payouts take turns |
| `payoutNumbers.ts` | Hands out payout numbers, and takes them back |
| `submit.ts` | Sends a payout through all gateways and collects the answers |
| `gateways.ts`, `bank.ts` | The HTTP calls to the gateways and to the bank |
| `sharedStore.ts` | The few Redis commands the service uses |
| `config.ts` | Settings, such as how long to wait |
| `server.ts`, `logger.ts` | Starting up and logs |
:::

**Words you'll meet in this code:**

- {{python: **redis-py** is a Redis client for Python. `redis.set(key, value, px=ttl, nx=True)` sends one `SET` command. `px` gives the key an expiry in milliseconds, and `nx` writes it only if it doesn't exist yet. || java: **Jedis** is a Redis client for Java. `redis.set(key, value, SetParams.setParams().px(ttl).nx())` sends one `SET` command. `px` gives the key an expiry in milliseconds, and `nx` writes it only if it doesn't exist yet. || typescript: **ioredis** is a Redis client for Node. `redis.set(key, value, 'PX', ttl, 'NX')` sends one `SET` command. `PX` gives the key an expiry in milliseconds, and `NX` writes it only if it doesn't exist yet.}}
- **A Lua script** is a small program that Redis runs itself. {{java: `redis.eval(script, List.of(key), List.of(value))` || `redis.eval(script, 1, key, value)`}} sends it. Inside the script, the key is `KEYS[1]` and the value is `ARGV[1]`.
- **To sign** a payout means to add a code calculated from its content and a secret key. The bank recalculates it to check that the payout really comes from this service and wasn't changed.
- {{python: **A thread pool** runs functions at the same time, each in its own thread. `threads.submit(f, x)` starts `f(x)` and returns a **future** right away: a placeholder for the result. `wait(futures, timeout=20)` waits until all of them are done or 20 seconds have passed. || java: **A `CompletableFuture`** is a placeholder for the result of work that runs in another thread. `supplyAsync` starts the work, `orTimeout` makes the future fail if there's no result in time, and `join` waits for it. || typescript: **`Promise.allSettled`** waits until every promise in a list has succeeded or failed, and reports each result.}}
- {{python: **Pydantic** checks that a request has the expected fields. || java: **Annotations such as `@NotBlank`** make Spring check that a request has the expected fields. || typescript: **zod** checks that a request has the expected fields.}}
