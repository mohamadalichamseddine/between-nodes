A teaching codebase written for this site. Some parts are correct, to show good patterns; some contain mistakes on purpose.

**What it does.** People want to see their token balance and past transfers. That data lives on a blockchain, where reading it is slow. So a background program, the **indexer**, copies the transfers into a database and keeps a running balance for every address.

**The system:**

```text
  ┌─────────────────┐
  │ blockchain      │
  │ provider        │
  └────────┬────────┘
           │ blocks and transfers
           ▼
  ┌─────────────────┐  deletes old   ┌─────────────────┐
  │ indexer         ├───────────────►│ Redis           │
  │ 1 instance      │  balances      │ cached balances │
  └────────┬────────┘                └────────▲────────┘
           │ writes                           │ reads first,
           ▼                                  │ fills when empty
  ┌─────────────────┐                ┌────────┴────────┐
  │ MongoDB         │◄───────────────┤ Balance API     │
  │ transfers,      │  reads when    │ 4 instances     │
  │ balances,       │  not cached    └────────▲────────┘
  │ cursors         │                         │ HTTPS
  └─────────────────┘                      users
```

The indexer and the Balance API are two services on different machines. An **instance** is one running copy of a service.

**What the indexer should do:**

1. Read transfers in ranges of `BATCH_SIZE` blocks (default 500), and stay `CONFIRMATIONS` blocks (default 12) behind the newest one.
2. Save the last block it finished, and continue after it when it restarts.
3. Never skip a transfer: when a batch fails, it's tried again.
4. Never count a transfer twice, even when the same blocks are read twice.
5. After a batch, delete the cached balance of every address that changed.

**Words you'll meet in this code:**

| Word | Meaning |
|---|---|
| Block | A numbered group of transactions. A new one arrives about every 12 seconds |
| Head | The number of the newest block |
| Confirmations | How many blocks to stay behind the head. The newest blocks can still be replaced |
| Token | A program on the blockchain that keeps track of who owns how much |
| Transfer | A record that tokens moved from one address to another |
| Log | How the blockchain stores such a record |
| Transaction hash, log index | Which transaction wrote the log, and the log's position in its block. Together they identify one transfer |
| Provider | A company's server that we ask for blockchain data. It refuses requests when we send too many |
| Cursor | The bookmark: the last block that is done |

**The files:**

:::only typescript
| File | What it does |
|---|---|
| `main.ts` | Starts the indexer and calls it in an endless loop |
| `transferIndexer.ts` | One batch: fetch, decode, store, update balances, save the position |
| `cursorStore.ts` | Where the position is kept |
| `units.ts` | Turns the raw amount into text |
| `balanceCache.ts` | Cached balances in Redis |
| `indexes.ts` | The database indexes |
| `api.ts`, `balanceRoute.ts` | The Balance API |
| `env.ts`, `logger.ts` | Settings and logs |
| `transferIndexer.test.ts`, `fixtures.ts` | The tests and their fake blockchain |
:::

:::only python
| File | What it does |
|---|---|
| `main.py` | Starts the indexer and calls it in an endless loop |
| `transfer_indexer.py` | One batch: fetch, decode, store, update balances, save the position |
| `cursor_store.py` | Where the position is kept |
| `units.py` | Turns the raw amount into text |
| `balance_cache.py` | Cached balances in Redis |
| `indexes.py` | The database indexes |
| `provider.py` | The calls to the blockchain provider |
| `api.py` | The Balance API |
| `env.py` | Settings |
| `test_transfer_indexer.py`, `fixtures.py` | The tests and their fake blockchain |

**Python you'll meet in this code:**

- **`async def` and `await`**: an `async` function can pause while it waits for the network, and other work goes on in the meantime. `await` waits for its result.
- **`asyncio.gather(a, b, c)`** starts all of them at once and waits until they're done.
- **pymongo** and **redis.asyncio** are the libraries for MongoDB and Redis. `db["balances"]` is a collection.
- **`Protocol`** describes which methods a class must have. All three cursor stores have the `load` and `save` that `CursorStore` asks for.
:::

:::only java
| File | What it does |
|---|---|
| `IndexerMain.java` | Starts the indexer and calls it in an endless loop |
| `TransferIndexer.java`, `TransferEvent.java`, `IndexerConfig.java` | One batch: fetch, decode, store, update balances, save the position |
| `CursorStore.java`, `MongoCursorStore.java`, `RedisCursorStore.java`, `MemoryCursorStore.java` | Where the position is kept |
| `Units.java` | Turns the raw amount into text |
| `BalanceCache.java` | Cached balances in Redis |
| `Indexes.java` | The database indexes |
| `Provider.java`, `HttpProvider.java`, `Log.java`, `Block.java` | The calls to the blockchain provider |
| `BalanceApi.java`, `BalanceController.java` | The Balance API |
| `Mongo.java`, `Env.java` | The connection to MongoDB, and settings |
| `TransferIndexerTest.java`, `Fixtures.java` | The tests and their fake blockchain |

**Java you'll meet in this code:**

- **A virtual thread** is a cheap thread: a program can have thousands of them, each waiting for the network.
- **`CompletableFuture.supplyAsync(work, threads)`** starts the work on another thread and returns a **future** at once. `join()` waits for its result.
- **A `record`** is a small class that only holds values. `event.amount()` reads one of them.
- **`eq("address", …)`** and **`inc("balance", …)`** build MongoDB's filters and updates. `inc` is the operator `$inc`.
:::
