from pymongo.asynchronous.database import AsyncDatabase


async def ensure_indexes(db: AsyncDatabase) -> None:
    await db["transfers"].create_index([("txHash", 1), ("logIndex", 1)], unique=True)
    await db["balances"].create_index([("address", 1)], unique=True)
