"""The connections to PostgreSQL, and one way to run a transaction."""
import random
import time

from psycopg import IsolationLevel
from psycopg.errors import SerializationFailure
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import settings

rows_as_dicts = {"row_factory": dict_row}
primary = ConnectionPool(settings.primary_url, kwargs=rows_as_dicts, open=True)    # takes all writes
replica = ConnectionPool(settings.replica_url, kwargs=rows_as_dicts, open=True)    # a read-only copy

ATTEMPTS = 5


def run_transaction(work, isolation=IsolationLevel.READ_COMMITTED):
    """Runs work(conn) in one transaction and commits it.

    When PostgreSQL stops the transaction because of a conflict with another one,
    everything is rolled back and work runs again from the start.
    """
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with primary.connection() as conn:    # commits at the end, or rolls back on an error
                conn.isolation_level = isolation
                return work(conn)
        except SerializationFailure:
            if attempt == ATTEMPTS:
                raise
            time.sleep(random.uniform(0, 0.05 * attempt))
