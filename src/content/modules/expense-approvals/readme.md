A teaching codebase written for this site. Some parts are correct, to show good patterns; some contain mistakes on purpose.

**What it does.** Employees pay for taxis, hotels and tools themselves and want the money back. expense-service collects these **expenses**. A manager approves or rejects each one, and the company pays the approved ones back. Every team has a yearly budget.

**The system:**

```text
        employees and managers
                  │ HTTPS
                  ▼
  ┌──────────────────────────────────┐
  │ API gateway: checks the login    │
  └───────────────┬──────────────────┘
                  ▼
  ┌──────────────────────────────────┐   ┌──────────────┐
  │ expense-service: 6 instances     ├──►│ mail service │
  ├──────────────────────────────────┤   └──────────────┘
  │ payer worker: 2 instances,       │   ┌──────────────┐
  │ every 30 s                       ├──►│ payment      │
  └──────┬────────────────────┬──────┘   │ provider     │
         │ writes, and        │ some     └──────────────┘
         │ most reads         │ reads
         ▼                    ▼
  ┌──────────────┐     ┌──────────────┐
  │ PostgreSQL   │     │ PostgreSQL   │
  │ pg-1:        ├────►│ pg-2:        │
  │ primary      │copy │ replica      │
  └──────────────┘     └──────────────┘
```

An **instance** is one running copy of the service, with its own memory. Two requests that arrive at the same moment usually land on different instances.

The **primary** is the PostgreSQL server that takes all writes. The **replica** is a second server that copies every committed change from it, usually within a few milliseconds, sometimes later. It only answers reads.

**What must always be true:**

1. The approved expenses of a team never add up to more than its budget.
2. Each expense is decided once: approved or rejected.
3. An employee has at most 5 expenses waiting for a decision.
4. Each approved expense is paid back exactly once.
5. In the report, the total matches the list below it.

**The data**, three PostgreSQL tables:

| Table | One row is | Important columns |
|---|---|---|
| `budgets` | A team's budget for this year | `limit_cents` |
| `budget_raises` | One raise of a budget, kept as history | `extra_cents`, `manager_id` |
| `expenses` | One expense | `amount_cents`, `status`: `submitted` → `approved` → `paid`, or `submitted` → `rejected` |

A team's spending isn't stored anywhere. It's the sum of its `approved` and `paid` expenses.

**The payment provider** accepts an `Idempotency-Key` with every payment: a text that identifies this one payment. It remembers each key for 30 days. If a second request arrives with the same key, it doesn't pay again. It waits until the first one is done and sends back the same answer.

**Isolation levels in this code.** A transaction groups several queries. The isolation level decides what it sees of other transactions that run at the same time. PostgreSQL has three, from the weakest to the strongest:

| Level | In PostgreSQL |
|---|---|
| {{typescript: `READ COMMITTED` || `READ_COMMITTED`}} | The default. Every query sees what was committed before that query started |
| {{typescript: `REPEATABLE READ` || `REPEATABLE_READ`}} | All queries see the same moment: the start of the first query |
| `SERIALIZABLE` | The result must be the same as if the transactions had run one after another |

At the two stronger levels, PostgreSQL can stop a transaction with a **serialization failure**. The application is expected to run it again.

**The files:**

:::only python
| File | What it does |
|---|---|
| `api.py` | The web endpoints |
| `expenses.py` | Submitting an expense, and looking one up |
| `decisions.py` | Approving and rejecting |
| `budgets.py` | Raising a budget, and the report |
| `payer.py` | The worker that pays approved expenses back |
| `provider.py`, `mail.py` | The calls to the payment provider and to the mail service |
| `db.py` | The database connections, and `run_transaction` |
| `config.py` | Settings |

**Python you'll meet in this code:**

- **psycopg** is the PostgreSQL library. `conn.execute(sql, values)` runs a query. It puts the values where the SQL says `%s`. `.fetchone()` returns one row and `.fetchall()` all of them.
- **`with primary.connection() as conn:`** borrows a connection from a pool. When the block ends normally, the transaction is committed. When it ends with an error, it's rolled back.
- **`def attempt(conn):` inside another function** can use the outer function's variables. `run_transaction(attempt)` passes the function itself, so that `run_transaction` can call it, and call it **again** if needed.
- **`.rowcount`** is how many rows an `UPDATE` changed.
- **httpx** sends HTTP requests. With `timeout=10`, it raises an error if no answer arrives for 10 seconds.
:::

:::only typescript
| File | What it does |
|---|---|
| `api.ts` | The web endpoints |
| `expenses.ts` | Submitting an expense, and looking one up |
| `decisions.ts` | Approving and rejecting |
| `budgets.ts` | Raising a budget, and the report |
| `payer.ts` | The worker that pays approved expenses back |
| `provider.ts`, `mail.ts` | The calls to the payment provider and to the mail service |
| `db.ts` | The database connections, `transaction` and `runTransaction` |
| `config.ts` | Settings |

**TypeScript you'll meet in this code:**

- **pg** is the PostgreSQL library. `tx.query(sql, values)` runs a query. It puts the first value where the SQL says `$1`, the second one at `$2`, and so on.
- **`const { rows: [expense] } = await tx.query(…)`** takes the first row of the result and calls it `expense`. When there is no row, `expense` is `undefined`.
- **`transaction(server, level, work)`** borrows a connection from a pool and calls `work` with it. When `work` ends normally, the transaction is committed. When it throws an error, it's rolled back.
- **`const attempt = async (tx) => { … }` inside another function** can use the outer function's variables. `runTransaction(attempt)` passes the function itself, so that `runTransaction` can call it, and call it **again** if needed.
- **`rowCount`** is how many rows an `UPDATE` changed.
- **`fetch`** sends HTTP requests. With `signal: AbortSignal.timeout(10_000)`, it throws an error if no answer arrives for 10 seconds.
:::

:::only java
| File | What it does |
|---|---|
| `ExpenseApplication.java`, `ExpenseController.java` | Starting an instance, and the web endpoints |
| `Expenses.java` | Submitting an expense, and looking one up |
| `Decisions.java` | Approving and rejecting |
| `Budgets.java` | Raising a budget, and the report |
| `Payer.java` | The worker that pays approved expenses back |
| `PaymentProvider.java`, `Mail.java`, `Http.java` | The calls to the payment provider and to the mail service |
| `Database.java` | The database connections, `transaction` and `runTransaction` |
| `Config.java` | Settings |

**Java you'll meet in this code:**

- **`JdbcClient`** is Spring's way to run SQL. `tx.sql(…).param(value)` puts the value where the SQL says `?`. `.query(Long.class).single()` returns one number, `.query(Expense.class)` turns a row into a record, and `.update()` returns how many rows were changed.
- **`transaction(server, level, work)`** borrows a connection from a pool and calls `work` with it. When `work` ends normally, the transaction is committed. When it throws an exception, it's rolled back.
- **`Function<JdbcClient, Long> attempt = tx -> { … }`** is a function in a variable. It can use the variables around it. `runTransaction(attempt)` passes the function itself, so that `runTransaction` can call it, and call it **again** if needed.
- **`ConcurrencyFailureException`** is what Spring throws when PostgreSQL reports a serialization failure.
- **`RestClient`** sends HTTP requests. With a timeout of 10 seconds, it throws an exception if no answer arrives in that time.
:::
