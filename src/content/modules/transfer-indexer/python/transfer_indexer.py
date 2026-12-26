"""One batch: fetch, decode, store, update balances, save the position."""
import asyncio
import logging
from dataclasses import dataclass

from bson import Decimal128
from pymongo.asynchronous.database import AsyncDatabase

from .balance_cache import BalanceCache
from .cursor_store import CursorStore
from .provider import Log, Provider
from .units import format_amount

# The hash of "Transfer(address,address,uint256)".
TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"

logger = logging.getLogger("indexer")


@dataclass
class IndexerConfig:
    token: str
    batch_size: int
    confirmations: int


class TransferIndexer:
    def __init__(
        self, provider: Provider, db: AsyncDatabase, cursor: CursorStore, cache: BalanceCache, config: IndexerConfig
    ):
        self._provider = provider
        self._db = db
        self._cursor = cursor
        self._cache = cache
        self._config = config

    async def run_once(self) -> int:
        """Indexes one batch. Returns the number of blocks covered (0 when caught up)."""
        head = await self._provider.get_block_number()
        safe_head = head - self._config.confirmations
        last = await self._cursor.load(self._config.token)
        from_block = last + 1
        to_block = min(last + self._config.batch_size, safe_head)
        if from_block > to_block:
            return 0

        logs = await self._provider.get_logs(self._config.token, TRANSFER_TOPIC, from_block, to_block)

        touched: set[str] = set()
        try:
            events = await asyncio.gather(*(self._decode(log) for log in logs))
            await asyncio.gather(*(self._apply(event, touched) for event in events))
            await self._cache.invalidate_many(touched)
        finally:
            await self._cursor.save(self._config.token, to_block)

        logger.info("blocks %s-%s indexed, %s transfers", from_block, to_block, len(logs))
        return to_block - from_block + 1

    async def _decode(self, log: Log) -> dict:
        """Turns a raw log into a transfer we can store."""
        block = await self._provider.get_block(log.block_number)
        return {
            "txHash": log.transaction_hash,
            "logIndex": log.index,
            "blockNumber": log.block_number,
            "timestamp": block.timestamp,
            "from": "0x" + log.topics[1][26:],
            "to": "0x" + log.topics[2][26:],
            "amount": format_amount(log.data),    # in the token's smallest unit, as a decimal string
        }

    async def _apply(self, event: dict, touched: set[str]) -> None:
        """Stores the transfer once, then moves its amount between the two balances."""
        await self._db["transfers"].update_one(
            {"txHash": event["txHash"], "logIndex": event["logIndex"]},
            {"$setOnInsert": event},
            upsert=True,
        )

        balances = self._db["balances"]
        amount = Decimal128(event["amount"])
        negated = Decimal128("-" + event["amount"])
        await balances.update_one({"address": event["from"]}, {"$inc": {"balance": negated}}, upsert=True)
        await balances.update_one({"address": event["to"]}, {"$inc": {"balance": amount}}, upsert=True)

        touched.add(event["from"])
        touched.add(event["to"])
