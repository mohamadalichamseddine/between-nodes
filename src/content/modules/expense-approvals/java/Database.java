package expenses;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Function;
import javax.sql.DataSource;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.support.TransactionTemplate;

/** The connections to PostgreSQL, and one way to run a transaction. */
final class Database {
    static final DataSource PRIMARY = pool(Config.PRIMARY_URL);   // takes all writes
    static final DataSource REPLICA = pool(Config.REPLICA_URL);   // a read-only copy

    private static final int ATTEMPTS = 5;

    private static DataSource pool(String url) {
        var config = new HikariConfig();
        config.setJdbcUrl(url);
        return new HikariDataSource(config);
    }

    /** Runs the work in one transaction: commits at the end, or rolls back on an error. */
    static <T> T transaction(DataSource server, Isolation isolation, Function<JdbcClient, T> work) {
        var transaction = new TransactionTemplate(new JdbcTransactionManager(server));
        transaction.setIsolationLevel(isolation.value());
        return transaction.execute(status -> work.apply(JdbcClient.create(server)));
    }

    static <T> T runTransaction(Function<JdbcClient, T> work) {
        return runTransaction(work, Isolation.READ_COMMITTED);   // the default
    }

    /**
     * Runs the work in one transaction on the primary.
     *
     * <p>When PostgreSQL stops the transaction because of a conflict with another one,
     * everything is rolled back and the work runs again from the start.
     */
    static <T> T runTransaction(Function<JdbcClient, T> work, Isolation isolation) {
        for (int attempt = 1; ; attempt++) {
            try {
                return transaction(PRIMARY, isolation, work);
            } catch (ConcurrencyFailureException e) {
                if (attempt == ATTEMPTS) throw e;
                sleep(ThreadLocalRandom.current().nextLong(50L * attempt));
            }
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }
}
