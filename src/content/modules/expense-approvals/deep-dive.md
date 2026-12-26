This page explains every claim from scratch: what the code does, which lines prove it, and the backend concept behind it.

## 1. What the exercise was {#exercise}

You got the question a developer had sent to an AI assistant, the service's README and code, and **nine claims** the AI made about how the code behaves. For each claim you mark **true or false** and justify it with evidence from the code.

**What it tests:** mainly [transaction isolation](lesson:transaction-isolation) (claims 1 to 4 and 7). The other claims are about what a transaction *doesn't* cover: emails (claim 5), the replica (claim 6) and payments (claim 9). Claim 8 is about row locks.

**The skill being trained:** "it runs in a transaction" is the start of an answer, not the end. For each function, find out two things: which isolation level it uses, and whether that level is strong enough for what the function does.

| # | Claim, in short | Verdict |
|---|---|---|
| 1 | Two approvals at once can't exceed the budget | False |
| 2 | Approve and reject at once: one decision counts | True |
| 3 | Two raises at once are both added | False |
| 4 | The limit of 5 waiting expenses holds with two tabs | True |
| 5 | A rolled back transaction sends no email | False |
| 6 | The approval is visible right after the answer | False |
| 7 | The report's total matches its list | True |
| 8 | Two workers never pick the same expense, and don't wait | True |
| 9 | A failed batch pays three employees twice | False |

## 2. Background you need {#background}

### What a transaction does, and what it doesn't {#transactions}

A **transaction** groups several queries. It promises two things:

- **All or nothing:** either all its changes are saved (**commit**) or none of them (**rollback**).
- **Isolation:** other transactions that run at the same time disturb it less. How much less depends on the **isolation level**.

The first promise is always kept. The second one has levels, and most bugs in this module come from expecting more than the chosen level gives.

A transaction also ends at the border of the database. It knows nothing about an email that was sent or a payment that was made in the meantime.

### The three levels in PostgreSQL {#levels}

Imagine every query taking a photo of the data, and working with the photo.

| Level | Which photo | What PostgreSQL stops |
|---|---|---|
| **Read committed** (the default) | A new photo for every query | Nothing. An `UPDATE` waits if another transaction is changing the same row, and then continues |
| **Repeatable read** | One photo for the whole transaction, taken at its first query | A transaction that wants to change a row that somebody else has changed since the photo |
| **Serializable** | One photo, as above | The same, and also transactions whose reads and writes don't fit together in any order |

"Stops" means that PostgreSQL ends the transaction with a **serialization failure** and rolls it back. That isn't a bug. It's the database saying "please try again", and the second try works with a new photo.

**In this module:**

| Function | Level | Good enough? |
|---|---|---|
| `submit` ({ref:submit-level}) | Serializable | Yes (claim 4) |
| `approve` ({ref:approve-level}) | Repeatable read | No (claim 1) |
| `reject` ({ref:reject}) | Read committed | Yes (claim 2) |
| {{python: `raise_budget` || `raiseBudget`}} ({ref:raise-run}) | Read committed | No (claim 3) |
| `report` ({ref:report-level}) | Repeatable read | Yes (claim 7) |
| {{python: `pay_batch` || `payBatch`}} ({ref:pick-batch}) | Read committed, with row locks | Yes (claim 8) |

A stronger level isn't always better, and a weaker one isn't always wrong. It depends on what the function reads before it writes.

### Running a transaction again {#retry}

{{python: `run_transaction` || `runTransaction`}} ({ref:run-transaction}) commits the work, or runs it again after a serialization failure, up to 5 times ({ref:attempts}). Two details matter:

- **It passes the whole function** (`attempt`), so every try reads everything again. A number read *before* the transaction would stay old in every try.
- **The work can run more than once.** Everything inside it has to be harmless when it's repeated. Changes in the database are, because they were rolled back. Emails aren't (claim 5).

### Row locks: FOR UPDATE and SKIP LOCKED {#row-locks}

| SQL | What it does |
|---|---|
| `SELECT …` | Reads. It locks nothing and waits for nobody |
| `SELECT … FOR UPDATE` | Reads and locks these rows until the transaction ends. Another transaction that wants to lock or change them waits |
| `SELECT … FOR UPDATE SKIP LOCKED` | The same, but it leaves out rows that are already locked, and doesn't wait |

### The primary and the replica {#replica}

All writes go to the primary, and the replica copies them. The primary doesn't wait for the replica, so for a moment the replica shows the data as it was before. This delay is called **replication lag**.

{{python: `db.py` || typescript: `db.ts` || java: `Database.java`}} has one pool of connections to each ({ref:pools}). To know how fresh an answer is, check which of the two names a function uses.

## 3. The code, step by step {#walkthrough}

**Submitting, in {{python: `expenses.py` || typescript: `expenses.ts` || java: `Expenses.java`}}** ({ref:submit}):

| Step | Lines | What happens |
|---|---|---|
| 1. Count | {n:count-waiting} | How many expenses of this employee are waiting? |
| 2. Refuse | {n:refuse-waiting} | 5 or more: stop with an error, nothing is saved |
| 3. Save | {n:insert-expense} | Adds the expense and gets its number |
| 4. Email | {n:send-mail} | Asks the mail service to send a confirmation |

**Approving, in {{python: `decisions.py` || typescript: `decisions.ts` || java: `Decisions.java`}}** ({ref:approve}):

| Step | Lines | What happens |
|---|---|---|
| 1. Still waiting? | {n:read-expense}, {n:check-waiting} | Reads the expense, and stops if it's already decided |
| 2. The limit | {n:read-limit} | Reads the team's budget |
| 3. The total | {n:sum-spent} | Adds up what the team has already spent |
| 4. Enough left? | {n:check-budget} | Stops if the new expense doesn't fit |
| 5. Approve | {n:mark-approved} | Changes the status of **this one expense** |

**Paying, in {{python: `payer.py` || typescript: `payer.ts` || java: `Payer.java`}}:**

| Step | Lines | What happens |
|---|---|---|
| 1. Pick | {n:pick-batch} | Locks up to 10 approved expenses that no other worker has locked |
| 2. Pay and mark | {n:pay-loop} | For each one: calls the provider, then sets the status to `paid` |
| 3. Commit | {ref:commit-here} | All 10 changes are saved together |

**Notice the pattern in `submit` and `approve`.** Both check a rule over **several** rows and then write **one** row. Functions like this are where isolation levels matter most.

## 4. The nine claims {#claims}

### Claim 1: two approvals at once stay within the budget {#claim-1}

**Verdict: False.**

**Evidence:**
- The transaction works with one photo of the data ({ref:approve-level}). An approval that is committed after the photo isn't in it.
- The total is calculated from that photo ({ref:sum-spent}).
- The only row it writes is its own expense ({ref:mark-approved}). The other approval writes a different row, so PostgreSQL sees no conflict.

**Timeline** (budget 1,000, nothing spent, two expenses of 800):

```text
TIME    ANN APPROVES EXPENSE 7        BEN APPROVES EXPENSE 8
0 ms    spent so far: 0               spent so far: 0
2 ms    0 + 800 ≤ 1,000: fits         0 + 800 ≤ 1,000: fits
4 ms    expense 7 = approved          expense 8 = approved
6 ms    commit ✓                      commit ✓
        → the team has spent 1,600
```

This isn't rare. In a test with 30 pairs of approvals started together, 27 went over the budget.

:::box warn The trap
The comment in the code ({ref:approve-note}) says that the numbers can't change while we decide. That's true for the photo. But the decision is about the real budget, not about the photo. **A stable view isn't the same as a current one.**
:::

**The name for it: write skew.** Two transactions check the same rule, write different rows, and break the rule together. The recipe is always the same: a rule over several rows, a check, and writes that don't touch each other.

**The fix** is one word: {{python: `IsolationLevel.SERIALIZABLE` || typescript: `'SERIALIZABLE'` || java: `Isolation.SERIALIZABLE`}}. PostgreSQL then notices that each transaction read what the other one changed, stops one of them, and {{python: `run_transaction` || `runTransaction`}} runs it again. The second run sees 800 spent and refuses.

**A fix that looks right and isn't:** lock the team's budget row with `SELECT limit_cents … FOR UPDATE` and stay at repeatable read. Now the two approvals do take turns. But Ben's photo was taken before he started waiting, so after the wait he still sees 0 spent. In a test, 60 of 60 pairs went over the budget. The lock works only at the **read committed** level, where the next query takes a new photo: then 0 of 60 did.

**The question that finds it:** "What does this decision depend on, and could somebody else change it without touching the row I write?"

**Concept:** [isolation: write skew](lesson:transaction-isolation#isolation-anomalies).

### Claim 2: approve and reject at the same moment {#claim-2}

**Verdict: True.**

**Evidence:**
- Both change the same row, and PostgreSQL lets only one transaction at a time change a row. The other one waits.
- `reject` checks inside the `UPDATE` ({ref:reject-condition}). After waiting, PostgreSQL checks the condition again on the new version of the row.
- `approve` is stopped if the row has changed since its photo, and then runs again ({ref:retry}).

**The two orders:**

| First to finish | What happens to the other one |
|---|---|
| Approve | `reject` waited, the status is now `approved`, 0 rows changed → "already decided" ({ref:reject-refuse}) |
| Reject | `approve` waited, gets a serialization failure, runs again, reads `rejected` → "already decided" ({ref:check-waiting}) |

**Compare it with claim 1.** The same function and the same level, but this time both transactions write the **same row**. That's the one conflict repeatable read can see.

**The question that finds it:** "Do the two transactions write the same row, or different ones?"

**Concept:** [atomicity: put the check into the write](lesson:atomicity#atomicity-tools).

### Claim 3: two raises at the same moment {#claim-3}

**Verdict: False.** One of them is lost.

**Evidence:**
- No level is passed ({ref:raise-run}), so it's the default, read committed ({ref:default-level}).
- The `SELECT` locks nothing ({ref:raise-read}).
- The new limit is calculated in {{python: Python || typescript: TypeScript || java: Java}} ({ref:raise-add}) and written as a finished number ({ref:raise-write}).

**Timeline** (the limit is 1,000):

```text
TIME    ANN RAISES BY 500             BEN RAISES BY 300
0 ms    reads 1,000                   reads 1,000
2 ms    writes 1,500                  wants to write 1,300, waits
4 ms    commit                        (the row is free)
5 ms                                  writes 1,300
6 ms                                  commit
        → the limit is 1,300, and the history shows +500 and +300
```

Ann's request even answered "the new limit is 1,500".

:::box warn The trap
"All in one transaction" sounds like "nobody can get in between". A transaction doesn't keep others out. And the code that runs a transaction again never starts here, because at this level PostgreSQL doesn't report anything.
:::

**The fix** is to let the database add the numbers. An `UPDATE` always works with the newest version of the row:

:::only python
```python
new_limit = conn.execute(
    "UPDATE budgets SET limit_cents = limit_cents + %s WHERE team_id = %s RETURNING limit_cents",
    (extra_cents, team_id),
).fetchone()["limit_cents"]
```
:::

:::only typescript
```typescript
const { rows: [budget] } = await tx.query(
  'UPDATE budgets SET limit_cents = limit_cents + $1 WHERE team_id = $2 RETURNING limit_cents',
  [extraCents, teamId],
);
const newLimit = budget.limit_cents;
```
:::

:::only java
```java
long newLimit = tx.sql("""
        UPDATE budgets SET limit_cents = limit_cents + ?
        WHERE team_id = ? RETURNING limit_cents""")
        .params(extraCents, teamId).query(Long.class).single();
```
:::

Repeatable read would work too: Ben would be stopped and run again with 1,500. In tests, no raise was lost with either fix, and without them one was lost in 40 of 40 pairs.

**The question that finds it:** "Is the new value calculated from an old one, and who could have changed it in between?"

**Concept:** [atomicity: the lost update](lesson:atomicity#check-then-act).

### Claim 4: five waiting expenses, two browser tabs {#claim-4}

**Verdict: True.** The limit holds.

**Evidence:**
- `submit` runs at the serializable level ({ref:submit-level}).
- Each transaction counts the employee's waiting expenses ({ref:count-waiting}) and then adds one ({ref:insert-expense}). So each one changes what the other one has read.
- PostgreSQL stops one of them, and the second run counts 5 ({ref:refuse-waiting}).

**Timeline:**

```text
TIME    TAB 1                         TAB 2
0 ms    counts 4                      counts 4
2 ms    adds expense 79               adds expense 80
4 ms    commit ✓
5 ms                                  commit ✗ serialization failure
9 ms                                  runs again: counts 5, refuses
```

**Why locking the rows wouldn't help here.** The row that breaks the rule is the *new* one. It doesn't exist yet when the other tab counts, so there is nothing to lock. A new row that would have matched somebody's search is called a **phantom**.

**The question that finds it:** "What would each one have read if they had run one after the other?" If the answer changes the result, you need serializable, or one row that both have to write.

**Concept:** [isolation: how serializable works](lesson:transaction-isolation#isolation-tools).

### Claim 5: no expense, no email {#claim-5}

**Verdict: False.** The email is already gone.

**Evidence:**
- {{python: `mail.send` || typescript: `sendMail` || java: `Mail.send`}} runs inside `attempt` ({ref:send-mail}) and makes a request to another service ({ref:mail-post}).
- The transaction can still fail afterwards, even at the commit ({ref:commit-here}). In claim 4, that's exactly where tab 2 was stopped.
- When the work runs again, the email is sent again.

**What the employee sees:**

| The second run | Expenses saved by this request | Emails |
|---|---|---|
| refuses (claim 4) | None | One, about an expense that doesn't exist |
| succeeds | One | Two, with two different numbers |

:::box warn The trap
"Everything in the transaction is undone" is true for the database, and only for it. A request to another system can't be taken back.
:::

**It also works the other way round:** if the mail service is down, {{python: `mail.send` || typescript: `sendMail` || java: `Mail.send`}} raises an error, and the expense isn't saved. A small extra has become more important than the main thing.

**The fix:** send the email after {{python: `run_transaction` || `runTransaction`}} has returned. A crash right in between would lose the email, though. If that matters, save the email as a row in the same transaction, and let a worker send it. This is called an **outbox**.

**The question that finds it:** "What happens if everything up to this line runs twice, or is undone?"

**Concept:** [isolation: retries are part of the design](lesson:transaction-isolation#isolation-tools).

### Claim 6: visible right after the answer {#claim-6}

**Verdict: False.**

**Evidence:**
- The approval is committed on the primary ({ref:commit-here}).
- The page is read with `find`, and `find` uses the replica ({ref:find-replica}).
- Nothing waits until the replica has caught up.

**Timeline:**

```text
TIME      PRIMARY                     REPLICA
0 ms      expense 7 = approved
          commit, answer to Ann
20 ms                                 Ann's page reads: submitted
35 ms                                 receives the change
```

:::box warn The trap
The claim starts with a true sentence: the approval **is** committed. Being committed means that it won't be lost. It doesn't mean that every server already shows it.
:::

**The fix:** read from the primary where people check what they've just done. For lists and reports, the replica is fine. This promise is called **reading your own writes**.

**The question that finds it:** "Which server answers this read?"

**Concept:** [MongoDB: primary, copies and delays](lesson:mongodb#mongo-replica) (the idea is the same in PostgreSQL).

### Claim 7: the total matches the list {#claim-7}

**Verdict: True.**

**Evidence:**
- The level is set to repeatable read before the first query ({ref:report-level}).
- Both queries use the same photo ({ref:report-total}, {ref:report-lines}).

**What would happen at the default level:** the first query says 100. An expense of 700 is approved. The second query lists both. In a test with this timing, the total was 100 and the list added up to 800.

**Why the same level is right here and wrong in claim 1.** The report only reads. If its photo is a second old, it's a correct report from a second ago. `approve` uses the photo to decide about the present.

**"But it reads from the replica."** That makes the report a little older. It doesn't mix two moments, because the replica also shows only complete, committed transactions.

**The question that finds it:** "Do these queries have to belong to the same moment?"

### Claim 8: two workers at the same moment {#claim-8}

**Verdict: True.**

**Evidence:** both halves are in one query ({ref:pick-batch}).
- `FOR UPDATE`: the picked rows stay locked until the transaction ends.
- `SKIP LOCKED` ({ref:skip-locked}): locked rows are left out.

**Example** with 12 approved expenses:

| | Worker 1 | Worker 2 |
|---|---|---|
| With both | Picks 10 | Picks the other 2 at once |
| Only `FOR UPDATE` | Picks 10 | Waits until all 10 payments are done |
| Neither | Picks 10 | Picks the same 10 |

**What if worker 1 finishes just before worker 2 reaches a row?** The row is free again, but its status is now `paid`. At the read committed level, PostgreSQL checks the condition again on the newest version of the row, and leaves it out.

**The question that finds it:** "What does the second worker see while the first one is still working?"

### Claim 9: a failed batch pays twice {#claim-9}

**Verdict: False.** The payments are *sent* twice and *made* once.

**Evidence:**
- One error in the loop ({ref:pay-loop}) ends the whole transaction, and all changes of status are rolled back. This part of the claim is right.
- The key is made from the expense's number ({ref:pay-call}), so it doesn't change between runs. It's sent with the payment ({ref:send-key}).
- The provider remembers the key and doesn't pay again (README).

**Timeline:**

```text
RUN 1   pays 1, 2 and 3               the provider pays them
        payment 4: no answer          the provider may have paid it
        rollback: 1 to 10 are "approved" again
RUN 2   sends 1, 2 and 3 again        known keys: no second payment
        sends 4 again                 known, or paid now. Once, either way
        pays 5 to 10, commits: all 10 are "paid"
```

:::box warn The trap
Three true sentences in a row make the fourth one easy to believe. Check the last step on its own.
:::

**Why the key must come from the data.** `expense-7` is the same in every attempt. A random key made inside the loop would be new each time, and the provider would treat every attempt as a new payment.

**The question that finds it:** "How does the other side recognize that it has seen this request before?"

**Concept:** [idempotency keys](lesson:idempotency-and-retries#idempotency-tools), and [a timeout is an unknown outcome](lesson:timeouts#timeouts-idea).

### Also worth noticing {#extras}

- **One bad payment blocks everything behind it.** If the provider always refuses one expense, for example because the bank account was closed, the whole batch is rolled back every time. The oldest expenses are always picked first, so the same batch fails again every 30 seconds. Commit each expense on its own, and set aside the ones that keep failing.
- **The transaction stays open during the payments.** With 10 payments of up to 10 seconds each ({ref:batch-size}, {ref:provider-timeout}), it can hold its locks and a database connection for more than a minute.
- **Submitting has no idempotency key.** If the answer to `POST /teams/3/expenses` gets lost and the employee submits again, the expense is saved twice.

## 5. Traps {#traps}

| What sounds right | Why it isn't |
|---|---|
| "The numbers can't change while we decide" | They can't change in our photo. In the database they can |
| "It's all in one transaction, so nobody gets in between" | A transaction doesn't keep others out |
| "`FOR UPDATE` on the budget fixes it" | At repeatable read, the total still comes from the old photo |
| "There's code that runs it again, so conflicts are handled" | Only conflicts that PostgreSQL reports. A lost update at read committed isn't reported |
| "Rolled back means it never happened" | Emails and payments did happen |
| "It's committed, so everyone sees it" | The replica needs a moment |
| "Read committed is the weakest level, so `reject` is unsafe" | Its check is part of the `UPDATE`, so the level doesn't matter |
| "It's sent twice, so it's paid twice" | The key makes the second request harmless |

## 6. The concepts this exercise trains {#concepts}

**[Transaction isolation](lesson:transaction-isolation), from this angle:** ask what the two transactions have in common.

| The two transactions… | Problem | Weakest level that's enough |
|---|---|---|
| change the same row, with the check inside the `UPDATE` (`reject`) | None | Read committed |
| read a value, calculate, write it back ({{python: `raise_budget` || `raiseBudget`}}) | Lost update | Repeatable read, or let the database calculate |
| read several rows for a report (`report`) | Two moments get mixed | Repeatable read |
| check a rule over several rows, write different rows (`approve`, `submit`) | Write skew | Serializable |

**[Atomicity](lesson:atomicity), from this angle:** `reject` and {{python: `raise_budget` || `raiseBudget`}} do almost the same thing. One puts its logic into the `UPDATE`, the other reads first. The first one is correct at every level.

**Replication, from this angle:** the approval is safe on the primary and not yet visible on the replica. "Saved" and "visible everywhere" are two different promises.

**[Idempotency](lesson:idempotency-and-retries), from this angle:** two things here run more than once, `submit` after a conflict and {{python: `pay_batch` || `payBatch`}} after an error. The payment carries a key, so repeating it is harmless. The email doesn't, so it isn't.

## 7. A model answer {#model-answer}

| # | Verdict | Justification |
|---|---|---|
| 1 | False | At repeatable read, each transaction adds up its own snapshot ({ref:sum-spent}) and updates a different row ({ref:mark-approved}), so PostgreSQL sees no conflict. Both pass the check: write skew |
| 2 | True | Both write the same row. `reject` checks the status inside the `UPDATE` ({ref:reject-condition}). `approve` gets a serialization failure, runs again ({ref:retry}) and sees the new status |
| 3 | False | Read committed ({ref:default-level}), a `SELECT` without a lock ({ref:raise-read}), and a fixed number written back ({ref:raise-write}). The second raise overwrites the first, without an error |
| 4 | True | Serializable ({ref:submit-level}) notices that each transaction counted what the other one changed. One is stopped, runs again, counts 5 and is refused ({ref:refuse-waiting}) |
| 5 | False | The email is a request to another service ({ref:mail-post}). A rollback can't take it back, and the transaction can still fail at the commit |
| 6 | False | The approval is on the primary, but the page reads from the replica ({ref:find-replica}), which may be behind |
| 7 | True | Both queries run in one repeatable read transaction ({ref:report-level}) and see the same moment |
| 8 | True | `FOR UPDATE` locks the picked rows, and `SKIP LOCKED` makes the other worker leave them out instead of waiting ({ref:pick-batch}) |
| 9 | False | The payments are sent again, but with the same key ({ref:pay-call}), and the provider doesn't pay twice for one key |
