from redis import Redis

from .config import REDIS_URL


def create_redis(url: str = REDIS_URL) -> Redis:
    """Creates a new Redis client. It connects when it sends its first command."""
    return Redis.from_url(url, socket_connect_timeout=2)
