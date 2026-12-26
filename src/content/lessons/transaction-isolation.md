---
summary: A transaction protects less than you think while others run beside it.
module: ticket-booking
concept: Isolation
---

## The idea {#isolation-idea}

**The question:** *I used a transaction. What can other transactions running at the same time still see, or break?*

**The isolation promise:** concurrent transactions behave as if they ran alone. Only the strongest level, serializable, keeps this promise in full. Every weaker level breaks it in specific, known ways.

**This chapter in one line:** once steps are grouped in a transaction, which interleavings the database still lets through, how to close them, and what "committed" really guarantees in a cluster. ([Chapter 1](lesson:atomicity) made one step indivisible; this chapter starts where several steps are grouped.)

**A transaction makes two promises.** It groups several reads and writes into one unit. The first promise is **all-or-nothing**, from [chapter 1](lesson:atomicity#atomicity-tools): if anything fails, every write is undone. The second is isolation. Keeping isolation in full is expensive, because the database must detect or prevent every harmful overlap between transactions. So databases offer several **isolation levels**, and default to a weaker one. The kinds of interference a level lets through are called **anomalies**. There are five to know ([below](#isolation-anomalies)).

**An everyday picture.** Two hospital doctors are on call tonight, and the rule is "at least one doctor must stay on call". Both feel ill. Each opens the rota app, sees "2 doctors on call", and takes themselves off. Each check was correct when it was made, and each changed **only their own row**. Tonight, nobody is on call. Neither change conflicted with the other, yet together they broke the rule. Keep this picture in mind: it's the anomaly that surprises people most, **write skew**.

**ACID, the four letters interviewers use:**

| Letter | Promise | Where it's covered |
|---|---|---|
| **A**tomicity | All writes happen, or none do. Only that: not "no interleaving", which is the I | [Chapter 1](lesson:atomicity) |
| **C**onsistency | The data obeys your rules after each transaction (e.g. "no seat sold twice") | Your code's job; the other three letters help |
| **I**solation | Concurrent transactions don't interfere (how much depends on the level) | This chapter |
| **D**urability | A committed transaction survives a crash | This chapter, [for a cluster](#isolation-cluster) |

Chapter 1 used "atomic" for both all-or-nothing and no interleaving. ACID splits them into A and I, so a transaction can have full A and weak I. The lost update in [chapter 1's trap](lesson:atomicity#atomicity-traps) is exactly that: both withdrawals commit all-or-nothing, yet they interleave between the read and the write.

**Where the concurrency comes from.** In the [ticket-booking example](readme:ticket-booking), booking-service runs as **32 instances** (running copies, each with its own memory), and each handles up to **40 requests at once**: up to 1,280 requests in progress at the same moment. Any two can interleave between a read and a write, {{typescript: in one instance (Node.js switches between requests at every `await`) || on two threads of one instance}} or on two machines. What differs is which tools stop it:

| Interleaving between | Stopped by an in-memory lock (`threading.Lock`, `synchronized`, `std::mutex`)? | Stopped by an atomic or conditional write in the database? |
|---|---|---|
| {{typescript: Requests in one instance || Threads of one instance}} | Yes: they share that memory | Yes |
| Different instances, same machine | No | Yes |
| Different instances, different machines | No | Yes |

**An atomic or conditional write stops it because your code never holds the value.** With `$inc` or `UPDATE … WHERE seats_left >= 1`, the database reads and writes in one step, and never lets two updates to the **same** document overlap: PostgreSQL makes the second wait for the row lock, and MongoDB retries the second internally.

**A transaction isn't in this table on purpose.** At the default isolation levels it doesn't stop a read-then-write from interleaving: plain reads take no locks, so two transactions can both read 10 and both write 9. When a transaction does stop it is the rest of this chapter.

**Only the database sees every transaction.** All 1,280 requests write through one server, the replica set's **primary**, so only the database (or a distributed lock, [chapter 2](lesson:distributed-locks)) can enforce a rule across all of them. The database is itself several machines: see [the cluster section](#isolation-cluster).

## What goes wrong {#isolation-anomalies}

The anomalies, from the one every database prevents by default to the one most databases allow. Each timeline uses two transactions, T1 and T2, running at the same time on different instances.

**1. Dirty read: reading work that's not committed yet.** T2 sees T1's change before T1 commits, then T1 rolls back:

```text
time  T1 (checkout for seat A-12)         T2 (seat map for another customer)
1     set A-12 = sold
2                                         read A-12 → sold → shows "sold out"
3     payment check fails → ROLLBACK      (A-12 is available again)
      → T2 acted on a change that never happened
```

**2. Non-repeatable read: the same read gives a different answer.** T1 reads a value twice and gets two answers, because T2 committed in between:

```text
time  T1 (sales report)                   T2 (checkout)
1     read A-12 → available
2                                         set A-12 = sold; COMMIT
3     read A-12 → sold
      → within one transaction, the report saw two different worlds
```

**3. Phantom: rows that match a query appear or disappear.** T1 runs the same query twice and gets a different *set* of rows, because T2 inserted one:

```text
time  T1 (count Sam's holds)              T2 (Sam holds 2 more seats)
1     find holds for Sam → 1 hold
2                                         insert a hold for Sam; COMMIT
3     find holds for Sam → 2 holds
```

Locking the rows you read can't prevent this: the new row didn't exist when you read, so there was nothing to lock.

**4. Lost update: two read-modify-writes on the same record.** You met it in [chapter 1](lesson:atomicity#check-then-act). An event document stores `seats_left`:

```text
time  T1                                  T2                                  seats_left
1     read seats_left → 10                                                    10
2                                         read seats_left → 10                10
3     write 10 − 1 = 9; COMMIT                                                9
4                                         write 10 − 1 = 9; COMMIT            9   ← should be 8
```

**5. Write skew: each checks a rule, then writes a *different* record.** Neither transaction writes anything the other writes, so no conflict is ever detected, yet together they break the rule. The rule: at most 4 tickets per customer per event. Sam opens two browser tabs and asks for 3 seats in each. The gateway sends the two requests to different instances:

```text
time  T1 (instance 2: A-1, A-2, A-3)      T2 (instance 5: B-7, B-8, B-9)
1     find Sam's holds → 0 tickets
2                                         find Sam's holds → 0 tickets
3     0 + 3 ≤ 4 ✓  seats free ✓
4                                         0 + 3 ≤ 4 ✓  seats free ✓
5     hold A-1..A-3; insert hold H1
6                                         hold B-7..B-9; insert hold H2
7     COMMIT ✓
8                                         COMMIT ✓   (no document written by both)
      → Sam holds 6 tickets; the limit is 4
```

Write skew needs three ingredients: a **rule that spans several records** (a count, a sum, "at least one", "none exist"), a **check** that reads those records, and **writes to different records**. It's the doctors on call again.

**Write skew comes in two kinds.** In the first, the check reads rows that already exist, and each transaction updates one of them. In the second, the check is a search, and each transaction **inserts** a row that would match the other's search. A write that changes **which rows match** another transaction's search (usually an insert) is a **phantom**, so this kind is called **write skew caused by a phantom**. The timeline above is the second kind. Snapshot isolation prevents the read-twice phantom (anomaly 3), but not this one: each transaction checks against its own snapshot, taken before the other's insert.

**The questions that find these bugs:**

- Which reads does this decision depend on? Are they all **inside** the transaction?
- Does the rule depend on data the transaction **reads but doesn't write**? (Write skew.)
- Does the rule depend on rows that **might not exist yet**? (Phantoms.)
- What isolation level does this run at, in *this* database? What does that level let through?

## How it's solved {#isolation-tools}

Each tool below starts with **Solves:**, naming which anomalies from [what goes wrong](#isolation-anomalies) it closes.

### Isolation levels: what each one prevents

The SQL standard names four levels. Here is what they mean in **PostgreSQL**, the database interviewers usually have in mind ("prevented ✓", "possible ✗"):

| Level | Dirty read | Non-repeatable read | Phantom | Lost update | Write skew |
|---|---|---|---|---|---|
| **Read uncommitted** (behaves as read committed in PostgreSQL) | ✓ | ✗ | ✗ | ✗ | ✗ |
| **Read committed** (the default) | ✓ | ✗ | ✗ | ✗ | ✗ |
| **Repeatable read** (snapshot isolation) | ✓ | ✓ | ✓ | ✓ (one fails with an error; retry) | ✗ |
| **Serializable** | ✓ | ✓ | ✓ | ✓ | ✓ (one fails with an error; retry) |

**How each level works:**

- **Read committed.** **Solves: dirty reads.** Every *statement* sees the data committed before **that statement** started. Two `SELECT`s in one transaction can see different data, but never uncommitted data.
- **Repeatable read, also called snapshot isolation.** **Solves: dirty reads, non-repeatable reads, phantoms and lost updates** (lost updates by failing one transaction, which you retry). **Not write skew.** The transaction sees one frozen **snapshot** of the data, taken when it started. If it updates a row that another transaction committed a change to after that snapshot, PostgreSQL refuses (`could not serialize access due to concurrent update`), and your code retries; the retry sees the new value. This is **"first committer wins"**. The check compares **writes** only, which is why write skew gets through: T1 and T2 in the ticket-limit timeline wrote no record in common.
- **Serializable.** **Solves: all five anomalies** (by failing one transaction, which you retry). It's snapshot isolation, plus the database tracks what each transaction **read**. If a set of concurrent transactions couldn't have produced this result running one at a time, it aborts one with a serialization failure (error code `40001`), and your code retries. It catches write skew, at the cost of more aborted transactions.

**Other databases differ.** The same level name can mean different things in another database, and the default level differs too. Check the documentation of the database you use.

**MongoDB transactions** use snapshot isolation. **Solves: the same as repeatable read.** Of two transactions writing the **same document**, the second gets a `WriteConflict` error and is retried. MongoDB has no serializable level, so **not write skew**.

**MongoDB without a transaction.** **Solves: nothing** across several operations. Each single-document operation is atomic ([chapter 1](lesson:atomicity#atomicity-tools)), but a sequence of operations gets no isolation at all: each one sees whatever is committed at that moment.

### Fixing lost updates and write skew

**1. Conditional writes ([chapter 1](lesson:atomicity#atomicity-tools)).** **Solves: lost updates** on one record. It solves write skew only once the rule lives in one record, which is fix 3. Put the check into the write itself, then check how many documents changed. It's the first tool for one record, and a good safety net inside transactions too: {{python: `{"_id": hold_id, "status": "active"}` || java: `and(eq("_id", holdId), eq("status", "active"))` || typescript: `{ _id: holdId, status: 'active' }`}} as the filter means "only if it's still active".

**2. Lock what you read (SQL: `SELECT … FOR UPDATE`).** Reading a row with `FOR UPDATE` locks it until you commit, so no other transaction can change it in the meantime. **Solves: non-repeatable reads, lost updates, and write skew** when the rows your check reads already exist. **Not phantoms, nor write skew caused by a phantom:** when your check counts rows that don't exist yet, there's no row to lock. 

Note: **MongoDB has no `FOR UPDATE`.** Instead, write to the document you read (even a dummy field), so concurrent transactions that touch it get a write conflict.

**Example:** in both cases the check reads **one table**. The difference is whether the rows it reads are already there.

*The doctors: one table, one row per doctor per night.* The rows exist before anyone acts.

```text
shifts                                   (SQL table)
date      doctor   on_call
tonight   Alice    true
tonight   Bob      true
```

» **Check:** `SELECT … FROM shifts WHERE date = 'tonight' AND on_call = true` reads **both rows**.

» **Write:** each doctor **updates their own existing row** (`on_call = false`).

» **Why `FOR UPDATE` works:** the check reads both rows, so `FOR UPDATE` locks both. Bob's transaction waits for Alice's, then reads 1 doctor on call and can't leave.

*Sam: one collection, one document per hold, not per customer.* A new document is created each time Sam holds seats ({ref:limit-rule}).

```text
holds                                    (MongoDB collection)
_id   event_id  customer_id  seat_ids            status
                                                 ← Sam has no holds yet: nothing here
```

» **Check:** {{python: `holds.find({"event_id": "evt42", "customer_id": "sam", "status": {"$in": ["active", "converted"]}})` || java: `HOLDS.find(and(eq("event_id", "evt42"), eq("customer_id", "sam"), in("status", "active", "converted")))` || typescript: `holds.find({ event_id: 'evt42', customer_id: 'sam', status: { $in: ['active', 'converted'] } })`}} finds **0 documents**.

» **Write:** each tab **inserts a new hold document**: H1 with A-1..A-3, H2 with B-7..B-9.

» **Why locking fails:** the documents that break the rule are H1 and H2, and neither existed when the check ran. Even in SQL, `FOR UPDATE` on that query would lock 0 rows.

**3. Materialize the conflict: give the rule a document of its own.** **Solves: write skew**, including write skew caused by a phantom. Write skew happens because the two transactions write different records. So create **one record that every transaction affecting the rule must write**. For the ticket limit, a counter per customer per event:

:::only python
```python
key = f"{event_id}:{customer_id}"                  # f-string: puts the values into the text
counts.update_one({"_id": key}, {"$setOnInsert": {"count": 0}}, upsert=True, session=session)
taken = counts.update_one(
    {"_id": key, "count": {"$lte": limit - len(seat_ids)}},    # only if there's room
    {"$inc": {"count": len(seat_ids)}},
    session=session,
)
if taken.modified_count == 0:
    raise TicketLimitReached()
```
:::

:::only java
```java
String key = eventId + ":" + customerId;
COUNTS.updateOne(session, eq("_id", key), setOnInsert("count", 0), new UpdateOptions().upsert(true));
UpdateResult taken = COUNTS.updateOne(session,
        and(eq("_id", key), lte("count", limit - seatIds.size())),   // only if there's room
        inc("count", seatIds.size()));
if (taken.getModifiedCount() == 0) {
    throw new TicketLimitReached("the limit is " + limit);
}
```
:::

:::only typescript
```typescript
const key = `${eventId}:${customerId}`;            // puts the values into the text
await counts.updateOne({ _id: key }, { $setOnInsert: { count: 0 } }, { upsert: true, session });
const taken = await counts.updateOne(
  { _id: key, count: { $lte: limit - seatIds.length } },     // only if there's room
  { $inc: { count: seatIds.length } },
  { session },
);
if (taken.modifiedCount === 0) {
  throw new TicketLimitReached(`the limit is ${limit}`);
}
```
:::

Now T1 and T2 both write `"evt42:sam"`. MongoDB gives the second one a `WriteConflict`. Its retry reads `count = 3`, and 3 + 3 > 4, so it's refused. The catch: **every code path that changes the rule's inputs must update the counter, in the same transaction.** Here, the hold expirer must subtract the seats it frees.

**4. Serializable isolation (SQL).** **Solves: all five anomalies.** Let the database detect the problem, abort one transaction, and retry it. It's the simplest code, but it costs throughput, and your code must retry correctly.

**5. Constraints.** **Solves: write skew** for the rules the constraint expresses, typically "no duplicates": two transactions that each check "no order for this seat yet" and each insert one. Some rules the database can enforce itself: a **unique index** (one order per seat: unique on `seat_id` in an `order_items` table), or a check constraint in SQL. Nothing can break a rule the database enforces.

### Retries are part of the design

**Solves: nothing by itself.** Snapshot isolation and serializable work by failing one transaction; the retry is what then completes it correctly. Under snapshot or serializable isolation, **some transactions will fail, and that's normal**. The fix is to run them again from the start. {{python: PyMongo's `session.with_transaction(callback)` || The MongoDB driver's `session.withTransaction(callback)`}} does it for you:

- On a **`TransientTransactionError`** (a write conflict, or a primary election in progress), it aborts and **calls your callback again**, from the top.
- On an **`UnknownTransactionCommitResult`** (the commit was sent, but the answer was lost: a [timeout](lesson:timeouts)!), it **retries the commit**. Committing the same transaction twice is safe, so here a retry is the right reaction to an unknown outcome.
- It gives up after 120 seconds in total.

Three rules follow:

1. **Every read your decision depends on goes inside the callback,** so a retry re-reads fresh data. A value read before the transaction started is reused, stale, on every retry.
2. **No side effects inside the callback** (emails, HTTP calls, messages to a queue). The callback can run several times, and a run can be rolled back after the side effect has happened.
3. **Keep transactions short.** MongoDB aborts any transaction older than 60 seconds by default, and a long transaction collects more conflicts. Never wait for a payment provider inside one.

### The cluster: what "committed" means {#isolation-cluster}

**Solves: lost commits** (durability, the D of ACID), and a kind of dirty read that only a cluster can cause (see "A reader can be fooled too", below).

**The database is itself several machines.** A MongoDB **replica set** keeps a copy of the data on each of three servers, each on its own machine. The **primary** takes every write, and the two **secondaries** copy it a few milliseconds later. If the primary dies, the secondaries **elect** a new one. A transaction runs entirely on the primary: you can't read from a secondary inside one. So when the database says "committed", does every copy have it? Two settings decide:

- **Write concern (`w`):** how many servers must have the write before the database answers "done". `w=1` means the primary alone. `w="majority"` means most of the replica set (2 of 3).
- **Read concern:** which data a read may return. `"local"` means whatever this server has, even if it could still be lost. `"majority"` means only data most servers have. For a transaction, `"snapshot"` means one consistent snapshot of majority-committed data.

**Why `w=1` breaks durability in a cluster:**

```text
10:00:00.000  checkout commits on db-1 (primary); w=1 → "done" at once
10:00:00.001  the customer sees "order confirmed"
10:00:00.005  db-1 loses power, before db-2 or db-3 copied the commit
10:00:10      db-2 and db-3 elect db-2 as primary: it never saw the order; the seat is still "held"
10:00:40      the hold expires on db-2, the seat is freed, and someone else buys it
later         db-1 comes back, finds writes the others don't have, and rolls them back
              → a confirmed order is gone, and its seat belongs to someone else
```

**A reader can be fooled too.** In the 5 ms before db-1 died, a reader with read concern `"local"` could see the order and show the seat as sold. After the rollback, it acted on data that never happened: a dirty read, caused by the cluster. `"majority"` and `"snapshot"` reads only return data that can't be rolled back.

**The fix:** write with `w="majority"` (MongoDB's default since version 5.0, so `w=1` has to be set on purpose), and run transactions with {{python: `ReadConcern("snapshot")` and `WriteConcern("majority")` || java: `ReadConcern.SNAPSHOT` and `WriteConcern.MAJORITY` || typescript: `readConcern: { level: 'snapshot' }` and `writeConcern: { w: 'majority' }`}}.

**The price is consistency over availability.** A majority commit waits for a secondary's acknowledgment, a few milliseconds in one data centre. And if two of the three servers are down, no majority write can succeed, so bookings **stop** instead of risking a lost sale. For selling seats or moving money, that's the right trade: refusing is better than being wrong. For a seat map or an event page, it isn't (see [the running example](readme:ticket-booking)).

**What each tool guarantees, and what it doesn't** (for the isolation levels themselves, see [the levels table](#isolation-tools)):

| Tool | Prevents | Doesn't prevent |
|---|---|---|
| **`SELECT … FOR UPDATE`** | **Non-repeatable reads and lost updates on the rows you locked,**<br>and write skew when the rule's rows already exist | **Phantoms, and write skew caused by a phantom.**<br>Rows that don't exist yet can't be locked |
| **Conflict document** (a counter both must write) | **Write skew on that rule.**<br>The writes now collide | **Paths that forget to update it.**<br>Every change to the rule's inputs must write it |
| **Unique index** | **Write skew for "no duplicates" rules** on that key | **Any other rule** |
| **`w="majority"` + snapshot read concern** | **Losing a commit in a failover,**<br>and dirty reads of data a rollback later removes | **Availability.**<br>No commits without a majority of servers; slower commits |

## Choosing

1. **One document?** Use one atomic or conditional update ([chapter 1](lesson:atomicity)). You don't need a transaction.
2. **Several documents that must change together?** Use a transaction, and put **every read your decision depends on inside the callback**.
3. **Does the rule depend on data you read but don't write** (a count, a sum, "at least one", "none exist")? That's a write-skew risk. Make the writes collide with a conflict document, use a unique index, or (in SQL) use serializable isolation or `FOR UPDATE`.
4. **Write conditionally anyway:** filter on the state you expect ({{python: `"status": "active"` || java: `eq("status", "active")` || typescript: `status: 'active'`}}) and check {{python: `modified_count` || java: `getModifiedCount()` || typescript: `modifiedCount`}}. It catches what you didn't foresee.
5. **Anything you can't afford to lose:** commit with `w="majority"`. Keep the callback short and free of side effects, because it can run more than once.

## Real code example: the ticket-booking code {#isolation-tickets}

:::box The answers to review M1 are in this section
To work them out yourself, take M1. [Ticket Booking](module:ticket-booking) first.
:::

The running example is the M1. [Ticket Booking](readme:ticket-booking) module. The parts below show one transaction that's safe, two that aren't, and a setting that undermines them all.

**Holding a seat twice is prevented, by the write conflict** ({ref:claim-seats}). Two customers ask for seat A-12 at the same moment, on different instances. Both transactions read A-12 as `"available"`, and both {{python: `update_many` || `updateMany`}} it. They write **the same document**, so MongoDB gives the second a `WriteConflict`, and {{python: `with_transaction` || `withTransaction`}} ({ref:with-transaction}) runs `attempt` again. The fresh read finds A-12 `"held"`, and `SeatUnavailable` is raised. It works because the read is **inside** the callback.

**The ticket limit has write skew** ({ref:limit-to-insert}). The check and the writes are in one transaction, but they touch **different documents**:

:::only python
```python
mine = holds.find({"event_id": event_id, "customer_id": customer_id, ...})   # {n:read-customer-holds}: READS the customer's holds
already = sum(len(h["seat_ids"]) for h in mine)                               # {n:sum-tickets}: tickets already held or bought
if already + len(seat_ids) > limit:                                           # {n:refuse-over-limit}: the rule
    raise TicketLimitReached(...)
...
seats.update_many({"_id": {"$in": seat_ids}}, ...)                            # {n:write-seats}: WRITES the requested seats
holds.insert_one({"_id": hold_id, ...})                                       # {n:insert-hold}: INSERTS a new hold document
```
:::

:::only java
```java
var mine = HOLDS.find(session, and(eq("event_id", eventId), ...));    // {n:read-customer-holds}: READS the customer's holds
for (Document hold : mine) already += hold.getList(...).size();       // {n:sum-tickets}: tickets already held or bought
if (already + seatIds.size() > limit) {                               // {n:refuse-over-limit}: the rule
    throw new TicketLimitReached(...);
}
...
SEATS.updateMany(session, in("_id", seatIds), ...);                   // {n:write-seats}: WRITES the requested seats
HOLDS.insertOne(session, new Document("_id", holdId)...);             // {n:insert-hold}: INSERTS a new hold document
```
:::

:::only typescript
```typescript
const mine = await holds.find({ event_id: eventId, ... }, ...).toArray();       // {n:read-customer-holds}: READS the customer's holds
const already = mine.reduce((sum, hold) => sum + hold.seat_ids.length, 0);     // {n:sum-tickets}: tickets already held or bought
if (already + seatIds.length > limit) {                                        // {n:refuse-over-limit}: the rule
  throw new TicketLimitReached(...);
}
...
await seats.updateMany({ _id: { $in: seatIds } }, ...);                        // {n:write-seats}: WRITES the requested seats
await holds.insertOne({ _id: holdId, ... }, ...);                              // {n:insert-hold}: INSERTS a new hold document
```
:::

All three ingredients of write skew are here:

- **A rule across several records:** at most 4 tickets, summed over all of the customer's hold documents ({line:sum-tickets}).
- **A check that reads them:** the `find` on {line:read-customer-holds}.
- **Writes to different records:** each request writes its own seats and inserts its own new hold. Two requests from Sam's two tabs never write the same document.

MongoDB's write conflict fires only when two transactions write the **same** document; reads never conflict. So when the two tabs run at once (the ticket-limit timeline [above](#isolation-anomalies)), both `find`s return no holds, both pass the check, and both commit: Sam holds 6 tickets. Each new hold doesn't exist yet when the other's check runs, so this is write skew caused by a phantom, and there's nothing to lock either.

**Fix:** give the rule a document every request must write. Add a `counts` collection with one document per customer per event, such as `{"_id": "evt42:sam", "count": 0}`, holding how many tickets that customer has. Inside `attempt`, before the seat writes, add the requested seats to `count` with a conditional `$inc` that matches only if `count` + requested ≤ limit, and raise `TicketLimitReached` if it changed nothing. The two tabs now write the same document, so the second gets a `WriteConflict`; its retry reads `count = 3`, and 3 + 3 > 4, so it's refused. The expirer must subtract the seats it frees from the counter, in the same transaction, or Sam stays blocked by tickets he no longer holds.

**The lock in {{python: `holds.py` || java: `HoldService.java` || typescript: `holds.ts`}} protects nothing that matters** ({ref:lock-and-comment}, {n:take-lock}). {{python: `_hold_lock` || java: `HOLD_LOCK` || typescript: `holdLock`}} is a {{python: `threading.Lock` || java: `ReentrantLock` || typescript: `Mutex`}}: the first row of [the concurrency table](#isolation-idea), {{typescript: requests in one instance only || threads of one instance only}}, while the service runs 32 instances, each with its own lock. Inside one instance it even does harm: every hold waits for the others, for any event, across several database round trips. What actually protects the seats is the write conflict.

**{{python: `confirm_order` || `confirmOrder`}} decides on a read made before the transaction** ({ref:confirm-order}). What the code does, in order:

1. **Checks the hold, outside any transaction.** It reads hold H1 ({line:read-hold}) and checks that it's `active` and not expired ({line:check-hold}).
2. **Then writes, in a transaction** ({line:run-confirm} run `attempt`, {line:confirm-attempt}):
   - inserts the order ({line:insert-order});
   - sets the hold's seats to `sold` ({line:sell-seats}). The filter is `_id` only: it doesn't check that each seat is still `held` by this hold;
   - sets the hold to `converted` ({line:convert-hold}). The filter is `_id` only: it doesn't check that the hold is still `active`.

The check and the writes happen at different moments, and the writes never check again. Anything that changes in between gets overwritten.

**Call and state flow: how one seat is sold twice.** Sam holds seat A-12 with hold H1, which expires at 10:00:00.000. Sam pays just in time; instance 3 handles his payment, and instance 6 handles Ana's requests. Each row is one call, and the last three columns show the documents after it:

```text
TIME         WHO        CALL                               H1 (Sam)   A-12         H2 (Ana)
--------------------------------------------------------------------------------------------
                        (start)                            active     held by H1   -
09:59:59.950 instance 3 {{python: find_one(H1) || java: find(H1) || typescript: findOne(H1)}} → active, in time ✓   active     held by H1   -
                        (outside any transaction)
             ┄┄┄ the gap starts: other transactions change H1 and A-12 ┄┄┄
10:00:00.000 (clock)    H1's expires_at passes; no write   active     held by H1   -
10:00:00.010 expirer    H1 → expired, A-12 → available     expired    available    -
10:00:00.020 instance 6 Ana holds A-12: insert H2          expired    held by H2   active
             ┄┄┄ the gap ends: instance 3 acts on its old check ┄┄┄
10:00:00.030 instance 3 BEGIN transaction
             instance 3 insert order O1                    expired    held by H2   active
             instance 3 A-12 → sold (filter: _id only)     expired    sold to Sam  active
             instance 3 H1 → converted (filter: _id only)  converted  sold to Sam  active
             instance 3 COMMIT ✓ (no conflict)
later        instance 6 Ana pays: A-12 → sold              converted  sold to Ana  converted
```

Had the read been inside the transaction, it would have run at 10:00:00.030, found H1 `expired`, and refused.

**Why the database didn't stop it:**

- **No write conflict.** A write conflict only happens between transactions that run at the same time. Steps 2 and 3 committed **before** Sam's transaction started in step 4, so nothing overlapped. For the database, step 4 is a normal update of documents that nobody else is writing.
- **The writes don't check the state.** A filter on {{python: `"status": "active"` || java: `eq("status", "active")` || typescript: `status: 'active'`}} for H1, or on {{python: `"hold_id": H1, "status": "held"` || java: `eq("hold_id", H1)` and `eq("status", "held")` || typescript: `hold_id: H1, status: 'held'`}} for A-12, would have matched nothing in step 4, and the code could have refused.
- **A retry wouldn't help either.** If the transactions had overlapped, {{python: `with_transaction` || `withTransaction`}} would rerun `attempt`, but `attempt` reuses the `hold` read in step 1, so it would write the same thing again.

**Fix:** read inside, write conditionally, check the counts:

:::only python
```python
def attempt(session):
    now = datetime.now(timezone.utc)
    claimed = holds.update_one(                                    # only if still active and in time
        {"_id": hold_id, "status": "active", "expires_at": {"$gte": now}},
        {"$set": {"status": "converted"}},
        session=session,
    )
    if claimed.modified_count == 0:
        raise HoldNotActive(hold_id)        # paid, but the hold is gone: refund
    hold = holds.find_one({"_id": hold_id}, session=session)
    sold = seats.update_many(                                      # only seats this hold still has
        {"_id": {"$in": hold["seat_ids"]}, "hold_id": hold_id, "status": "held"},
        {"$set": {"status": "sold", "order_id": order_id}},
        session=session,
    )
    if sold.modified_count != len(hold["seat_ids"]):
        raise HoldNotActive(hold_id)        # raising aborts the transaction: the claim above is undone too
    orders.insert_one({...}, session=session)
```
:::

:::only java
```java
Function<ClientSession, Document> attempt = session -> {
    UpdateResult claimed = HOLDS.updateOne(session,                    // only if still active and in time
            and(eq("_id", holdId), eq("status", "active"), gte("expires_at", new Date())),
            set("status", "converted"));
    if (claimed.getModifiedCount() == 0) {
        throw new HoldNotActive(holdId);        // paid, but the hold is gone: refund
    }
    Document hold = HOLDS.find(session, eq("_id", holdId)).first();
    List<String> seatIds = hold.getList("seat_ids", String.class);
    UpdateResult sold = SEATS.updateMany(session,                      // only seats this hold still has
            and(in("_id", seatIds), eq("hold_id", holdId), eq("status", "held")),
            combine(set("status", "sold"), set("order_id", orderId)));
    if (sold.getModifiedCount() != seatIds.size()) {
        throw new HoldNotActive(holdId);        // throwing aborts the transaction: the claim above is undone too
    }
    ORDERS.insertOne(session, ...);
    return new Document("order_id", orderId);
};
```
:::

:::only typescript
```typescript
const attempt = async (session: ClientSession) => {
  const claimed = await holds.updateOne(                             // only if still active and in time
    { _id: holdId, status: 'active', expires_at: { $gte: new Date() } },
    { $set: { status: 'converted' } },
    { session },
  );
  if (claimed.modifiedCount === 0) {
    throw new HoldNotActive(holdId);        // paid, but the hold is gone: refund
  }
  const hold = await holds.findOne({ _id: holdId }, { session });
  const sold = await seats.updateMany(                               // only seats this hold still has
    { _id: { $in: hold!.seat_ids }, hold_id: holdId, status: 'held' },
    { $set: { status: 'sold', order_id: orderId } },
    { session },
  );
  if (sold.modifiedCount !== hold!.seat_ids.length) {
    throw new HoldNotActive(holdId);        // throwing aborts the transaction: the claim above is undone too
  }
  await orders.insertOne({ ... }, { session });
  return { order_id: orderId };
};
```
:::

**The expirer gets it right** ({ref:expire-writes}). It runs as two instances, so both can find the same expired hold. Each transaction updates the hold **only if it's still `"active"`** ({ref:expire-filter}), and frees seats **only if this hold still has them** ({ref:free-seats-filter}). The second expirer changes 0 documents and stops ({ref:stop-if-gone}). Reading the list outside the transaction ({ref:list-expired}) is harmless here, because every write re-checks the state it needs.

**`w=1` undermines all of it** ({ref:write-concern}). Every transaction in this service inherits the client's write concern, so a confirmed order can disappear in a failover ([the cluster section](#isolation-cluster)). Remove `w=1` (the default is `"majority"`) and pass {{python: `read_concern=ReadConcern("snapshot"), write_concern=WriteConcern("majority")` || java: `TransactionOptions.builder().readConcern(ReadConcern.SNAPSHOT).writeConcern(WriteConcern.MAJORITY).build()` || typescript: `{ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }`}} to {{python: `with_transaction` || `withTransaction`}}.

## Traps {#isolation-traps}

- **"It's in a transaction, so concurrent requests are safe."** That depends on the isolation level, on whether the reads are inside the transaction, and on whether the writes collide.
- **"Snapshot isolation is as good as serializable."** No: write skew gets through. That includes PostgreSQL's repeatable read and every MongoDB transaction; MongoDB has no serializable level.
- **"{{python: `with_transaction` || `withTransaction`}} retries the whole operation."** It reruns only the callback. Reads made before it aren't repeated.
- **"`SELECT … FOR UPDATE` stops a double booking that a count would catch."** Not when the conflicting row doesn't exist yet (a phantom).
- {{python: **"A `threading.Lock` (or `synchronized`, or Python's GIL) prevents double booking."** A lock covers threads of one instance only, and production runs many. The GIL (global interpreter lock, which lets one thread at a time run Python code) doesn't even do that: it's released during every database call. || java: **"A `ReentrantLock` (or `synchronized`) prevents double booking."** A lock covers threads of one instance only, and production runs many. || typescript: **"A `Mutex` (or Node's single thread) prevents double booking."** A mutex covers the requests of one instance only, and production runs many. The single thread doesn't even do that: Node.js switches to other requests during every database call.}}
- **"Committed means durable."** In a replica set, only with `w="majority"`. A `w=1` commit can be rolled back in a failover.
- **"Read from a secondary to take load off the primary, even for the check."** Reads from secondaries can be behind, and they're outside the transaction. Decisions that must be right read from the primary, inside the transaction.

## Say it in an interview {#isolation-interview}

> "A transaction gives me all-or-nothing, but how much isolation I get depends on the level. Most databases default to read committed or snapshot isolation. Snapshot isolation stops lost updates on the same record, because the second writer fails and retries, but it doesn't stop write skew: two transactions that each check a rule across several records and then write different ones. For those rules I make the writes collide, with a conflict document or a unique constraint, or I use serializable isolation and retry. I keep every read my decision depends on inside the transaction, make the writes conditional on the state I expect, keep side effects out because the transaction can be retried, and commit with majority write concern, because in a replica set a commit only on the primary can be lost in a failover."

## Check yourself {#isolation-check}

:::details Two customers' transactions both read seat A-12 as available and both update it, in MongoDB. What happens?
Both write the same document, so MongoDB gives the second a `WriteConflict` (labelled `TransientTransactionError`). {{python: `with_transaction` || `withTransaction`}} runs the callback again, the fresh read sees A-12 held, and the code refuses. That's snapshot isolation's "first committer wins".
:::

:::details Sam's two tabs each hold 3 seats with a 4-ticket limit, and both succeed. Both ran in transactions. Why, and how do you fix it?
Write skew. Each transaction counted Sam's holds (0) and wrote different documents (its own hold and seats), so no write conflicted, and snapshot isolation doesn't track reads. Fix: a counter document per customer and event that both must update with a conditional `$inc`; or serializable isolation in SQL.
:::

:::details {{python: `confirm_order` || `confirmOrder`}} reads the hold, then starts a transaction. Why is that wrong, and why doesn't {{python: `with_transaction` || `withTransaction`}}'s retry save it?
The decision is made on a read outside the transaction, which can be out of date by the time the transaction writes. The writes have no conditions, so they overwrite whatever is there, even another customer's hold. A retry reruns only the callback, which reuses the old read.
:::

:::details A transaction was committed with `w=1` and acknowledged. Can it disappear? What does `w="majority"` cost?
Yes. If the primary dies before a secondary copies the commit, the new primary never had it, and the old one rolls it back when it returns. `w="majority"` waits for most servers to have it: slightly slower commits, and no commits at all when most servers are down. That's consistency over availability.
:::
