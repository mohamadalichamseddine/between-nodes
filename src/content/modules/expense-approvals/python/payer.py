"""A background worker that pays approved expenses back to the employees.

It runs every 30 seconds, as 2 instances so that one can fail.
"""
from . import provider
from .config import settings
from .db import run_transaction


def pay_batch() -> int:
    """Pays the oldest approved expenses back and returns how many."""
    def attempt(conn):
        batch = conn.execute(
            """SELECT id, employee_id, amount_cents FROM expenses
               WHERE status = 'approved' ORDER BY decided_at LIMIT %s
               FOR UPDATE SKIP LOCKED""",
            (settings.batch_size,),
        ).fetchall()
        for expense in batch:
            provider.pay(expense["employee_id"], expense["amount_cents"], key=f"expense-{expense['id']}")
            conn.execute("UPDATE expenses SET status = 'paid', paid_at = now() WHERE id = %s", (expense["id"],))
        return len(batch)

    return run_transaction(attempt)
