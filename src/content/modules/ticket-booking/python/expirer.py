"""A background worker that frees the seats of holds nobody paid for in time.

It runs every 30 seconds, as 2 instances so that one can fail.
"""
from datetime import datetime, timezone

from .db import client, holds, seats


def release_expired_holds() -> int:
    now = datetime.now(timezone.utc)
    released = 0
    for hold in holds.find({"status": "active", "expires_at": {"$lt": now}}):

        def attempt(session, hold=hold):
            done = holds.update_one(
                {"_id": hold["_id"], "status": "active"},      # still active? (the other expirer may have done it)
                {"$set": {"status": "expired"}},
                session=session,
            )
            if done.modified_count == 0:
                return 0
            seats.update_many(
                {"hold_id": hold["_id"], "status": "held"},     # only seats this hold still has
                {"$set": {"status": "available", "hold_id": None, "held_until": None}},
                session=session,
            )
            return 1

        with client.start_session() as session:
            released += session.with_transaction(attempt)
    return released
