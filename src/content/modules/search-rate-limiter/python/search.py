"""The search that the limiter protects."""
from fastapi import APIRouter, HTTPException
from pymongo import MongoClient

from .config import MONGO_URL

router = APIRouter()
db = MongoClient(MONGO_URL).get_default_database()


@router.get("")
def search(q: str = ""):
    if not q.strip():
        raise HTTPException(400, "missing_query")
    return {"results": find_products(q.strip())}


def find_products(q: str) -> list[dict]:
    score = {"score": {"$meta": "textScore"}}
    found = db["products"].find({"$text": {"$search": q}}, score).sort(score).limit(20)
    return [{**product, "_id": str(product["_id"])} for product in found]
