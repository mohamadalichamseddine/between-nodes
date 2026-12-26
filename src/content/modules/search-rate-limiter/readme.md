A teaching codebase written for this site. Some parts are correct, to show good patterns; some contain mistakes on purpose.

**What it does.** public-api lets partners search a product catalogue: `GET /v1/search?q=lamp`. A **rate limiter** in front of the search counts each client's requests and refuses the ones over a limit, so one client can't slow the database down for everyone.

**The system:**

```text
   partners' servers, browsers
              │ HTTPS: GET /v1/search
              ▼
  ┌──────────────────────────────────────────┐
  │ load balancer                            │
  └────────────────────┬─────────────────────┘
                       ▼
  ┌──────────────────────────────────────────┐
  │ public-api: 6 instances                  │
  │ rate limiter ──► search                  │
  └────────┬────────────────────────┬────────┘
           │ counts requests        │ searches
           ▼                        ▼
  ┌─────────────────┐     ┌──────────────────┐
  │ Redis           │     │ MongoDB          │
  │ rl:… counters   │     │ products         │
  └─────────────────┘     └──────────────────┘
```

An **instance** is one running copy of the service, with its own memory. The six instances share no memory, so the counters live in Redis, where all of them can reach them.

**What the limiter should do:**

1. Limit each API key, sent in the `X-Api-Key` header, to `SEARCH_RATE_LIMIT` requests (default 60) per window of `SEARCH_RATE_WINDOW_SEC` seconds (default 60). All instances share the count.
2. Limit requests without a key by the client's IP address, to `SEARCH_ANON_LIMIT` requests (default 10) per window.
3. Refuse requests over the limit with status 429 and a `Retry-After` header that says when to come back.
4. Keep serving searches when Redis is unavailable.
5. Never limit the keys in `RATE_LIMIT_EXEMPT_KEYS`, which belong to close partners.

**How the count works.** This is a **fixed window**: one counter per client. The first request creates the counter and starts a clock of 60 seconds. Later requests add to it. When the clock runs out, Redis deletes the counter, and the next request starts a new window.

**The files:**

:::only typescript
| File | What it does |
|---|---|
| `app.ts` | Builds the web app: the limiter first, then the search |
| `rateLimit.ts` | The limiter: counts a request, then serves or refuses it |
| `strategies.ts` | The counting itself, in Redis |
| `clientId.ts` | Who is calling: an API key or an IP address |
| `config.ts` | Settings, from environment variables |
| `search.ts` | The search the limiter protects |
| `redis.ts`, `mongo.ts` | Connections |
| `server.ts`, `errorHandler.ts`, `logger.ts` | Starting up, errors and logs |
| `rateLimit.test.ts` | The tests, with a fake Redis |
:::

:::only python
| File | What it does |
|---|---|
| `app.py` | Builds the web app: the limiter first, then the search |
| `rate_limit.py` | The limiter: counts a request, then serves or refuses it |
| `strategies.py` | The counting itself, in Redis |
| `client_id.py` | Who is calling: an API key or an IP address |
| `config.py` | Settings, from environment variables |
| `search.py` | The search the limiter protects |
| `redis_client.py` | The connection to Redis |
| `test_rate_limit.py` | The tests, with a fake Redis |
:::

:::only java
| File | What it does |
|---|---|
| `PublicApi.java` | Starts the web app: the limiter first, then the search |
| `RateLimitFilter.java` | Passes a request on to the search only if the limiter allows it |
| `RateLimiter.java` | The limiter: counts a request, then allows or refuses it |
| `LimiterStrategy.java`, `FixedWindowLimiter.java`, `TokenBucketLimiter.java`, `HitResult.java` | The counting itself, in Redis |
| `ClientId.java`, `RequestHeaders.java` | Who is calling: an API key or an IP address |
| `RateLimitConfig.java` | Settings, from environment variables |
| `SearchController.java`, `ProductSearch.java` | The search the limiter protects |
| `RedisClients.java` | The connection to Redis |
| `RateLimitTest.java` | The tests, with a fake Redis |
:::

**Words you'll meet in this code:**

:::only typescript
- **Express** is a web framework for Node. A request passes through a chain of functions called **middleware**. Each one either answers the request or calls `next()` to pass it on.
- **ioredis** is a Redis client for Node. `redis.incr(key)` sends the Redis command `INCR` and returns a promise for the answer.
- **`process.env`** holds the environment variables of the running process.
:::

:::only python
- **FastAPI** is a web framework for Python. A **dependency** (`Depends(limit_searches)`) is a function that FastAPI calls before the route itself. If it raises an exception, the route never runs.
- **`HTTPException(429, …)`** turns into an HTTP response with status 429.
- **redis-py** is the Redis client for Python. `redis.incr(key)` sends the Redis command `INCR` and returns the answer.
- **`background.submit(f, x)`** calls `f(x)` on another thread and returns a **future** at once: an object that will hold the result, or the error.
- **`os.environ`** holds the environment variables of the running process.
- **`Protocol`** describes which methods a class must have. `FixedWindowLimiter` and `TokenBucketLimiter` both have the `hit` that `LimiterStrategy` asks for.
:::

:::only java
- **Spring Boot** is a web framework for Java. A **filter** sees each request before the route does. It either answers the request itself or calls `next.doFilter(…)` to pass it on.
- **Jedis** is a Redis client for Java. `redis.incr(key)` sends the Redis command `INCR` and returns the answer.
- **`CompletableFuture.runAsync(…)`** runs a piece of code on another thread and returns a **future** at once: an object that will hold the result, or the error.
- **`Environment`** is Spring's way to read settings. Here they come from the environment variables of the running process.
- **A `record`** is a small class that only holds values. `hit.count()` reads one of them.
:::
