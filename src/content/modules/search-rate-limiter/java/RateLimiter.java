package publicapi;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import redis.clients.jedis.JedisPooled;

/** Counts each client's requests and refuses the ones over the limit. */
final class RateLimiter {
    private static final Logger log = LoggerFactory.getLogger(RateLimiter.class);

    private final RateLimitConfig config;
    private final LimiterStrategy strategy;

    RateLimiter(RateLimitConfig config, Environment env) {
        JedisPooled redis = RedisClients.create(env);
        this.config = config;
        this.strategy = LimiterStrategy.create(config.strategy(), redis);
    }

    /** Returns false when it refused the request. */
    boolean allow(HttpServletRequest request, HttpServletResponse response) throws IOException {
        // Our partners are never limited.
        if (config.exemptKeys().contains(request.getHeader("X-Api-Key"))) return true;

        ClientId client = ClientId.of(request);
        int limit = client.kind().equals("key") ? config.limit() : config.anonLimit();
        String key = "rl:" + client.kind() + ":" + client.value();

        try {
            HitResult hit = strategy.hit(key, config.windowSec());
            response.setHeader("X-RateLimit-Limit", String.valueOf(limit));
            response.setHeader("X-RateLimit-Remaining", String.valueOf(Math.max(0, limit - hit.count())));

            if (hit.count() > limit) {
                response.setHeader("Retry-After", String.valueOf(hit.resetMs()));
                response.setStatus(429);
                response.setContentType("application/json");
                response.getWriter().write("{\"error\":\"rate_limited\"}");
                return false;
            }
        } catch (RuntimeException e) {
            log.warn("rate limiter unavailable, serving the request anyway: {}", key, e);
        }
        return true;
    }
}
