This page explains every claim from scratch: what the code does, which lines prove it, and the backend concept behind it.

## 1. What the exercise was {#exercise}

You got the question a developer had sent to an AI assistant, the service's README and code, and **nine claims** the AI made about how the code behaves. For each claim you mark **true or false** and justify it with evidence from the code.

**What it tests:** mainly [atomicity](lesson:atomicity) (claims 1 and 4) and {{typescript: promises || futures}} (claim 3). The rest are about knowing what the tools really do: header names, units, connections, environment variables, and tests that can't fail.

**The skill being trained:** the code looks tidy, and most of its comments and names say the right thing. You have to check what each line does, not what it's called.

| # | Claim, in short | Verdict |
|---|---|---|
| 1 | The limit holds when six instances count at once | True |
| 2 | A client with an API key gets its own counter | False |
| 3 | Every Redis error is caught and the search is served | False |
| 4 | A crash after the first count blocks a client forever | True |
| 5 | A refused client is told the right time to wait | False |
| 6 | {{python: Every counted request opens its own Redis connection || Every request opens a Redis connection that is never closed}} | True |
| 7 | Limits can be raised without a restart | False |
| 8 | The unfinished strategy makes every search fail | False |
| 9 | The window test would pass without any expiry | True |

## 2. Background you need {#background}

### Rate limiting with a fixed window {#fixed-window}

A **rate limiter** counts each client's requests and rejects them over a limit. The simplest algorithm is the **fixed window**: one counter per client per window (say 60 s). Each request increments it; when the window ends, the counter disappears and a new window starts at 0.

In Redis, one counter = one key, such as `rl:key:abc123`:

| Command | What it does here |
|---|---|
| `INCR key` | Adds 1 and returns the new value. **If the key doesn't exist, it's created at 0 first, so the first call returns 1.** Atomic. |
| `EXPIRE key 60` | Deletes the key automatically 60 seconds from now. |
| `TTL key` | Seconds left before the key expires. |
| `PTTL key` | **Milliseconds** left before the key expires. |
| `TTL`/`PTTL` special values | `-1` = the key exists but has **no expiry**; `-2` = the key doesn't exist. |

**Why `EXPIRE` only when {{typescript: `count === 1` || `count == 1`}}:** the first request of a window starts the window's clock. Later requests only increment, so the clock keeps running from the first one:

```text
12:00:00  INCR → 1   first request: EXPIRE 60 (window ends 12:01:00)
12:00:10  INCR → 2
12:00:40  INCR → 3
12:01:00  key expires, Redis deletes it
12:01:05  INCR → 1   new window: EXPIRE 60 (ends 12:02:05)
```

If `EXPIRE` ran on **every** request, each call would restart the 60-second clock. A client sending one request every 10 s would never see its key expire, its count would climb forever, and after 60 requests it would be blocked permanently, though it only sends 6 a minute.

**The weak point:** the whole window depends on that **one** `EXPIRE` on the first request. If it's lost, no later request will ever set one, because their counts are 2, 3, 4… never 1 again.

### {{typescript: Express middleware and next() || python: Dependencies in FastAPI || java: Filters in Spring}} {#middleware}

:::only typescript
Express runs each request through a chain of handlers, in the order they were registered:

```text
request → express.json() → rateLimit → searchRouter → errorHandler
```

Each middleware receives `(req, res, next)` and does exactly one of:

| It… | Effect |
|---|---|
| calls `next()` | Passes the request to the next handler |
| sends a response (`res.status(429).json(…)`) and doesn't call `next()` | Ends the chain; that response goes to the client |
| calls `next(err)` | Skips to the error handler |

If it does none of these, the request hangs until the client times out. Two classic mistakes: calling `next()` after responding ("Cannot set headers after they are sent"), and forgetting `return` before `next()` when more code follows.

**The factory pattern:** `rateLimit(cfg)` is a function that *returns* the middleware. The outer function should run **once**, at startup (create the client, build the limiter); the inner one runs **per request** and shares the outer variables through a closure.
:::

:::only python
FastAPI can call functions of yours before a route runs. They are called **dependencies**:

```text
request → limit_searches → search
```

A dependency does exactly one of:

| It… | Effect |
|---|---|
| returns | The next dependency or the route runs |
| raises `HTTPException(429, …)` | The route never runs, and the client gets that response |
| raises any other exception | The route never runs, and the client gets a 500 |

So an exception is the only way to stop a request here, which makes it important to know **who catches it**. A `try` block around the `raise` would let the refused request through.

**The factory pattern:** `rate_limit(cfg)` is a function that *returns* another function, `check`. The outer function should run **once**, at startup (create the client, build the limiter); the inner one runs **per request** and shares the outer variables through a closure.
:::

:::only java
Spring passes each request through a chain of filters before it reaches a route:

```text
request → RateLimitFilter → SearchController
```

Each filter receives the request, the response and the rest of the chain, and does exactly one of:

| It… | Effect |
|---|---|
| calls `next.doFilter(request, response)` | Passes the request to the next filter or the route |
| writes a response (`response.setStatus(429)`) and doesn't call `doFilter` | Ends the chain; that response goes to the client |
| throws an exception | Ends the chain, and the client gets a 500 |

The filter here only asks the limiter: `allow` returns `true` to pass the request on, or writes the 429 itself and returns `false`.

**Create once, use often:** a `RateLimiter` holds a Redis client. An object like that should be created **once**, at startup, and its `allow` method called **per request**.
:::

### Reading headers {{typescript: in Node and Express || python: in FastAPI || java: in Java}} {#headers}

:::only typescript
- Node stores incoming header names **in lowercase** in `req.headers`, a plain JavaScript object. Object keys are case-sensitive, so `req.headers['X-Api-Key']` is always `undefined`, and `req.headers['x-api-key']` works.
- `req.get('X-Api-Key')` is Express's lookup function. It **ignores case**, so any spelling works.
- Writing headers (`res.setHeader('Retry-After', …)`) with any case is fine: HTTP header names are case-insensitive for clients.
- The test library reads response headers from a plain object too, which is why the test writes `res.headers['retry-after']` in lowercase.
:::

:::only python
- HTTP header names ignore upper and lower case, but a plain Python `dict` doesn't: `headers["X-Api-Key"]` and `headers["x-api-key"]` are two different entries.
- `request.headers` isn't a plain `dict`. Its `get("X-Api-Key")` **ignores case**, so any spelling works.
- `dict(request.headers)` copies the headers into a plain `dict`. FastAPI stores the names **in lowercase**, so in the copy `get("X-Api-Key")` always gives `None`, and `get("x-api-key")` works.
- The test library's `response.headers` ignores case too.
:::

:::only java
- HTTP header names ignore upper and lower case, but the keys of a `Map<String, String>` don't: `"X-Api-Key"` and `"x-api-key"` are two different entries.
- `request.getHeader("X-Api-Key")` **ignores case**, so any spelling works.
- `RequestHeaders.read` copies the headers into a map and turns every name **into lowercase**. In that map, `get("X-Api-Key")` always gives `null`, and `get("x-api-key")` works.
- Writing headers (`response.setHeader("Retry-After", …)`) with any case is fine: HTTP header names are case-insensitive for clients.
:::

### HTTP 429 and Retry-After {#retry-after}

`429 Too Many Requests` tells the client it's over the limit. `Retry-After` tells it **how many seconds** to wait (it can also be an HTTP date, but never milliseconds). Well-behaved clients and partner SDKs obey it.

### {{typescript: Un-awaited promises || Work that nobody waits for}} {#unawaited}

:::only typescript
`this.redis.expire(key, windowSec);` without `await` starts the command and moves on. If it later fails, its promise rejects with nobody listening:
- The surrounding `try/catch` can't catch it: the `try` block finished long before.
- That's an **unhandled promise rejection**. Since Node 15, the default is to **crash the process**.
:::

:::only python
`background.submit(self._redis.expire, key, window_sec)` hands the command to another thread and moves on. It returns a **future**, and this code throws it away. If the command later fails, the error is stored in that future:
- The surrounding `try/except` can't catch it: it happened on another thread, and the `try` block may have finished already.
- Nobody asks the future for its result, so the error is never raised, and Python doesn't log it either.
:::

:::only java
`CompletableFuture.runAsync(() -> redis.expire(key, windowSec))` hands the command to another thread and moves on. It returns a **future**, and this code throws it away. If the command later fails, the error is stored in that future:
- The surrounding `try/catch` can't catch it: it happened on another thread, and the `try` block may have finished already.
- Nobody asks the future for its result, so the error is never thrown, and Java doesn't log it either.
:::

### {{typescript: process.env || Environment variables}} at runtime {#process-env}

:::only typescript
`process.env` is a copy of the environment the process was started with. Changing an environment variable in Kubernetes or a `.env` file doesn't change a running process: new values arrive only when the instance restarts, which is a redeploy. Reading `process.env` on every request returns the same values every time.
:::

:::only python
`os.environ` holds a copy of the environment the process was started with. Changing an environment variable in Kubernetes or a `.env` file doesn't change a running process: new values arrive only when the instance restarts, which is a redeploy. Reading `os.environ` on every request returns the same values every time.
:::

:::only java
A Java process gets a copy of the environment when it's started, and Spring's `Environment` reads from that copy. Changing an environment variable in Kubernetes doesn't change a running process: new values arrive only when the instance restarts, which is a redeploy. Calling `env.getProperty(…)` on every request returns the same values every time.
:::

### Connections are expensive {#connections}

:::only typescript
`new Redis(url)` opens a TCP connection (plus a handshake). A process should create **one** client at startup and share it: ioredis multiplexes all commands over one connection. Redis also caps connections with `maxclients` (10,000 by default); past that it refuses new ones.
:::

:::only python
A new Redis client opens a TCP connection (plus a handshake) for its first command. A process should create **one** client at startup and share it: redis-py keeps a pool of open connections in the client and uses them again. A client that is thrown away takes its pool with it. Python then closes the connections, because nothing refers to them any more.
:::

:::only java
`new JedisPooled(url)` opens a TCP connection (plus a handshake). A process should create **one** client at startup and share it: it keeps a pool of open connections and uses them again. A client that nobody closes keeps its connection open, even after the code has forgotten about it. Redis also caps connections with `maxclients` (10,000 by default); past that it refuses new ones.
:::

## 3. The code, step by step {#walkthrough}

**One request through {{typescript: `rateLimit.ts` || python: `rate_limit.py` || java: `RateLimiter.java`}}:**

| Step | Lines | What happens |
|---|---|---|
| 1. Set up | {n:make-limiter} | Opens a Redis connection and builds the limiter. Meant to run once, but see claim 6 |
| 2. Partners | {n:exempt-check} | Exempt keys skip the limiter |
| 3. Who is calling | {n:counter-key} | Builds the counter's key, such as `rl:ip:203.0.113.7`, from {{typescript: `clientId` || python: `client_id` || java: `ClientId.of`}} |
| 4. Count | {n:count-request} | Asks the limiter to count this request |
| 5. Refuse | {n:refuse} | Over the limit: status 429, `Retry-After`, and {{typescript: no `next()` || python: an exception || java: `false`}}, so the search never runs |
| 6. Redis trouble | {n:catch-block} | Logs a warning and continues to the search |

**Counting, in {{typescript: `strategies.ts` || python: `strategies.py` || java: `FixedWindowLimiter.java`}}** ({ref:fixed-hit}):

| Step | Lines | What happens |
|---|---|---|
| 1. Count | {n:incr} | `INCR` adds 1 and returns the new count |
| 2. Start the clock | {n:expire} | Only for the first request of a window: `EXPIRE` sets 60 seconds. {{typescript: There is no `await` || It runs on another thread, and nobody waits for it}} |
| 3. Time left | {n:pttl} | `PTTL` returns the milliseconds left |

**Who is calling, in {{typescript: `clientId.ts` || python: `client_id.py` || java: `ClientId.java`}}:** it looks up the API key ({ref:read-key}). With a key, the client is that key ({ref:key-client}). Without one, it's the IP address ({ref:ip-client}).

**Notice the pattern.** Two places read the same header in two different ways: {{typescript: `req.get('X-Api-Key')` at {ref:exempt-check} and `req.headers['X-Api-Key']` at {ref:read-key} || python: `request.headers.get(…)` at {ref:exempt-check} and a copy of the headers at {ref:read-key} || java: `request.getHeader(…)` at {ref:exempt-check} and a map of all headers at {ref:read-key}}}. When the same thing is done in two ways, one of them is often wrong.

## 4. The nine claims {#claims}

### Claim 1: the limit holds across six instances {#claim-1}

**Verdict: True.**

**Evidence:**
- `INCR` reads, adds and returns in one step ({ref:incr}). Redis runs commands one at a time, so every caller gets a different number.
- The count includes the current request ({ref:count-meaning}).
- Only {{typescript: `count > limit` || python: `hit.count > limit` || java: `hit.count() > limit`}} is refused ({ref:over-limit}).

**Timeline** (limit 60, 59 requests counted so far):

```text
TIME    INSTANCE 2             INSTANCE 5             COUNTER
0 ms    INCR → 60              INCR waits its turn    60
1 ms    60 > 60? no: serve     INCR → 61              61
2 ms                           61 > 60? yes: refuse   61
```

:::box warn The trap
Six instances and one counter sound like a race, and a race would need a gap between reading and writing. Here there is none. When someone says "race", ask: is this **one** command or **several**?
:::

**The question that finds it:** "Could two callers ever get the same number?"

**Concept:** [atomicity: one command is one step](lesson:atomicity#atomicity-tools).

### Claim 2: a client with a key gets its own counter {#claim-2}

**Verdict: False.** No API key is ever found.

**Evidence:**
- {ref:read-key} looks up `'X-Api-Key'` in {{typescript: `req.headers`. Node stores the names in lowercase || python: `dict(request.headers)`. FastAPI stores the names in lowercase || java: the map from `RequestHeaders.read`. That method turns the names into lowercase}}, so the entry is `'x-api-key'`.
- The lookup gives {{typescript: `undefined` || python: `None` || java: `null`}}, and the function returns the IP address ({ref:ip-client}).
- `limit` becomes the anonymous one ({ref:pick-limit}): 10 instead of 60 ({ref:read-anon-limit}).

**What breaks:** paying clients are refused after 10 requests a minute. Behind the load balancer, {{typescript: `req.ip` || python: `request.client.host` || java: `request.getRemoteAddr()`}} is the balancer's address unless {{typescript: Express || python: the web server || java: Spring}} is told to trust the proxy, so all clients share a few counters. Within seconds almost everyone is refused, which is an outage.

**Why the tests miss it:** both limits are 3 ({ref:same-limits}), and every test request comes from the same address. "Limited by key" and "limited by address" look the same.

**The fix:** {{typescript: `req.get('X-Api-Key')` || python: `request.headers.get("X-Api-Key")` || java: `request.getHeader("X-Api-Key")`}}, which ignores upper and lower case. Test with two different limits, and {{typescript: set `app.set('trust proxy', …)` || python: start uvicorn with `--forwarded-allow-ips` || java: set `server.forward-headers-strategy`}} to match the load balancer.

**The question that finds it:** "Two places read this header in two ways. Do they behave the same?"

### Claim 3: every Redis error is caught {#claim-3}

**Verdict: False.** One call escapes the `try` block.

**Evidence:**
- `EXPIRE` is sent {{typescript: without `await` || on another thread, and nobody waits for it}} ({ref:expire}).
- {{typescript: `try` and `catch` only see errors from promises that are awaited inside them. This one fails later, when nobody is listening. || A `try` block only sees errors that are raised inside it, on its own thread. This one is stored in a future that nobody looks at.}}
- {{typescript: Since version 15, Node ends the process on an unhandled rejection by default. || So the counter stays without an expiry, and there is no warning in the log.}}

**Timeline** (the connection drops at the wrong moment):

:::only typescript
```text
TIME    WHAT HAPPENS
0 ms    INCR → 1
1 ms    EXPIRE is sent, and the code moves on without waiting
2 ms    the connection to Redis drops
3 ms    the promise of EXPIRE fails: nobody waits for it
        Node: unhandled rejection → the process ends
        every request this instance was serving is lost
```
:::

:::only python java
```text
TIME       WHAT HAPPENS
0 ms       INCR → 1
1 ms       EXPIRE is handed to another thread, and the code moves on without waiting
2 ms       the connection to Redis drops
3 ms       EXPIRE fails: the error is stored in a future nobody looks at
           the search is served, and the log says nothing about EXPIRE
1 minute   Redis is fine again, but this client's counter has no expiry
later      the counter passes 10: this client is refused, now and next week
```
:::

:::box warn The trap
The claim is true for the other two calls. "All calls are inside the `try` block" isn't enough: check that {{typescript: each promise is also **awaited** there || the code also **waits** for each of them there}}.
:::

**The fix:** {{typescript: `await` it || wait for it}}, together with the fix for claim 4.

**The question that finds it:** "{{typescript: Is every promise awaited || Does somebody wait for every result}}?"

**Concept:** [{{typescript: promises: nobody hears an error from a promise nobody waits for || futures: nobody hears an error from a future nobody waits for}}](lesson:timeouts#promises).

### Claim 4: a crash can block a client forever {#claim-4}

**Verdict: True.**

**Evidence:**
- `INCR` and `EXPIRE` are two commands ({ref:incr-expire}). A crash can happen between them.
- `EXPIRE` is sent only when the count is 1 ({ref:first-request}). The next request gets 2, so the missing expiry is never repaired.

**Timeline:**

```text
12:00:00.000  instance 4: INCR rl:ip:203.0.113.7 → 1
12:00:00.001  instance 4 is stopped by a deploy, before EXPIRE is sent
12:00:10      instance 1: INCR → 2   (no EXPIRE: the count isn't 1)
12:01:00      a new window should start, but the key has no expiry
12:05:00      instance 3: INCR → 11  over the limit of 10: refused
next week     still refused
```

It doesn't need a dramatic crash. Six instances and regular deploys give this gap many chances.

**The fix:** make the two commands one step, and repeat the expiry safely on every request:

:::only typescript
```typescript
const [[, count]] = await redis.multi()
  .incr(key)
  .expire(key, windowSec, 'NX') // only when the key has no expiry yet
  .exec();
```
:::

:::only python
```python
count, _ = (
    redis.pipeline()                     # sends MULTI … EXEC
    .incr(key)
    .expire(key, window_sec, nx=True)    # only when the key has no expiry yet
    .execute()
)
```
:::

:::only java
```java
try (var transaction = redis.multi()) {
    Response<Long> count = transaction.incr(key);
    transaction.expire(key, windowSec, ExpiryOption.NX);   // only when the key has no expiry yet
    transaction.exec();
    return count.get();
}
```
:::

`EXPIRE … NX` needs Redis 7. A short Lua script does the same on older versions. Without `NX`, every request would restart the clock, and a client that searches every 10 seconds would never get a new window.

**The question that finds it:** "What if the process dies between these two lines?"

**Concept:** [atomicity: two atomic commands are not one atomic step](lesson:atomicity#atomicity-tools).

### Claim 5: the client is told the right time {#claim-5}

**Verdict: False.** It's told a time a thousand times too long.

**Evidence:**
- `PTTL` returns milliseconds ({ref:pttl}). `TTL` would return seconds.
- The number goes into `Retry-After` unchanged ({ref:retry-after}), and HTTP reads it as seconds.
- The test only checks that the header exists ({ref:header-defined}).

**What breaks:** with 42 seconds left, the header says 42000, which is 11.7 hours. Partners whose code respects the header stop searching for the rest of the day. The client that caused the problem ignores the header anyway.

**The fix:** {{typescript: `String(Math.ceil(resetMs / 1000))` || python: `str(math.ceil(hit.reset_ms / 1000))` || java: `String.valueOf(Math.ceilDiv(hit.resetMs(), 1000))`}}, plus a test that the value is between 1 and 60.

**The question that finds it:** "What unit does this value have, and what unit does the reader expect?"

### Claim 6: a new connection for every request {#claim-6}

**Verdict: True.**

**Evidence:**
- {{typescript: {ref:per-request} calls `rateLimit(...)` inside the arrow function, so it runs again for every request. || python: {ref:per-request} calls `rate_limit(...)` inside `limit_searches`, so it runs again for every request. || java: {ref:per-request} creates a `RateLimiter` inside `doFilterInternal`, so it happens again for every request.}}
- {{typescript: The first line of `rateLimit` opens a connection ({ref:open-redis}, {ref:new-connection}). || python: The first line of `rate_limit` creates a new client ({ref:open-redis}, {ref:new-connection}), which opens a connection for its first command. || java: The first line of the constructor opens a connection ({ref:open-redis}, {ref:new-connection}).}}
- {{python: The next request can't use that connection: it starts with a new client. || Nothing closes it.}}

**What breaks:** each search pays for a new connection{{python: , which takes longer than the counting itself. Python closes each one when its client is no longer used, so they don't pile up. But at 40,000 searches a minute, Redis has to accept and close almost 700 connections a second, exactly when it's needed most. Partners aren't affected: they skip the counting, so their requests open no connection. ||, and the open ones pile up in every instance. At 40,000 searches a minute, Redis reaches 10,000 connections in 15 seconds and refuses new ones. From then on, nothing is limited.}}

**The fix:** create the client once and build the limiter once:

:::only typescript
```typescript
export function buildApp(redis: Redis) {
  const app = express();
  app.use('/v1/search', rateLimit(loadRateLimitConfig(), redis), searchRouter);
  return app;
}
```
:::

:::only python
```python
def build_app(redis: Redis) -> FastAPI:
    app = FastAPI()
    limit_searches = rate_limit(load_rate_limit_config(), redis)
    app.include_router(search_router, prefix="/v1/search", dependencies=[Depends(limit_searches)])
    return app
```
:::

:::only java
```java
@Bean
FilterRegistrationBean<RateLimitFilter> limitSearches(Environment env, JedisPooled redis) {
    var limiter = new RateLimiter(RateLimitConfig.load(env), redis);
    var filter = new FilterRegistrationBean<>(new RateLimitFilter(limiter));
    filter.addUrlPatterns("/v1/search");
    return filter;
}
```
:::

Handing the client in like this is called **dependency injection**: whoever starts the app creates shared things once and passes them to the code that uses them.

**The question that finds it:** "How often does this line run: once per process, or once per request?"

### Claim 7: limits can change without a restart {#claim-7}

**Verdict: False.**

**Evidence:**
- The limit comes from {{typescript: `process.env` || python: `os.environ` || java: an environment variable}} ({ref:read-limit}).
- A process gets its environment when it starts. Changing the deployment settings only affects processes that start later.

:::box warn The trap
A comment in the code says so ({ref:per-request-note}), and the claim repeats it. A comment is a claim too: it can be wrong.
:::

**What breaks:** in an incident, someone raises the limit, nothing changes, and they lose time looking for the reason. The same idea led to claim 6: to read the settings "fresh", the whole limiter is rebuilt for every request.

**The fix:** read the settings once at startup. If they really must change while running, read them from a shared place such as Redis, with a short cache.

**The question that finds it:** "Where does this value come from, and what would have to happen for it to change?"

### Claim 8: the unfinished strategy makes searches fail {#claim-8}

**Verdict: False.** Searches work, and the limiter is silently off.

**Evidence:**
- `hit` throws ({ref:token-throws}).
- The call is inside the `try` block ({ref:count-request}), so the error lands in the {{typescript: `catch` || python: `except` || java: `catch`}} ({ref:catch-block}).
- {{typescript: `next()` runs after it || python: The function then returns as if all were well || java: `allow` then returns `true`}} ({ref:serve}), so the search is served.
- {{typescript: Nothing checks the setting: `as StrategyName` only silences the compiler ({ref:read-strategy}). || python: Nothing checks the setting ({ref:read-strategy}). A misspelled name is even worse: `create_limiter` returns `None`, and calling `hit` on it fails inside the same `try` block. || java: The setting is only compared with the known names, and `token` is one of them ({ref:read-strategy}). Nothing says that it isn't finished.}}

:::box warn The trap
The first half is true: it does throw. Follow an error to the place where it's **handled** before you say what the client sees.
:::

**What breaks:** serving requests while the limiter is broken is called **failing open**. It's the right choice for a short Redis outage. It also means that a broken limiter looks exactly like a working one, apart from a line in the logs.

**The fix:** refuse to start with an unknown or unfinished strategy, and raise an alert when the limiter keeps failing.

**The question that finds it:** "Who catches this error, and what do they do next?"

### Claim 9: the window test can't fail {#claim-9}

**Verdict: True.**

**Evidence:**
- The test ({ref:window-test}) deletes every key with {{typescript: `flushall()` || python: `flushall()` || java: `flushAll()`}} ({ref:flushall}) instead of letting the window end.
- With no counter left, the next request is always the first one, so the 200 is guaranteed ({ref:window-expect}).

**What breaks:** the test's name promises something it never checks. Claim 4's missing expiry passes it.

**The fix:** use a window of 1 second and wait, or check the expiry directly: {{typescript: `await redis.ttl(key)` || `redis.ttl(key)`}} must be between 1 and 60 after the first request.

**The question that finds it:** "If the code were broken, would this test fail?"

## 5. Traps {#traps}

| What sounds right | Why it isn't |
|---|---|
| "Many instances and one counter: that's a race" | `INCR` is one command. Every caller gets a different number |
| "{{typescript: `count > limit` || python: `hit.count > limit` || java: `hit.count() > limit`}} lets one too many through" | The count includes the current request, so 60 passes and 61 doesn't |
| "It's inside the `try` block, so the error is caught" | Only if {{typescript: the promise is awaited || the code waits for the result}} there |
| "`EXPIRE` on the first request is the usual pattern" | The pattern is fine. Sending it separately, once and without waiting isn't |
| "It throws, so users see an error" | Follow the error to whoever catches it |
| "The setting is read on every request, so it can change" | {{typescript: `process.env` doesn't || Environment variables don't}} change in a running process |

## 6. The concepts this exercise trains {#concepts}

**[Atomicity](lesson:atomicity), from this angle:** claims 1 and 4 are the same question with opposite answers. One command is one step, so counting is safe. Two commands leave a gap, so counting plus setting the expiry isn't. Always ask what happens in the gap.

**{{typescript: Promises || Futures}}, from this angle:** starting work and waiting for it are two different things. A {{typescript: promise || future}} that nobody waits for has nobody to report its error to.

**Rate limiting, from this angle:** a fixed window needs three things to be right: one shared counter, an expiry that can't get lost, and a clear answer to the refused client. This code gets the first one right.

**Tests, from this angle:** two tests here pass for the wrong reason. Setting both limits to the same number hid claim 2, and deleting the counters hid claim 4.

## 7. A model answer {#model-answer}

| # | Verdict | Justification |
|---|---|---|
| 1 | True | `INCR` is one atomic command ({ref:incr}), so no two instances get the same count. The count includes this request and only {{typescript: `count > limit` || python: `hit.count > limit` || java: `hit.count() > limit`}} is refused ({ref:over-limit}): 60 passes, 61 doesn't |
| 2 | False | {{typescript: `req.headers` has || python: `dict(request.headers)` has || java: `RequestHeaders.read` gives}} lowercase names, so {ref:read-key} is always {{typescript: `undefined` || python: `None` || java: `null`}}. Everyone is counted by IP address with the limit of 10 ({ref:ip-client}, {ref:pick-limit}) |
| 3 | False | {{typescript: `EXPIRE` isn't awaited ({ref:expire}), so its error escapes the `try` block and becomes an unhandled rejection, which ends the process || `EXPIRE` runs on another thread and nobody waits for it ({ref:expire}), so its error escapes the `try` block. Nobody notices, and the counter keeps no expiry: that client is later refused for good}} |
| 4 | True | `EXPIRE` is a second command, sent only when the count is 1 ({ref:incr-expire}). If it's lost, no later request sends it, and the counter never resets |
| 5 | False | `PTTL` returns milliseconds ({ref:pttl}) and `Retry-After` is in seconds ({ref:retry-after}): 42 seconds becomes 42,000 |
| 6 | True | {{typescript: `rateLimit()` is called per request ({ref:per-request}) and opens a connection each time ({ref:open-redis}). Nothing closes it || python: `rate_limit()` is called per request ({ref:per-request}) and creates a new client each time ({ref:open-redis}), so no connection is ever used again || java: A `RateLimiter` is created per request ({ref:per-request}) and opens a connection each time ({ref:open-redis}). Nothing closes it}} |
| 7 | False | The values come from {{typescript: `process.env` ({ref:read-limit}), which is || python: `os.environ` ({ref:read-limit}), which is || java: environment variables ({ref:read-limit}), which are}} fixed when the process starts |
| 8 | False | The error is caught ({ref:catch-block}) and the search is served. The limiter is off, and nobody notices |
| 9 | True | {{typescript: `flushall()` || python: `flushall()` || java: `flushAll()`}} deletes the counters ({ref:flushall}), so the test passes with or without an expiry |
