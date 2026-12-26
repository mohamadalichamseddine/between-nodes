"""One MongoClient per instance, shared by every request that instance handles."""
from pymongo import MongoClient

from .config import settings

# w=1: a write counts as done as soon as the primary has it,
# without waiting for the secondaries. Chosen to keep checkout fast.
client = MongoClient(settings.mongo_uri, w=1)
db = client[settings.database]

events = db["events"]    # { _id, name, starts_at, max_tickets_per_customer }
seats = db["seats"]      # { _id: "evt42:A-12", event_id, status, hold_id, held_until, order_id }
holds = db["holds"]      # { _id, event_id, customer_id, seat_ids, status, expires_at }
orders = db["orders"]    # { _id, event_id, customer_id, seat_ids, payment_id, status }

# seats.status: "available" -> "held" -> "sold"   (or back to "available" when a hold expires)
# holds.status: "active" -> "converted"           (paid in time) or "expired"
