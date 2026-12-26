package publicapi;

import java.util.concurrent.CompletableFuture;
import redis.clients.jedis.JedisPooled;

/** One counter per client and window. The window starts with the client's first request. */
final class FixedWindowLimiter implements LimiterStrategy {
    private final JedisPooled redis;

    FixedWindowLimiter(JedisPooled redis) {
        this.redis = redis;
    }

    @Override
    public HitResult hit(String key, int windowSec) {
        long count = redis.incr(key);
        if (count == 1) {
            CompletableFuture.runAsync(() -> redis.expire(key, windowSec));   // the client doesn't have to wait for this
        }
        long resetMs = redis.pttl(key);
        return new HitResult(count, resetMs);
    }
}
