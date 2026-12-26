"""The tests, with a real MongoDB in a container and a fake Redis (pytest)."""
import uuid

import fakeredis
import pytest
import pytest_asyncio
from pymongo import AsyncMongoClient
from testcontainers.mongodb import MongoDbContainer

from .balance_cache import BalanceCache
from .cursor_store import MemoryCursorStore
from .fixtures import ALICE, BOB, CAROL, TOKEN, FakeProvider, transfer_log
from .transfer_indexer import IndexerConfig, TransferIndexer

config = IndexerConfig(TOKEN, batch_size=500, confirmations=12)
cache = BalanceCache(fakeredis.FakeAsyncRedis(decode_responses=True))


@pytest.fixture(scope="module")
def mongo_url():
    with MongoDbContainer("mongo:8") as mongo:
        yield mongo.get_connection_url()


@pytest_asyncio.fixture
async def db(mongo_url):
    async with AsyncMongoClient(mongo_url) as client:
        yield client[f"t{uuid.uuid4().hex}"]


@pytest.mark.asyncio
async def test_resumes_from_the_saved_position_after_a_restart(db):
    provider = FakeProvider(head=1_000, logs=[transfer_log(10, 0, ALICE, BOB, 5)])
    cursor = MemoryCursorStore(0)

    await TransferIndexer(provider, db, cursor, cache, config).run_once()
    await TransferIndexer(provider, db, cursor, cache, config).run_once()

    assert await cursor.load(TOKEN) == 988


@pytest.mark.asyncio
async def test_replaying_a_range_leaves_the_data_unchanged(db):
    provider = FakeProvider(head=1_000, logs=[transfer_log(10, 0, ALICE, BOB, 5), transfer_log(10, 1, BOB, CAROL, 2)])
    cursor = MemoryCursorStore(0)
    indexer = TransferIndexer(provider, db, cursor, cache, config)

    await indexer.run_once()
    await cursor.save(TOKEN, -1)    # as if we had crashed before saving the position
    await indexer.run_once()

    assert await db["transfers"].count_documents({}) == 2
