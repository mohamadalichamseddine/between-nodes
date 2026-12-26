"""Confirming an order: step 2 of a booking.

The payment provider calls our webhook once the customer has paid.
We then turn the hold into an order and mark its seats as sold.
"""
import uuid
from datetime import datetime, timezone

from .db import client, holds, orders, seats


class HoldNotActive(Exception):
    pass


def confirm_order(hold_id: str, payment_id: str) -> dict:
    # Validate first, so the transaction stays short.
    hold = holds.find_one({"_id": hold_id})
    if hold is None or hold["status"] != "active":
        raise HoldNotActive(hold_id)
    if hold["expires_at"].replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        raise HoldNotActive(hold_id)

    order_id = str(uuid.uuid4())

    def attempt(session):
        orders.insert_one(
            {"_id": order_id, "event_id": hold["event_id"], "customer_id": hold["customer_id"],
             "seat_ids": hold["seat_ids"], "payment_id": payment_id, "status": "paid"},
            session=session,
        )
        seats.update_many(
            {"_id": {"$in": hold["seat_ids"]}},
            {"$set": {"status": "sold", "order_id": order_id}},
            session=session,
        )
        holds.update_one({"_id": hold_id}, {"$set": {"status": "converted"}}, session=session)
        return {"order_id": order_id}

    with client.start_session() as session:
        return session.with_transaction(attempt)
