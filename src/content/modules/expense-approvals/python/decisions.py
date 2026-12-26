"""A manager's decision: approve or reject."""
from psycopg import IsolationLevel

from .db import run_transaction


class NotWaiting(Exception):
    """The expense doesn't exist, or somebody has already decided."""


class OverBudget(Exception):
    pass


def approve(expense_id: int, manager_id: int) -> None:
    def attempt(conn):
        expense = conn.execute(
            "SELECT team_id, amount_cents, status FROM expenses WHERE id = %s", (expense_id,)
        ).fetchone()
        if expense is None or expense["status"] != "submitted":
            raise NotWaiting(expense_id)

        limit = conn.execute(
            "SELECT limit_cents FROM budgets WHERE team_id = %s", (expense["team_id"],)
        ).fetchone()["limit_cents"]
        spent = conn.execute(
            """SELECT coalesce(sum(amount_cents), 0) AS total FROM expenses
               WHERE team_id = %s AND status IN ('approved', 'paid')""",
            (expense["team_id"],),
        ).fetchone()["total"]
        if spent + expense["amount_cents"] > limit:
            raise OverBudget(expense_id)

        conn.execute(
            "UPDATE expenses SET status = 'approved', decided_by = %s, decided_at = now() WHERE id = %s",
            (manager_id, expense_id),
        )

    # Repeatable read: the numbers we decide on can't change while we decide.
    run_transaction(attempt, IsolationLevel.REPEATABLE_READ)


def reject(expense_id: int, manager_id: int) -> None:
    def attempt(conn):
        changed = conn.execute(
            """UPDATE expenses SET status = 'rejected', decided_by = %s, decided_at = now()
               WHERE id = %s AND status = 'submitted'""",
            (manager_id, expense_id),
        ).rowcount
        if changed == 0:
            raise NotWaiting(expense_id)

    run_transaction(attempt)
