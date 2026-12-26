"""HTTP routes of booking-service (FastAPI).

Runs as 32 instances behind the API gateway. Each instance handles up to
40 requests at once, on a pool of threads.
"""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .confirm import HoldNotActive, confirm_order
from .holds import SeatUnavailable, TicketLimitReached, hold_seats

app = FastAPI()


class HoldRequest(BaseModel):
    customer_id: str
    seat_ids: list[str]


class PaymentWebhook(BaseModel):
    hold_id: str
    payment_id: str


@app.post("/events/{event_id}/holds")
def create_hold(event_id: str, body: HoldRequest):
    try:
        return hold_seats(event_id, body.customer_id, body.seat_ids)
    except SeatUnavailable:
        raise HTTPException(409, "one or more seats are not available")
    except TicketLimitReached as e:
        raise HTTPException(409, str(e))


@app.post("/payments/webhook")
def payment_succeeded(body: PaymentWebhook):
    try:
        return confirm_order(body.hold_id, body.payment_id)
    except HoldNotActive:
        raise HTTPException(409, "hold expired or already used")
