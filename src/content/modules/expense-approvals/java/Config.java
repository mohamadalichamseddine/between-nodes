package expenses;

import java.time.Duration;

/** Settings, from environment variables. */
final class Config {
    static final String PRIMARY_URL = setting("PRIMARY_URL", "jdbc:postgresql://pg-1/expenses?user=app");
    static final String REPLICA_URL = setting("REPLICA_URL", "jdbc:postgresql://pg-2/expenses?user=app");
    static final String PROVIDER_URL = setting("PROVIDER_URL", "https://api.payments.example");
    static final Duration PROVIDER_TIMEOUT = Duration.parse(setting("PROVIDER_TIMEOUT", "PT10S"));   // 10 seconds
    static final String MAIL_URL = setting("MAIL_URL", "http://mail-service");
    static final int MAX_WAITING = 5;    // expenses one employee may have waiting for a decision
    static final int BATCH_SIZE = 10;    // expenses paid back in one go

    private static String setting(String name, String otherwise) {
        return System.getenv().getOrDefault(name, otherwise);
    }
}
