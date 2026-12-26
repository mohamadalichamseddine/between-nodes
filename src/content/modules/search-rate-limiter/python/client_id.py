"""Who is calling: their API key, or their IP address when they send none."""
from dataclasses import dataclass

from fastapi import Request


@dataclass
class ClientId:
    kind: str    # "key" or "ip"
    value: str


def client_id(request: Request) -> ClientId:
    headers = dict(request.headers)
    api_key = headers.get("X-Api-Key")
    if api_key:
        return ClientId("key", api_key)
    return ClientId("ip", request.client.host if request.client else "unknown")
