"""Starts the indexer and calls it in an endless loop."""
import asyncio
import logging

from pymongo import AsyncMongoClient
from redis.asyncio import Redis

from . import env
from .balance_cache import BalanceCache
from .cursor_store import MongoCursorStore
from .indexes import ensure_indexes
from .provider import Provider
from .transfer_indexer import IndexerConfig, TransferIndexer

logger = logging.getLogger("indexer")


async def main() -> None:
    provider = Provider(env.RPC_URL)
    db = AsyncMongoClient(env.MONGO_URL).get_default_database()
    redis = Redis.from_url(env.REDIS_URL, decode_responses=True)
    await ensure_indexes(db)

    cursor = MongoCursorStore(db, env.START_BLOCK)
    config = IndexerConfig(env.TOKEN_ADDRESS, env.BATCH_SIZE, env.CONFIRMATIONS)
    indexer = TransferIndexer(provider, db, cursor, BalanceCache(redis), config)

    while True:
        try:
            blocks = await indexer.run_once()
            if blocks == 0:
                await asyncio.sleep(4)
        except Exception:
            logger.exception("batch failed, trying again")
            await asyncio.sleep(4)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
