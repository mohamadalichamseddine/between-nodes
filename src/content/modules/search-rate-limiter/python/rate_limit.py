"""The limiter: counts a request, then lets it through or refuses it."""
import logging

from fastapi import HTTPException, Request, Response

from .client_id import client_id
from .config import RateLimitConfig
from .redis_client import create_redis
from .strategies import create_limiter

logger = logging.getLogger("public-api")


def rate_limit(cfg: RateLimitConfig):
    """Counts each client's requests and refuses the ones over the limit."""
    redis = create_redis()
    limiter = create_limiter(cfg.strategy, redis)

    def check(request: Request, response: Response) -> None:
        # Our partners are never limited.
        if request.headers.get("X-Api-Key", "") in cfg.exempt_keys:
            return

        client = client_id(request)
        limit = cfg.limit if client.kind == "key" else cfg.anon_limit
        key = f"rl:{client.kind}:{client.value}"

        try:
            hit = limiter.hit(key, cfg.window_sec)
        except Exception:
            logger.warning("rate limiter unavailable, serving the request anyway: %s", key, exc_info=True)
            return

        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(max(0, limit - hit.count))
        if hit.count > limit:
            raise HTTPException(429, "rate_limited", headers={"Retry-After": str(hit.reset_ms)})

    return check
