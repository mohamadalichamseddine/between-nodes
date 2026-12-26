"""The web endpoint of payouts-service (FastAPI)."""
from fastapi import FastAPI, Header, Response
from pydantic import BaseModel, Field
from redis import Redis

from . import config
from .bank import Bank
from .gateways import Gateway
from .pay_out import PayoutRequest, Services, pay_out
from .payout_numbers import PayoutNumbers
from .shared_store import SharedStore

store = SharedStore(Redis.from_url(config.REDIS_URL, decode_responses=True))
bank = Bank(config.BANK_URL, config.BANK_TIMEOUT)
services = Services(store, PayoutNumbers(store, bank), bank, [Gateway(url) for url in config.GATEWAY_URLS])
app = FastAPI()


class Body(BaseModel):
    merchant_id: str = Field(min_length=1)
    account_id: str = Field(min_length=1)
    amount_cents: int = Field(gt=0)
    reason: str = Field(max_length=140)


@app.post("/payouts")
def create_payout(body: Body, response: Response, idempotency_key: str = Header(min_length=1)):
    result = pay_out(services, PayoutRequest(**body.model_dump(), request_key=idempotency_key))
    response.status_code = 201 if result.status == "sent" else 409
    return result
