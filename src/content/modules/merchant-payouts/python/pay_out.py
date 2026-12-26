"""Paying a merchant, from the request to the answer."""
import json
import logging
from dataclasses import asdict, dataclass

from . import config
from .account_lock import lock_account
from .bank import Bank, Instruction, sign
from .gateways import Gateway
from .payout_numbers import PayoutNumbers
from .shared_store import SharedStore
from .submit import submit

log = logging.getLogger("payouts")


@dataclass(frozen=True)
class PayoutRequest:
    merchant_id: str
    account_id: str
    amount_cents: int
    reason: str
    request_key: str    # chosen by the caller, who sends the same one again when repeating a request


@dataclass(frozen=True)
class PayoutResult:
    status: str    # "sent" or "not_sent"
    number: int | None = None
    fee_cents: int | None = None
    code: str | None = None


@dataclass(frozen=True)
class Services:
    store: SharedStore
    numbers: PayoutNumbers
    bank: Bank
    gateways: list[Gateway]


def pay_out(services: Services, request: PayoutRequest) -> PayoutResult:
    """Pays a merchant from its payout account."""
    store, numbers, account_id = services.store, services.numbers, request.account_id

    # A repeated request gets the result of the first one.
    result_key = f"payout:result:{request.merchant_id}:{request.request_key}"
    earlier = store.read(result_key)
    if earlier:
        return PayoutResult(**json.loads(earlier))

    # One payout at a time per account, across all instances.
    lock = lock_account(store, account_id)
    if lock is None:
        return PayoutResult("not_sent", code="ACCOUNT_BUSY")

    try:
        number = numbers.take(account_id)

        try:
            fee = services.bank.quote_fee(request.amount_cents)
        except Exception:
            log.warning("no fee quote for payout %s of %s, stopped", number, account_id)
            numbers.give_back(account_id, number)
            return PayoutResult("not_sent", code="NO_FEE_QUOTE")

        instruction = Instruction(account_id, number, request.amount_cents, fee, request.reason)
        signed = sign(instruction, config.SIGNING_KEY)
        answers = submit(services.gateways, signed, config.GATEWAY_TIMEOUT)
        log.info("payout %s of %s submitted: %s", number, account_id, answers)

        refusal = next((answer for answer in answers if not answer.accepted), None)
        if refusal and not any(answer.accepted for answer in answers):
            numbers.give_back(account_id, number)
            return PayoutResult("not_sent", code=refusal.code)

        result = PayoutResult("sent", number, fee)
        store.write(result_key, json.dumps(asdict(result)), config.RESULT_TTL)
        return result
    finally:
        was_ours = lock.release()
        if not was_ours:
            log.warning("the account lock had already expired: %s", account_id)
