"""Questions to the bank, and signed instructions for it."""
import hashlib
import hmac
import json
from dataclasses import asdict, dataclass

import httpx


@dataclass(frozen=True)
class Instruction:
    account_id: str
    number: int
    amount_cents: int
    fee_cents: int
    reason: str


@dataclass(frozen=True)
class SignedInstruction:
    body: str
    signature: str


def sign(instruction: Instruction, key: str) -> SignedInstruction:
    """The same instruction always gets the same signature."""
    body = json.dumps(asdict(instruction))
    return SignedInstruction(body, hmac.new(key.encode(), body.encode(), hashlib.sha256).hexdigest())


class Bank:
    """Asking changes nothing at the bank."""

    def __init__(self, url: str, timeout: float):
        self.http = httpx.Client(base_url=url)
        self.timeout = timeout

    def next_number(self, account_id: str) -> int:
        return self.ask(f"/accounts/{account_id}/next-number")["next"]

    def quote_fee(self, amount_cents: int) -> int:
        return self.ask(f"/fees?amount={amount_cents}")["fee_cents"]

    def ask(self, path: str) -> dict:
        response = self.http.get(path, timeout=self.timeout)
        response.raise_for_status()
        return response.json()
