"""Settings, from environment variables."""
import os
from dataclasses import dataclass

MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017/search")
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")


@dataclass
class RateLimitConfig:
    limit: int               # requests per window for a client with an API key
    anon_limit: int          # requests per window for a client without one
    window_sec: int
    exempt_keys: list[str]   # partners, never limited
    strategy: str            # "fixed" or "token"


def load_rate_limit_config() -> RateLimitConfig:
    return RateLimitConfig(
        limit=int(os.environ.get("SEARCH_RATE_LIMIT", "60")),
        anon_limit=int(os.environ.get("SEARCH_ANON_LIMIT", "10")),
        window_sec=int(os.environ.get("SEARCH_RATE_WINDOW_SEC", "60")),
        exempt_keys=[k.strip() for k in os.environ.get("RATE_LIMIT_EXEMPT_KEYS", "").split(",") if k.strip()],
        strategy=os.environ.get("RATE_LIMIT_STRATEGY", "fixed"),
    )
