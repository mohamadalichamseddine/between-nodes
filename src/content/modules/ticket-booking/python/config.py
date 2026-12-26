"""Settings for the booking service, read once at startup."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    # Three MongoDB servers form one replica set named "rs0":
    # one primary takes the writes, two secondaries keep copies.
    mongo_uri: str = os.environ.get(
        "MONGO_URI",
        "mongodb://db-1:27017,db-2:27017,db-3:27017/?replicaSet=rs0",
    )
    database: str = "ticketing"
    hold_minutes: int = 10                # a hold keeps seats for the customer while they pay
    default_max_tickets_per_customer: int = 4


settings = Settings()
