package indexer;

import redis.clients.jedis.JedisPooled;

final class RedisCursorStore implements CursorStore {
    private final JedisPooled redis;
    private final long startBlock;

    RedisCursorStore(JedisPooled redis, long startBlock) {
        this.redis = redis;
        this.startBlock = startBlock;
    }

    @Override
    public long get(String key) {
        String raw = redis.get("cursor:" + key);
        return raw == null ? startBlock - 1 : Long.parseLong(raw);
    }

    @Override
    public void set(String key, long block) {
        redis.set("cursor:" + key, String.valueOf(block));
    }
}
