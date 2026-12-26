"""Settings, from environment variables. A missing one stops the service at startup."""
import os

RPC_URL = os.environ["RPC_URL"]
MONGO_URL = os.environ["MONGO_URL"]
REDIS_URL = os.environ["REDIS_URL"]
TOKEN_ADDRESS = os.environ["TOKEN_ADDRESS"].lower()
START_BLOCK = int(os.environ["START_BLOCK"])
BATCH_SIZE = int(os.environ.get("BATCH_SIZE", "500"))
CONFIRMATIONS = int(os.environ.get("CONFIRMATIONS", "12"))
