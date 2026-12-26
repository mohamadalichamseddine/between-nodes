"""Raising a team's budget, and the monthly report."""
from psycopg import IsolationLevel

from .db import replica, run_transaction


def raise_budget(team_id: int, extra_cents: int, manager_id: int) -> int:
    """Adds to the budget, writes the raise into the history, and returns the new limit."""
    def attempt(conn):
        limit = conn.execute(
            "SELECT limit_cents FROM budgets WHERE team_id = %s", (team_id,)
        ).fetchone()["limit_cents"]
        new_limit = limit + extra_cents
        conn.execute("UPDATE budgets SET limit_cents = %s WHERE team_id = %s", (new_limit, team_id))
        conn.execute(
            "INSERT INTO budget_raises (team_id, extra_cents, manager_id) VALUES (%s, %s, %s)",
            (team_id, extra_cents, manager_id),
        )
        return new_limit

    return run_transaction(attempt)


def report(team_id: int) -> dict:
    """What a team has spent: the total, and every expense in it."""
    with replica.connection() as conn:
        conn.isolation_level = IsolationLevel.REPEATABLE_READ
        total = conn.execute(
            """SELECT coalesce(sum(amount_cents), 0) AS total FROM expenses
               WHERE team_id = %s AND status IN ('approved', 'paid')""",
            (team_id,),
        ).fetchone()["total"]
        lines = conn.execute(
            """SELECT id, employee_id, amount_cents, description FROM expenses
               WHERE team_id = %s AND status IN ('approved', 'paid') ORDER BY id""",
            (team_id,),
        ).fetchall()
        return {"total_cents": total, "expenses": lines}
