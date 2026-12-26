"""Remembers how far the indexer got."""
from datetime import datetime, timezone
from typing import Protocol

from pymongo.asynchronous.database import AsyncDatabase
from redis.asyncio import Redis


class CursorStore(Protocol):
    async def load(self, key: str) -> int:
        """The last block that was processed for `key`, or start_block - 1 when there is none yet."""

    async def save(self, key: str, block: int) -> None: ...


class MongoCursorStore:
    def __init__(self, db: AsyncDatabase, start_block: int):
        self._db = db
        self._start_block = start_block

    async def load(self, key: str) -> int:
        doc = await self._db["cursors"].find_one({"_id": key})
        return doc["block"] if doc else self._start_block - 1

    async def save(self, key: str, block: int) -> None:
        await self._db["cursors"].update_one(
            {"_id": key},
            {"$set": {"block": block, "updatedAt": datetime.now(timezone.utc)}},
            upsert=True,
        )


class RedisCursorStore:
    def __init__(self, redis: Redis, start_block: int):
        self._redis = redis
        self._start_block = start_block

    async def load(self, key: str) -> int:
        raw = await self._redis.get(f"cursor:{key}")
        return self._start_block - 1 if raw is None else int(raw)

    async def save(self, key: str, block: int) -> None:
        await self._redis.set(f"cursor:{key}", str(block))


class MemoryCursorStore:
    def __init__(self, start_block: int):
        self._start_block = start_block
        self._blocks: dict[str, int] = {}

    async def load(self, key: str) -> int:
        return self._blocks.get(key, self._start_block - 1)

    async def save(self, key: str, block: int) -> None:
        self._blocks[key] = block
