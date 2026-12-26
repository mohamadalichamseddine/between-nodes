A teaching codebase written for this site. Some parts are correct, to show good patterns; some contain mistakes on purpose.

**What it does.** It sells seats for concerts and shows. A popular show sells out in minutes, with thousands of people trying at once. Booking takes two steps:

1. **Hold:** the customer picks seats, and the service holds them for 10 minutes ({{python: `holds.py` || java: `HoldService.java` || typescript: `holds.ts`}}).
2. **Confirm:** the customer pays through an outside payment provider. When the payment succeeds, the provider calls the service's webhook (an HTTP endpoint it calls to report an event), and the service turns the hold into an order and marks the seats sold ({{python: `confirm.py` || java: `ConfirmService.java` || typescript: `confirm.ts`}}).

A background worker, the **expirer**, frees the seats of holds that weren't paid in time ({{python: `expirer.py` || java: `Expirer.java` || typescript: `expirer.ts`}}).

**The system** (the parts marked "later" have no code yet):

```text
     customers                          payment provider
         │ HTTPS                               │ HTTPS: POST /payments/webhook
         ▼                                     ▼
  ┌──────────────────────────────────────────────────────────────┐
  │ load balancer: spreads requests over the gateway instances   │
  └──────────────────────────────┬───────────────────────────────┘
                                 ▼
  ┌──────────────────────────────────────────────────────────────┐
  │ API gateway: 3 instances                                     │
  │ routing, login check, rate limits, webhook signature check   │
  └─────────────┬─────────────────────────────────┬──────────────┘
                │ HTTP                            │ HTTP
                ▼                                 ▼
  ┌───────────────────────────┐    ┌─────────────────────────────┐
  │ booking-service           │    │ catalog-service (later)     │
  │ 32 instances              │    │ event pages, seat maps      │
  │ hold seats, confirm       │    └──────────────┬──────────────┘
  │ orders                    │                   │
  ├───────────────────────────┤                   │
  │ expirer worker            │                   │
  │ 2 instances, every 30 s   │                   │
  └─────────────┬─────────────┘                   │
                │ MongoDB protocol over TCP       │
                │ {{python: (PyMongo: a pool of open || (driver: a pool of open}}        │
                │ connections per instance)       │
                ▼                                 ▼
  ┌──────────────────────────────────────────────────────────────┐
  │ MongoDB replica set: 3 nodes                                 │
  │ db-1 (primary: takes all writes)  ──copies──►  db-2, db-3    │
  │ collections: events, seats, holds, orders                    │
  └──────────────────────────────────────────────────────────────┘

  later: a Redis cache for seat maps, a queue for e-ticket emails
```

| Part | Job |
|---|---|
| **Load balancer** | Spreads incoming requests over the gateway instances |
| **API gateway** | The front door. It routes each request by its path (holds and the webhook to booking-service, event pages and seat maps to catalog-service), checks the customer's login once, rate-limits (bots flooding `/holds` when a sale opens), and accepts the webhook only with the payment provider's valid signature. Each gateway instance handles thousands of requests at once: it mostly waits on the network, and serves other requests while it waits |
| **booking-service** | Holds seats and confirms orders ({{python: `api.py` || java: `BookingController.java` || typescript: `api.ts`}}, {{python: `holds.py` || java: `HoldService.java` || typescript: `holds.ts`}}, {{python: `confirm.py` || java: `ConfirmService.java` || typescript: `confirm.ts`}}). 32 instances, each handling up to 40 requests at once |
| **booking-service: expirer worker** | Frees the seats of unpaid holds every 30 s ({{python: `expirer.py` || java: `Expirer.java` || typescript: `expirer.ts`}}). 2 instances, so one can fail. It serves no HTTP requests |
| **catalog-service** (later) | Event pages and seat maps |
| **MongoDB replica set** | Three nodes, each a database server on its own machine with its own copy of the data. db-1 is the primary and takes every write; db-2 and db-3 copy it |

**How a service reaches MongoDB:** not through a REST API. Each instance creates one `MongoClient` ({ref:one-client}). It keeps a **pool of open TCP connections** and speaks MongoDB's own binary protocol over them. It also tracks which node is the primary and switches after an election.

**Where it wants consistency, and where availability.** When a part of the system can't reach enough of the database, it can either refuse (stay consistent) or answer with what it has (stay available). Each part makes the choice that fits the cost of a wrong answer:

| Part | A wrong answer costs | So it prefers |
|---|---|---|
| Selling a seat | Two paying customers for one seat: refunds, angry people at the door | **Consistency:** refuse or wait rather than double-sell |
| The ticket limit per customer | Resellers buy more than their share | **Consistency** |
| Seat maps, event pages, search | A seat shown free that was just taken; the hold then fails politely | **Availability:** answer fast with slightly old data |

Systems that move money, like this checkout or a bank transfer, make the first choice. Most read-heavy pages make the second.

**The data** ({ref:collections}), four MongoDB collections:

| Collection | One document is | Key fields |
|---|---|---|
| `events` | A show | `max_tickets_per_customer` |
| `seats` | One seat of one show, `_id` like `"evt42:A-12"` | `status`: `available` → `held` → `sold`; `hold_id`; `order_id` |
| `holds` | One customer's hold on some seats | `status`: `active` → `converted` or `expired`; `expires_at` |
| `orders` | A paid booking | `seat_ids`, `payment_id` |

:::only python
**Python you'll meet in this code:**

- **`def attempt(session):` inside another function** defines a nested function. It can use the outer function's variables (`hold_id`, `seat_ids`). This is called a **closure**.
- **`session.with_transaction(attempt)`** passes the function itself, without calling it (no parentheses), so PyMongo can call it, and call it **again** on a retry.
- **`with client.start_session() as session:`** is a **context manager**: the session is closed automatically when the block ends, even on an error. It works like a `try … finally`.
- **`def attempt(session, hold=hold):`** in a loop ({ref:expire-attempt-def}) captures the *current* loop value. Without `hold=hold`, a nested function sees the variable's latest value, not the one it was created with.
- **`f"{already} already held"`** is an f-string: the values in braces are put into the text.
- **PyMongo names:** snake_case versions of the JavaScript names: `update_one`, `update_many`, `find_one`, `modified_count`, and `session=session` where JavaScript passes `{ session }`. See the [reference](lesson:mongodb).
:::

:::only java
**Java you'll meet in this code:**

- **`session -> { … }`** is a **lambda**: a function written on the spot and kept in a variable (`attempt`). It can use the variables around it (`holdId`, `seatIds`), as long as they never change after they're set.
- **`Function<ClientSession, Document>`** is the type of such a function: it takes a `ClientSession` and returns a `Document`. `attempt.apply(session)` calls it.
- **`session.withTransaction(() -> attempt.apply(session))`** passes a function instead of calling it, so the MongoDB driver can call it, and call it **again** on a retry.
- **`try (ClientSession session = …) { … }`** closes the session automatically when the block ends, even on an error. This is called **try-with-resources**.
- **`Document`** is the driver's class for one MongoDB document: a map from field names to values. `hold.getString("status")` reads a field, and `new Document("_id", holdId).append("status", "active")` builds a document.
- **`eq`, `in`, `and`, `lt`, `set`, `combine`** are small helper functions of the driver that build filters and updates: `eq("_id", holdId)` is the filter `{"_id": holdId}`, and `set("status", "sold")` is the update `{"$set": {"status": "sold"}}`.
- **Driver names:** the same as in JavaScript (`updateOne`, `updateMany`), except that `find(…).first()` replaces `findOne`, `getModifiedCount()` is a method, and the session is the **first** argument. See the [reference](lesson:mongodb).
:::

:::only typescript
**TypeScript you'll meet in this code:**

- **`const attempt = async (session) => { … }`** inside another function defines a nested function. It can use the outer function's variables (`holdId`, `seatIds`). This is called a **closure**.
- **`session.withTransaction(attempt)`** passes the function itself, without calling it (no parentheses), so the MongoDB driver can call it, and call it **again** on a retry.
- **`await`** waits for a result without blocking the instance: Node.js runs one thread, and it serves other requests while this one waits. So two requests in one instance can still interleave, at every `await`.
- **`client.withSession((session) => …)`** opens a session, passes it to the function, and closes it when the function ends, even on an error.
- **`{ session }`** is short for `{ session: session }`. It tells the driver that this read or write belongs to the transaction.
- **`event!`** tells TypeScript "this isn't `null`". It checks nothing while the program runs.
- **`??`** uses the value on its right only when the left one is `null` or `undefined`.

See the [reference](lesson:mongodb) for the MongoDB calls.
:::
