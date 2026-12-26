"""The few things this service does with Redis, which all its instances share."""
from redis import Redis

DELETE_IF_EQUAL = """
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
return redis.call('DEL', KEYS[1])
"""


def milliseconds(ttl: float) -> int:
    return int(ttl * 1000)


class SharedStore:
    def __init__(self, redis: Redis):
        self.redis = redis

    def read(self, key: str) -> str | None:
        return self.redis.get(key)

    def write(self, key: str, value: str, ttl: float | None = None) -> None:
        if ttl is None:
            self.redis.set(key, value)
        else:
            self.redis.set(key, value, px=milliseconds(ttl))

    def create(self, key: str, value: str, ttl: float) -> bool:
        """Writes the key unless it already exists. Returns whether it was written."""
        reply = self.redis.set(key, value, px=milliseconds(ttl), nx=True)
        return reply is True

    def delete_if_equal(self, key: str, value: str) -> bool:
        """Deletes the key if it still holds this value. Returns whether it was deleted."""
        deleted = self.redis.eval(DELETE_IF_EQUAL, 1, key, value)
        return deleted == 1
