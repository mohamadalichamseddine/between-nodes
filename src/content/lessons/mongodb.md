---
summary: Documents, atomic updates, transactions, indexes and replica sets, then a quick reference.
technology: MongoDB
languages: [python, java, typescript]
---

The first part explains MongoDB **from zero**: what it is and how the parts you'll meet most often behave. The last part is the **quick reference**: one line per API or operator.

{{typescript: The code uses the Node.js driver (`mongodb` package). || python: The code uses **pymongo**, the MongoDB library for Python. || java: The code uses MongoDB's Java driver. `eq(…)`, `set(…)` and `inc(…)` are helpers from its classes `Filters` and `Updates`: they build the filters and updates that MongoDB expects.}} The examples come from a small shop. `sales` has one document for each line of a receipt, and `stock` counts how many pieces of each product are left.

## What it is

MongoDB is a **document database**. Instead of tables with rows and fixed columns (like PostgreSQL), it stores JSON-like **documents** in **collections**.

| SQL | MongoDB |
|---|---|
| database | database |
| table | collection |
| row | document |
| column | field |
| primary key | `_id` (every document has one) |

A document in the `sales` collection looks like this:

:::only typescript
```typescript
{
  _id: ObjectId("6571…"),          // generated automatically because we didn't provide one
  receipt: "R-1042",
  line: 0,
  product: "lamp",
  quantity: 2,
  price: Decimal128("19.90"),
  shelf: "5",
  timestamp: 1700000120
}
```
:::

:::only python
```python
{
    "_id": ObjectId("6571…"),          # generated automatically because we didn't provide one
    "receipt": "R-1042",
    "line": 0,
    "product": "lamp",
    "quantity": 2,
    "price": Decimal128("19.90"),
    "shelf": "5",
    "timestamp": 1700000120,
}
```
:::

:::only java
```text
{
  _id: ObjectId("6571…"),          // generated automatically because we didn't provide one
  receipt: "R-1042",
  line: 0,
  product: "lamp",
  quantity: 2,
  price: Decimal128("19.90"),
  shelf: "5",
  timestamp: 1700000120
}
```
:::

And in `stock`:

:::only typescript
```typescript
{ _id: ObjectId("…"), product: "lamp", count: 10 }
```
:::

:::only python
```python
{"_id": ObjectId("…"), "product": "lamp", "count": 10}
```
:::

:::only java
```text
{ _id: ObjectId("…"), product: "lamp", count: 10 }
```
:::

## About `_id`

Every document has an `_id`, and `_id` always has an automatic unique index. **You can choose it.** If you don't provide one, the driver generates an `ObjectId` (a timestamp plus random bytes, effectively unique).

It can't be `receipt` here, because one receipt can have several lines. But the natural key works as `_id`: {{typescript: `{ _id: { receipt: 'R-1042', line: 0 } }`, or the string `'R-1042:0'` || python: `{"_id": {"receipt": "R-1042", "line": 0}}`, or the string `"R-1042:0"` || java: `{ _id: { receipt: "R-1042", line: 0 } }`, or the string `"R-1042:0"`}}. Then no separate unique index is needed. A `stock` document could use the product's name as its `_id`, because there's one document per product.

## Reading and writing

:::only typescript
```typescript
const sales = db.collection('sales');

await sales.insertOne(doc);                              // add one document
const doc = await sales.findOne({ receipt: 'R-1042' });  // find the first match, or null
await sales.updateOne(filter, update, options);          // change ONE matching document
await sales.countDocuments();                            // how many documents
```
:::

:::only python
```python
sales = db["sales"]

sales.insert_one(new_sale)                     # add one document
sale = sales.find_one({"receipt": "R-1042"})   # find the first match, or None
sales.update_one(filter, update)               # change ONE matching document
sales.count_documents({})                      # how many documents
```
:::

:::only java
```java
MongoCollection<Document> sales = db.getCollection("sales");

sales.insertOne(newSale);                                      // add one document
Document sale = sales.find(eq("receipt", "R-1042")).first();   // find the first match, or null
sales.updateOne(filter, update, options);                      // change ONE matching document
sales.countDocuments();                                        // how many documents
```
:::

**You can query on any field**, several fields at once (all must match), nested fields, and with operators: {{typescript: `find({ quantity: { $gte: 5, $lte: 10 } })` || python: `find({"quantity": {"$gte": 5, "$lte": 10}})` || java: `find(and(gte("quantity", 5), lte("quantity", 10)))`}}. Two things to watch:

- **Types must match.** `shelf` is stored as the string {{typescript: `'5'`, so `findOne({ shelf: 5 })` || python: `"5"`, so `find_one({"shelf": 5})` || java: `"5"`, so `find(eq("shelf", 5))`}} (a number) finds nothing.
- **A field without an index is searched by reading every document** (a collection scan), which is slow on big collections.

{{typescript: `updateOne(filter, update, options)` takes three arguments: || python: `update_one(filter, update)` takes two arguments, and options by name: || java: `updateOne(filter, update, options)` takes three arguments:}}

- **filter**: which document to change, e.g. {{typescript: `{ product: 'lamp' }` || python: `{"product": "lamp"}` || java: `eq("product", "lamp")`}}
- **update**: what to change, written with **update operators** (below)
- **options**: e.g. {{typescript: `{ upsert: true }` || python: `upsert=True` || java: `new UpdateOptions().upsert(true)`}}

What happens depending on how many documents match the filter:

| Matches | Without upsert | With {{typescript: `upsert: true` || python: `upsert=True` || java: `upsert(true)`}} |
|---|---|---|
| none | **nothing, and no error** ({{typescript: `matchedCount: 0` || python: `matched_count` is 0 || java: `getMatchedCount()` is 0}}) | inserts a new document |
| one | updates it | updates it |
| several | updates **only the first one found** (use {{typescript: `updateMany` || python: `update_many` || java: `updateMany`}} for all) | same |

The silent no-match is a classic bug: check {{typescript: `matchedCount` || python: `matched_count` || java: `getMatchedCount()`}} when you expect a document to exist.

## Update operators: `$set`, `$inc`, upsert, `$setOnInsert`

**`$set`** writes fields:

:::only typescript
```typescript
updateOne({ product: 'lamp' }, { $set: { count: 12 } })
// before: { product: 'lamp', count: 10 }   after: { product: 'lamp', count: 12 }
```
:::

:::only python
```python
update_one({"product": "lamp"}, {"$set": {"count": 12}})
# before: {"product": "lamp", "count": 10}   after: {"product": "lamp", "count": 12}
```
:::

:::only java
```java
updateOne(eq("product", "lamp"), set("count", 12))
// before: { product: "lamp", count: 10 }   after: { product: "lamp", count: 12 }
```
:::

**`$inc`** adds a number to a field. Use a negative number to subtract. If the field doesn't exist, it starts from 0.

:::only typescript
```typescript
updateOne({ product: 'lamp' }, { $inc: { count: 5 } })
// before: { product: 'lamp', count: 10 }   after: { product: 'lamp', count: 15 }
```
:::

:::only python
```python
update_one({"product": "lamp"}, {"$inc": {"count": 5}})
# before: {"product": "lamp", "count": 10}   after: {"product": "lamp", "count": 15}
```
:::

:::only java
```java
updateOne(eq("product", "lamp"), inc("count", 5))
// before: { product: "lamp", count: 10 }   after: { product: "lamp", count: 15 }
```
:::

`$inc` is **atomic**: if two programs run `$inc +5` on the same document at the same moment, MongoDB applies both and the result is +10. No increment is lost.

**{{typescript: `upsert: true` || python: `upsert=True` || java: `upsert(true)`}}** means *update the document if it exists, otherwise insert a new one*. The name is update + insert.

:::only typescript
```typescript
updateOne({ product: 'chair' }, { $inc: { count: 2 } }, { upsert: true })
// 'chair' had no document → MongoDB creates { product: 'chair', count: 2 }
```
:::

:::only python
```python
update_one({"product": "chair"}, {"$inc": {"count": 2}}, upsert=True)
# "chair" had no document → MongoDB creates {"product": "chair", "count": 2}
```
:::

:::only java
```java
updateOne(eq("product", "chair"), inc("count", 2), new UpdateOptions().upsert(true))
// "chair" had no document → MongoDB creates { product: "chair", count: 2 }
```
:::

**`$setOnInsert`** sets fields **only when the upsert inserts a new document**. If the document already exists, it does nothing.

:::only typescript
```typescript
updateOne({ receipt: 'R-1042', line: 0 }, { $setOnInsert: sale }, { upsert: true })
// 1st call: no match → inserts sale.
// 2nd call: match found → changes nothing. Still one document.
```
:::

:::only python
```python
update_one({"receipt": "R-1042", "line": 0}, {"$setOnInsert": sale}, upsert=True)
# 1st call: no match → inserts sale.
# 2nd call: match found → changes nothing. Still one document.
```
:::

:::only java
```java
updateOne(and(eq("receipt", "R-1042"), eq("line", 0)),
        new Document("$setOnInsert", sale), new UpdateOptions().upsert(true))
// 1st call: no match → inserts sale.
// 2nd call: match found → changes nothing. Still one document.
```
:::

That is how you make "write this sale" safe to repeat. Running it twice has the same effect as running it once. That property is called **idempotent**.

## The result tells you what happened

{{typescript: `updateOne` || python: `update_one` || java: `updateOne`}} returns an object:

:::only typescript
```typescript
const res = await sales.updateOne(filter, { $setOnInsert: sale }, { upsert: true });
res.matchedCount   // 1 if an existing document matched the filter, else 0
res.modifiedCount  // 1 if an existing document actually changed
res.upsertedCount  // 1 if a NEW document was inserted, else 0
```
:::

:::only python
```python
result = sales.update_one(filter, {"$setOnInsert": sale}, upsert=True)
result.matched_count    # 1 if an existing document matched the filter, else 0
result.modified_count   # 1 if an existing document actually changed
result.upserted_id      # the _id of the NEW document if one was inserted, else None
```
:::

:::only java
```java
UpdateResult result = sales.updateOne(filter, new Document("$setOnInsert", sale), new UpdateOptions().upsert(true));
result.getMatchedCount();    // 1 if an existing document matched the filter, else 0
result.getModifiedCount();   // 1 if an existing document actually changed
result.getUpsertedId();      // the _id of the NEW document if one was inserted, else null
```
:::

{{typescript: `res.upsertedCount === 1` || python: `result.upserted_id is not None` || java: `result.getUpsertedId() != null`}} is how you know "this is the first time I've seen this sale".

**Careful: {{typescript: `upsertedCount === 0` || python: `upserted_id is None` || java: `getUpsertedId() == null`}} only means "nothing was inserted".** In general the existing document might still have been *changed* ({{typescript: `modifiedCount: 1` || python: `modified_count` is 1 || java: `getModifiedCount()` is 1}}), for example with `$set`. Here the update is **only `$setOnInsert`**, which never changes an existing document, so there are just two outcomes:

| Situation | {{typescript: upsertedCount || python: upserted_id || java: getUpsertedId()}} | {{typescript: matchedCount || python: matched_count || java: getMatchedCount()}} | {{typescript: modifiedCount || python: modified_count || java: getModifiedCount()}} |
|---|---|---|---|
| New sale | {{typescript: 1 || the new _id}} | 0 | 0 |
| Already stored | {{typescript: 0 || python: None || java: null}} | 1 | always 0 |

That's why `$setOnInsert` suits records like this one: a sale is an **immutable fact**, so you insert it once and never touch it again, and {{typescript: `upsertedCount` || python: `upserted_id` || java: `getUpsertedId()`}} gives a clean yes/no to "is this new?".

## Atomicity: one document vs several

- One operation on **one document** is atomic: it fully happens or doesn't happen.
- **Several operations are not atomic together.** If the program crashes between operation 1 and operation 2, operation 1 has happened and operation 2 hasn't.

To make several writes all-or-nothing you use a **transaction**. First, where `client` comes from: it's the **`MongoClient`**, the connection to the MongoDB server. The hierarchy is client → database → collection:

:::only typescript
```typescript
const client = await MongoClient.connect(url);   // connection to the server
const db = client.db();                          // a database
const sales = db.collection('sales');            // a collection
```
:::

:::only python
```python
client = MongoClient(url)               # connection to the server
db = client.get_default_database()      # the database that the url names
sales = db["sales"]                     # a collection
```
:::

:::only java
```java
MongoClient client = MongoClients.create(url);   // connection to the server
MongoDatabase db = client.getDatabase("shop");   // a database
var sales = db.getCollection("sales");           // a collection
```
:::

Then the transaction:

:::only typescript
```typescript
const session = client.startSession();           // a session groups operations together
try {
  await session.withTransaction(async () => {    // BEGIN
    await sales.updateOne(filter, update, { upsert: true, session });
    await stock.updateOne(a, b, { session });
  });                                            // COMMIT if the function finished, ROLLBACK if it threw
} finally {
  await session.endSession();                    // cleanup: a correct use of finally
}
```
:::

:::only python
```python
def writes(session):
    sales.update_one(filter, update, upsert=True, session=session)
    stock.update_one(a, b, session=session)

with client.start_session() as session:    # a session groups operations together
    session.with_transaction(writes)       # BEGIN, then writes(session), then COMMIT,
                                           # or ROLLBACK if it raised an error
```
:::

:::only java
```java
try (ClientSession session = client.startSession()) {      // a session groups operations together
    session.withTransaction(() -> {                        // BEGIN
        sales.updateOne(session, filter, update, new UpdateOptions().upsert(true));
        stock.updateOne(session, a, b);
        return null;
    });                                                    // COMMIT if it finished, ROLLBACK if it threw
}
```
:::

- If the function finishes, all its writes are saved together. If it throws, or the process dies, **none** are kept.
- Other readers never see a half-done transaction.
- **Every operation must pass {{typescript: `{ session }` || the session}}.** One that doesn't runs outside the transaction and is kept even on rollback.
- {{typescript: `withTransaction` || python: `with_transaction` || java: `withTransaction`}} may run your function **more than once** on temporary errors, so don't put one-time side effects (emails, HTTP calls) inside it.
- It's the same as SQL's `BEGIN … COMMIT / ROLLBACK`.
- **It doesn't stop every kind of interference.** A transaction reads from a **snapshot** taken when it starts. If two transactions write the **same** document, the second fails with a `WriteConflict` and {{typescript: `withTransaction` || python: `with_transaction` || java: `withTransaction`}} retries it. But two transactions that write **different** documents never conflict, even when each one's decision depended on what the other wrote. That's write skew: see [chapter 5](lesson:transaction-isolation).

Transactions need MongoDB running as a "replica set", which production setups are. {{typescript: In tests, `MongoMemoryReplSet` provides one. || Tests can start one in a container.}}

## Replica sets: copies, write concern, read concern {#mongo-replica}

**A replica set is a group of MongoDB servers holding the same data,** usually three. One is the **primary**: every write goes to it. The others are **secondaries**: they copy the primary's writes, in order, usually a few milliseconds later. That delay is **replication lag**.

**If the primary stops answering** (for about 10 seconds by default), the secondaries hold an **election** and one becomes the new primary. The driver finds the new primary by itself. Writes sent during the election fail with an error that's safe to retry.

**The connection string names every server,** and the driver works out which one is the primary: `mongodb://db-1:27017,db-2:27017,db-3:27017/?replicaSet=rs0`.

**Write concern (`w`): when does the server answer "done"?**

- `w: 1`: as soon as the primary has the write. It's fast, but **the write can be lost**. If the primary dies before any secondary copied it, the new primary never had it, and when the old primary comes back it **rolls the write back** (removes it and saves it to a file for an operator).
- `w: "majority"`: once most servers have it (2 of 3). It can't be lost in a failover. **This is the default since MongoDB 5.0**, so `w: 1` is a choice someone made.

**Read concern: which data may a read return?**

- `"local"` (the default): whatever this server has, including writes that could still be rolled back.
- `"majority"`: only writes most servers have, which can't be rolled back.
- `"snapshot"` (for transactions): one consistent snapshot of majority-committed data, for the whole transaction. It gives that guarantee when the transaction commits with `w: "majority"`.

**Read preference: which server do reads go to?** `"primary"` (the default) or a secondary (`"secondaryPreferred"`, `"nearest"` and others). Secondaries can be behind, so a read there may not see a write you just made. Every operation in a transaction must use the primary.

## Indexes

An index has two possible jobs:

1. **Speed**: find documents by those fields quickly, like a book's index. Every index does this.
2. **A rule**: with {{typescript: `{ unique: true }` || python: `unique=True` || java: `unique(true)`}}, MongoDB rejects duplicates, like a SQL `UNIQUE` constraint.

Indexes are created **per collection**:

:::only typescript
```typescript
db.collection('stock').createIndex({ product: 1 })                            // fast lookup by product (1 = ascending)
db.collection('sales').createIndex({ receipt: 1, line: 1 }, { unique: true }) // compound + unique
```
:::

:::only python
```python
db["stock"].create_index("product")                                         # fast lookup by product
db["sales"].create_index([("receipt", 1), ("line", 1)], unique=True)        # compound + unique (1 = ascending)
```
:::

:::only java
```java
db.getCollection("stock").createIndex(ascending("product"));               // fast lookup by product
db.getCollection("sales").createIndex(ascending("receipt", "line"),
        new IndexOptions().unique(true));                                  // compound + unique
```
:::

- **Each collection has its own indexes**, and uniqueness is checked within that collection only.
- **Compound index**: built on several fields together. A compound unique index enforces the **combination**, while each field can repeat on its own:

| receipt | line | Allowed? |
|---|---|---|
| R1 | 0 | ✔ |
| R1 | 1 | ✔ same receipt, different line |
| R2 | 0 | ✔ same line, different receipt |
| R1 | 0 | ✘ E11000 duplicate key |

- **The rule applies to every write, not just inserts.** {{typescript: `insertOne` || python: `insert_one` || java: `insertOne`}}, {{typescript: `insertMany` || python: `insert_many` || java: `insertMany`}}, an upsert that inserts, {{typescript: `replaceOne` || python: `replace_one` || java: `replaceOne`}}, and an {{typescript: `updateOne` || python: `update_one` || java: `updateOne`}} that changes a key field into a collision all throw **E11000 duplicate key**.
- **You need it even with upsert.** Two workers running the same upsert at the same moment can both see "no match" and both insert. The unique index makes the second one fail.
- Calling {{typescript: `createIndex` || python: `create_index` || java: `createIndex`}} again with the same definition does nothing, so running it at every startup is safe.
- Senior detail: creating a unique index **fails** if the collection already contains duplicates.
- A document missing an indexed field counts as `null`, so two documents both missing it collide. Each index also slows writes a little and uses memory.

## Decimal128

MongoDB's exact decimal number type, holding up to 34 significant digits. It's used for money because {{typescript: JavaScript numbers || python: a Python `float` || java: a Java `double`}} can't hold every decimal exactly: `0.1 + 0.2` gives `0.30000000000000004`. {{typescript: `Decimal128.fromString('19.90')` || python: `Decimal128("19.90")` || java: `Decimal128.parse("19.90")`}} builds one from a string.

## {{typescript: mongodb-memory-server || Testcontainers}}

A test library that starts a real, temporary MongoDB {{typescript: in memory, so tests don't need a database server. || in a container, so tests don't need a database server. The computer needs Docker for it.}}

## MongoDB quick reference {#mongo-reference}
### Connection and structure

| API | What it is |
|---|---|
| {{typescript: `MongoClient.connect(url)` || python: `MongoClient(url)` || java: `MongoClients.create(url)`}} | Opens the connection to the MongoDB server and returns the client. |
| {{typescript: `client.db(name?)` || python: `client[name]` || java: `client.getDatabase(name)`}} | Gets a database from the client {{typescript: (the default one from the URL if no name is given). || python: by its name. `client.get_default_database()` gets the one from the URL. || java: by its name.}} |
| {{typescript: `db.collection(name)` || python: `db[name]` || java: `db.getCollection(name)`}} | Gets a collection; it's created automatically on the first write. |
| `client.close()` | Closes the connection. |
| `ObjectId` | The 12-byte unique ID type generated for `_id` when you don't provide one. |
| `Decimal128` | An exact decimal number type (34 significant digits), used for money. |
| `_id` | The primary key every document has; always unique; you may choose its value. |

### Reading

| API | What it is |
|---|---|
| {{typescript: `findOne(filter)` || python: `find_one(filter)` || java: `find(filter).first()`}} | Returns the first document matching the filter, or {{typescript: `null` || python: `None` || java: `null`}}. |
| `find(filter)` | Returns a cursor over all matching documents ({{typescript: call `.toArray()` to get them || python: loop over it, or use `list(…)` || java: loop over it, or call `.into(new ArrayList<>())`}}). |
| {{typescript: `.sort({ field: 1 })` || python: `.sort("field", 1)` || java: `.sort(ascending("field"))`}} | Orders the results of `find` ({{typescript: 1 ascending, -1 descending || python: 1 ascending, -1 descending || java: or `descending`}}). |
| `.limit(n)` / `.skip(n)` | Returns at most n results / skips the first n results. |
| {{typescript: `projection: { field: 1 }` || python: `projection={"field": 1}` || java: `.projection(include("field"))`}} | Option that returns only the listed fields. |
| {{typescript: `countDocuments(filter)` || python: `count_documents(filter)` || java: `countDocuments(filter)`}} | Counts documents matching the filter. |
| {{typescript: `distinct(field, filter)` || python: `distinct(field, filter)` || java: `distinct(field, filter, type)`}} | Returns the unique values of a field. |
| {{typescript: `aggregate([stages])` || python: `aggregate([stages])` || java: `aggregate(List.of(stages))`}} | Runs a pipeline of steps (`$match`, `$group`, `$sort`…) to filter, group and compute results. |

### Writing

| API | What it is |
|---|---|
| {{typescript: `insertOne(doc)` || python: `insert_one(doc)` || java: `insertOne(doc)`}} | Inserts one document. |
| {{typescript: `insertMany(docs)` || python: `insert_many(docs)` || java: `insertMany(docs)`}} | Inserts several documents. |
| {{typescript: `updateOne(filter, update, options)` || python: `update_one(filter, update)` || java: `updateOne(filter, update, options)`}} | Changes the first matching document; does nothing (no error) if none match, unless `upsert`. |
| {{typescript: `updateMany(filter, update)` || python: `update_many(filter, update)` || java: `updateMany(filter, update)`}} | Changes every matching document. |
| {{typescript: `replaceOne(filter, doc)` || python: `replace_one(filter, doc)` || java: `replaceOne(filter, doc)`}} | Replaces a whole matching document with a new one (keeps `_id`). |
| {{python: `delete_one(filter)` / `delete_many(filter)` || `deleteOne(filter)` / `deleteMany(filter)`}} | Deletes the first matching document / all matching documents. |
| {{typescript: `findOneAndUpdate(filter, update, options)` || python: `find_one_and_update(filter, update)` || java: `findOneAndUpdate(filter, update, options)`}} | Updates one document and returns it (before or after, via {{typescript: `returnDocument` || python: `return_document` || java: `returnDocument`}}). |
| {{typescript: `bulkWrite(operations)` || python: `bulk_write(operations)` || java: `bulkWrite(operations)`}} | Sends many inserts, updates and deletes in one round trip. |

### Write options

| Option | What it is |
|---|---|
| {{typescript: `upsert: true` || python: `upsert=True` || java: `upsert(true)`}} | Inserts a new document if the filter matches nothing. |
| {{typescript: `session` || python: `session=session` || java: `session`, as the first argument}} | Runs the operation inside that session's transaction; without it the operation runs outside. |
| {{typescript: `returnDocument: 'after'` || python: `return_document=ReturnDocument.AFTER` || java: `returnDocument(ReturnDocument.AFTER)`}} | For {{typescript: `findOneAndUpdate` || python: `find_one_and_update` || java: `findOneAndUpdate`}}: return the document after the change (default: before). |
| {{typescript: `ordered: false` || python: `ordered=False` || java: `ordered(false)`}} | For {{typescript: `insertMany` || python: `insert_many` || java: `insertMany`}} / {{typescript: `bulkWrite` || python: `bulk_write` || java: `bulkWrite`}}: keep going after an error instead of stopping. |

### Write results

:::only typescript
| Field | What it is |
|---|---|
| `insertedId` | The `_id` of the inserted document. |
| `matchedCount` | How many existing documents matched the filter. |
| `modifiedCount` | How many matched documents actually changed. |
| `upsertedCount` | 1 if an upsert inserted a new document, else 0. |
| `upsertedId` | The `_id` of the document an upsert inserted. |
| `deletedCount` | How many documents were deleted. |
:::

:::only python
| Field | What it is |
|---|---|
| `inserted_id` | The `_id` of the inserted document. |
| `matched_count` | How many existing documents matched the filter. |
| `modified_count` | How many matched documents actually changed. |
| `upserted_id` | The `_id` of the document an upsert inserted, or `None` if it didn't insert one. |
| `deleted_count` | How many documents were deleted. |
:::

:::only java
| Method | What it is |
|---|---|
| `getInsertedId()` | The `_id` of the inserted document. |
| `getMatchedCount()` | How many existing documents matched the filter. |
| `getModifiedCount()` | How many matched documents actually changed. |
| `getUpsertedId()` | The `_id` of the document an upsert inserted, or `null` if it didn't insert one. |
| `getDeletedCount()` | How many documents were deleted. |
:::

### Query operators (used in filters)

:::only java
The helpers in `Filters` have the same names, without the `$`: `gte("count", 5)` builds `{ count: { $gte: 5 } }`.
:::

| Operator | What it is |
|---|---|
| `{ field: value }` | Matches documents where the field equals the value (types must match). |
| `$eq` / `$ne` | Equal to / not equal to. |
| `$gt` / `$gte` / `$lt` / `$lte` | Greater than / greater or equal / less than / less or equal. |
| `$in` / `$nin` | The value is / isn't in the given list. |
| `$exists` | The field is present ({{typescript: `true` || python: `True` || java: `true`}}) or missing ({{typescript: `false` || python: `False` || java: `false`}}). |
| `$and` / `$or` / `$not` | Combine or negate conditions. |
| `$regex` | Matches a string against a regular expression. |
| `$elemMatch` | An array field contains an element matching all the given conditions. |
| {{typescript: `'a.b'` || python: `"a.b"` || java: `"a.b"`}} | Dot notation reaches a field inside a nested object. |

### Update operators (used in the update argument)

:::only java
Most helpers in `Updates` have the same names, without the `$`: `inc("count", 5)` builds `{ $inc: { count: 5 } }`.
:::

| Operator | What it is |
|---|---|
| `$set` | Sets fields to the given values. |
| `$unset` | Removes fields. |
| `$inc` | Adds a number to a field (negative to subtract), atomically; starts from 0 if missing. |
| `$mul` | Multiplies a field by a number. |
| `$min` / `$max` | Sets the field only if the new value is lower / higher. |
| `$setOnInsert` | Sets fields only when an upsert inserts a new document; does nothing on an existing one. |
| `$rename` | Renames a field. |
| `$currentDate` | Sets a field to the current date. |
| `$push` | Appends a value to an array. |
| `$addToSet` | Appends a value to an array only if it isn't already there. |
| `$pull` | Removes matching values from an array. |

### Indexes

| API / option | What it is |
|---|---|
| {{typescript: `createIndex({ field: 1 })` || python: `create_index("field")` || java: `createIndex(ascending("field"))`}} | Creates an index on one collection to make lookups on that field fast; re-creating an identical one is a no-op. |
| {{typescript: `{ a: 1, b: 1 }` || python: `[("a", 1), ("b", 1)]` || java: `ascending("a", "b")`}} | A compound index on several fields together. |
| {{typescript: `unique: true` || python: `unique=True` || java: `unique(true)`}} | Rejects any write that would create a duplicate key (error E11000). |
| {{typescript: `sparse: true` || python: `sparse=True` || java: `sparse(true)`}} | Leaves documents missing the field out of the index. |
| `partialFilterExpression` | Indexes only the documents matching a filter. |
| {{typescript: `expireAfterSeconds` || python: `expireAfterSeconds` || java: `expireAfter(n, SECONDS)`}} | A TTL index: MongoDB deletes documents automatically after that many seconds past a date field. |
| {{typescript: `indexes()` || python: `list_indexes()` || java: `listIndexes()`}} | Lists a collection's indexes. |
| {{typescript: `dropIndex(name)` || python: `drop_index(name)` || java: `dropIndex(name)`}} | Deletes an index. |
| `E11000` (code 11000) | The duplicate key error thrown when a unique index is violated. |

### Transactions

| API | What it is |
|---|---|
| {{typescript: `client.startSession()` || python: `client.start_session()` || java: `client.startSession()`}} | Creates a session, the context that groups operations into a transaction. |
| {{typescript: `session.withTransaction(fn)` || python: `session.with_transaction(fn)` || java: `session.withTransaction(fn)`}} | Runs fn as a transaction: commits if it finishes, rolls back if it throws, retries on temporary errors. |
| {{typescript: `session.endSession()` || python: `session.end_session()` || java: `session.close()`}} | Releases the session; {{typescript: call it in a `finally`. || python: a `with` block does it for you. || java: `try (…)` does it for you.}} |
| {{python: `start_transaction()` / `commit_transaction()` / `abort_transaction()` || `startTransaction()` / `commitTransaction()` / `abortTransaction()`}} | The manual way to begin, save or cancel a transaction. |
| Replica set | The server setup (several copies of the data) that transactions require. |
| `WriteConflict` (code 112) | Two transactions wrote the same document; the later one fails and can be retried. |
| `TransientTransactionError` | Error label: retry the whole transaction from the start. {{typescript: `withTransaction` || python: `with_transaction` || java: `withTransaction`}} does it for you. |
| `UnknownTransactionCommitResult` | Error label: the commit's outcome is unknown; retrying the commit is safe. {{typescript: `withTransaction` || python: `with_transaction` || java: `withTransaction`}} does it for you. |
| `transactionLifetimeLimitSeconds` | Server setting, default 60: transactions running longer are aborted. |

### Replica set: write concern, read concern, read preference

| Setting | What it is |
|---|---|
| `?replicaSet=rs0` | In the connection string: connect to the replica set named `rs0`; the driver finds the primary. |
| {{typescript: `w: 1` || python: `WriteConcern(1)` || java: `WriteConcern.W1`}} | "Done" once the primary has the write. Can be rolled back in a failover. |
| {{typescript: `w: "majority"` || python: `WriteConcern("majority")` || java: `WriteConcern.MAJORITY`}} | "Done" once most servers have it. Survives a failover. Default since 5.0. |
| {{typescript: `readConcern: "local"` || python: `ReadConcern("local")` || java: `ReadConcern.LOCAL`}} | Read whatever this server has, even writes that may be rolled back. The default. |
| {{typescript: `readConcern: "majority"` || python: `ReadConcern("majority")` || java: `ReadConcern.MAJORITY`}} | Read only data most servers have. |
| {{typescript: `readConcern: "snapshot"` || python: `ReadConcern("snapshot")` || java: `ReadConcern.SNAPSHOT`}} | In a transaction: one consistent snapshot of majority-committed data. |
| {{typescript: `readPreference: "primary"` || python: `ReadPreference.PRIMARY` || java: `ReadPreference.primary()`}} | Read from the primary. The default, and required inside transactions. |
| {{typescript: `readPreference: "secondaryPreferred"` || python: `ReadPreference.SECONDARY_PREFERRED` || java: `ReadPreference.secondaryPreferred()`}} | Read from a secondary when one is available. Can return data that's behind. |
| Election | Choosing a new primary after the old one stops answering, about 10 s by default. |
| Rollback | A returning old primary removing writes the new primary never got. |
