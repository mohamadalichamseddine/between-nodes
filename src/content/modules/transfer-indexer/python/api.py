"""The Balance API: a separate service from the indexer, with its own instances (FastAPI)."""
from fastapi import FastAPI
from pymongo import AsyncMongoClient
from redis.asyncio import Redis

from . import env
from .balance_cache import BalanceCache

app = FastAPI()
db = AsyncMongoClient(env.MONGO_URL).get_default_database()
cache = BalanceCache(Redis.from_url(env.REDIS_URL, decode_responses=True))


@app.get("/balances/{address}")
async def get_balance(address: str):
    address = address.lower()
    cached = await cache.read(address)
    if cached is not None:
        return {"address": address, "balance": str(cached)}

    doc = await db["balances"].find_one({"address": address})
    balance = int(doc["balance"].to_decimal()) if doc else 0
    await cache.store(address, balance)
    return {"address": address, "balance": str(balance)}
