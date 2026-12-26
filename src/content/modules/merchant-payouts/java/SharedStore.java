package payouts;

import java.time.Duration;
import java.util.List;
import redis.clients.jedis.JedisPooled;
import redis.clients.jedis.params.SetParams;

/** The few things this service does with Redis, which all its instances share. */
final class SharedStore {
    private static final String DELETE_IF_EQUAL = """
            if redis.call('GET', KEYS[1]) ~= ARGV[1] then
              return 0
            end
            return redis.call('DEL', KEYS[1])
            """;

    private final JedisPooled redis;

    SharedStore(JedisPooled redis) {
        this.redis = redis;
    }

    /** Returns null when there is no such key. */
    String read(String key) {
        return redis.get(key);
    }

    void write(String key, String value) {
        redis.set(key, value);
    }

    void write(String key, String value, Duration ttl) {
        redis.set(key, value, SetParams.setParams().px(ttl.toMillis()));
    }

    /** Writes the key unless it already exists. Returns whether it was written. */
    boolean create(String key, String value, Duration ttl) {
        String reply = redis.set(key, value, SetParams.setParams().px(ttl.toMillis()).nx());
        return "OK".equals(reply);
    }

    /** Deletes the key if it still holds this value. Returns whether it was deleted. */
    boolean deleteIfEqual(String key, String value) {
        Object deleted = redis.eval(DELETE_IF_EQUAL, List.of(key), List.of(value));
        return deleted.equals(1L);
    }
}
