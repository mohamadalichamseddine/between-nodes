package publicapi;

import redis.clients.jedis.JedisPooled;

/** A way of counting a client's requests. */
interface LimiterStrategy {
    HitResult hit(String key, int windowSec);

    static LimiterStrategy create(String name, JedisPooled redis) {
        return switch (name) {
            case "fixed" -> new FixedWindowLimiter(redis);
            case "token" -> new TokenBucketLimiter();
            default -> throw new IllegalArgumentException("unknown strategy: " + name);
        };
    }
}
