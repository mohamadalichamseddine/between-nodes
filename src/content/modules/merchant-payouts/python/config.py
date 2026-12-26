"""Settings, from environment variables. All times are in seconds."""
import os


def seconds(name: str, default: float) -> float:
    return float(os.getenv(name, default))


REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")
BANK_URL = os.getenv("BANK_URL", "https://core.bank.example")
GATEWAY_URLS = os.getenv(
    "GATEWAY_URLS", "https://gw-1.bank.example,https://gw-2.bank.example,https://gw-3.bank.example"
).split(",")
SIGNING_KEY = os.getenv("SIGNING_KEY", "only-for-development")

LOCK_TTL = seconds("LOCK_TTL", 8)      # a crashed instance frees the account after this long
LOCK_WAIT = seconds("LOCK_WAIT", 12)   # how long a payout waits for its turn
LOCK_RETRY = seconds("LOCK_RETRY", 0.1)
BANK_TIMEOUT = seconds("BANK_TIMEOUT", 3)
GATEWAY_TIMEOUT = seconds("GATEWAY_TIMEOUT", 20)
RESULT_TTL = seconds("RESULT_TTL", 24 * 60 * 60)
