"""Submitting an expense, and looking one up."""
from psycopg import IsolationLevel

from . import mail
from .config import settings
from .db import replica, run_transaction


class TooManyWaiting(Exception):
    pass


def submit(team_id: int, employee_id: int, amount_cents: int, description: str) -> int:
    def attempt(conn):
        waiting = conn.execute(
            "SELECT count(*) AS n FROM expenses WHERE employee_id = %s AND status = 'submitted'",
            (employee_id,),
        ).fetchone()["n"]
        if waiting >= settings.max_waiting:
            raise TooManyWaiting(employee_id)

        expense_id = conn.execute(
            """INSERT INTO expenses (team_id, employee_id, amount_cents, description, status)
               VALUES (%s, %s, %s, %s, 'submitted') RETURNING id""",
            (team_id, employee_id, amount_cents, description),
        ).fetchone()["id"]
        mail.send(employee_id, f"We received your expense {expense_id}: {description}")
        return expense_id

    return run_transaction(attempt, IsolationLevel.SERIALIZABLE)


def find(expense_id: int) -> dict | None:
    """Reads one expense. The replica answers, to keep load off the primary."""
    with replica.connection() as conn:
        return conn.execute("SELECT * FROM expenses WHERE id = %s", (expense_id,)).fetchone()
