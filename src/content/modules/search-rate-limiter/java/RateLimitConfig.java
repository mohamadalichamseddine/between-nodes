package publicapi;

import java.util.List;
import java.util.stream.Stream;
import org.springframework.core.env.Environment;

/** The limiter's settings, from environment variables. */
record RateLimitConfig(
        int limit,                 // requests per window for a client with an API key
        int anonLimit,             // requests per window for a client without one
        int windowSec,
        List<String> exemptKeys,   // partners, never limited
        String strategy            // "fixed" or "token"
) {
    static RateLimitConfig load(Environment env) {
        String exempt = env.getProperty("RATE_LIMIT_EXEMPT_KEYS", "");
        return new RateLimitConfig(
                env.getProperty("SEARCH_RATE_LIMIT", Integer.class, 60),
                env.getProperty("SEARCH_ANON_LIMIT", Integer.class, 10),
                env.getProperty("SEARCH_RATE_WINDOW_SEC", Integer.class, 60),
                Stream.of(exempt.split(",")).map(String::trim).filter(key -> !key.isEmpty()).toList(),
                env.getProperty("RATE_LIMIT_STRATEGY", "fixed"));
    }
}
