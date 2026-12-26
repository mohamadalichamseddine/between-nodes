"""The bank's entrances. They all lead to the same accounts."""
from urllib.parse import urlparse

import httpx

from .bank import SignedInstruction


class GatewayError(Exception):
    """A refusal, with the bank's code, such as INSUFFICIENT_FUNDS."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class Gateway:
    def __init__(self, url: str):
        self.name = urlparse(url).netloc
        self.http = httpx.Client(base_url=url)

    def send(self, instruction: SignedInstruction) -> str:
        """Sends a payout to the bank and returns the bank's reference for it."""
        response = self.http.post(
            "/instructions",
            content=instruction.body,
            headers={"Content-Type": "application/json", "X-Signature": instruction.signature},
            timeout=None,    # submit decides how long to wait
        )
        answer = response.json()
        if answer.get("error"):
            raise GatewayError(answer["error"])
        return answer["reference"]
