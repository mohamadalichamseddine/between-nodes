"""Holding seats: step 1 of a booking. The customer then has 10 minutes to pay."""
import threading
import uuid
from datetime import datetime, timedelta, timezone

from .config import settings
from .db import client, events, holds, seats


class SeatUnavailable(Exception):
    pass


class TicketLimitReached(Exception):
    pass


# Makes sure two requests can't hold seats at the same moment.
_hold_lock = threading.Lock()


def hold_seats(event_id: str, customer_id: str, seat_ids: list[str]) -> dict:
    hold_id = str(uuid.uuid4())
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.hold_minutes)

    def attempt(session):
        # Runs inside the transaction. with_transaction may run it more than once.
        event = events.find_one({"_id": event_id}, session=session)
        limit = event.get("max_tickets_per_customer", settings.default_max_tickets_per_customer)

        # Rule 1: at most `limit` tickets per customer per event (held or bought).
        mine = holds.find(
            {"event_id": event_id, "customer_id": customer_id,
             "status": {"$in": ["active", "converted"]}},
            session=session,
        )
        already = sum(len(h["seat_ids"]) for h in mine)
        if already + len(seat_ids) > limit:
            raise TicketLimitReached(f"{already} already held or bought, limit is {limit}")

        # Rule 2: every requested seat must be free.
        found = list(seats.find({"_id": {"$in": seat_ids}}, session=session))
        if len(found) != len(seat_ids) or any(s["status"] != "available" for s in found):
            raise SeatUnavailable()

        seats.update_many(
            {"_id": {"$in": seat_ids}},
            {"$set": {"status": "held", "hold_id": hold_id, "held_until": expires_at}},
            session=session,
        )
        holds.insert_one(
            {"_id": hold_id, "event_id": event_id, "customer_id": customer_id,
             "seat_ids": seat_ids, "status": "active", "expires_at": expires_at},
            session=session,
        )
        return {"hold_id": hold_id, "expires_at": expires_at.isoformat()}

    with _hold_lock:
        with client.start_session() as session:
            return session.with_transaction(attempt)
