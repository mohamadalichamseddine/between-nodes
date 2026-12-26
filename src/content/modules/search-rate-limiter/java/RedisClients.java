package publicapi;

import org.springframework.core.env.Environment;
import redis.clients.jedis.JedisPooled;

final class RedisClients {
    /** Opens a new Redis connection. */
    static JedisPooled create(Environment env) {
        return new JedisPooled(env.getProperty("REDIS_URL", "redis://localhost:6379"));
    }
}
