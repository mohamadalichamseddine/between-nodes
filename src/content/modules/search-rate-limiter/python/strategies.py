"""The counting itself, in Redis."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Protocol

from redis import Redis

background = ThreadPoolExecutor(max_workers=8)


@dataclass
class HitResult:
    count: int       # requests in the current window, including this one
    reset_ms: int    # time until the window resets


class LimiterStrategy(Protocol):
    def hit(self, key: str, window_sec: int) -> HitResult: ...


class FixedWindowLimiter:
    """One counter per client and window. The window starts with the client's first request."""

    def __init__(self, redis: Redis):
        self._redis = redis

    def hit(self, key: str, window_sec: int) -> HitResult:
        count = self._redis.incr(key)
        if count == 1:
            background.submit(self._redis.expire, key, window_sec)    # the client doesn't have to wait for this
        reset_ms = self._redis.pttl(key)
        return HitResult(count, reset_ms)


class TokenBucketLimiter:
    def hit(self, key: str, window_sec: int) -> HitResult:
        raise NotImplementedError("token bucket: not implemented yet")


def create_limiter(name: str, redis: Redis) -> LimiterStrategy:
    match name:
        case "fixed":
            return FixedWindowLimiter(redis)
        case "token":
            return TokenBucketLimiter()
