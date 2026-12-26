package payouts;

import java.time.Duration;
import java.util.List;

/** Settings, from environment variables. */
final class Config {
    static final String REDIS_URL = text("REDIS_URL", "redis://localhost:6379");
    static final String BANK_URL = text("BANK_URL", "https://core.bank.example");
    static final List<String> GATEWAY_URLS = List.of(text("GATEWAY_URLS",
            "https://gw-1.bank.example,https://gw-2.bank.example,https://gw-3.bank.example").split(","));
    static final String SIGNING_KEY = text("SIGNING_KEY", "only-for-development");

    static final Duration LOCK_TTL = millis("LOCK_TTL_MS", 8_000);     // a crashed instance frees the account after this
    static final Duration LOCK_WAIT = millis("LOCK_WAIT_MS", 12_000);  // how long a payout waits for its turn
    static final Duration LOCK_RETRY = millis("LOCK_RETRY_MS", 100);
    static final Duration BANK_TIMEOUT = millis("BANK_TIMEOUT_MS", 3_000);
    static final Duration GATEWAY_TIMEOUT = millis("GATEWAY_TIMEOUT_MS", 20_000);
    static final Duration RESULT_TTL = Duration.ofHours(24);

    private static String text(String name, String otherwise) {
        return System.getenv().getOrDefault(name, otherwise);
    }

    private static Duration millis(String name, long otherwise) {
        return Duration.ofMillis(Long.parseLong(text(name, String.valueOf(otherwise))));
    }
}
