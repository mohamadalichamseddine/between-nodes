"""A copy of the balances in Redis, so the Balance API doesn't ask MongoDB every time."""
from collections.abc import Collection

from redis.asyncio import Redis

BALANCE_TTL_SECONDS = 300


def cache_key(address: str) -> str:
    return f"bal:{address}"


class BalanceCache:
    def __init__(self, redis: Redis):
        self._redis = redis

    async def read(self, address: str) -> int | None:
        raw = await self._redis.get(cache_key(address))
        return None if raw is None else int(raw)

    async def store(self, address: str, balance: int) -> None:
        await self._redis.set(cache_key(address), str(balance), nx=True)

    async def invalidate_many(self, addresses: Collection[str]) -> None:
        if not addresses:
            return
        await self._redis.delete(*(cache_key(address) for address in addresses))
