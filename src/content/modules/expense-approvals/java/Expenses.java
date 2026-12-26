package expenses;

import java.util.Map;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Isolation;

/** Submitting an expense, and looking one up. */
final class Expenses {
    static class TooManyWaiting extends RuntimeException {}

    static long submit(int teamId, int employeeId, long amountCents, String description) {
        Function<JdbcClient, Long> attempt = tx -> {
            int waiting = tx.sql("SELECT count(*) FROM expenses WHERE employee_id = ? AND status = 'submitted'")
                    .param(employeeId).query(Integer.class).single();
            if (waiting >= Config.MAX_WAITING) throw new TooManyWaiting();

            long expenseId = tx.sql("""
                    INSERT INTO expenses (team_id, employee_id, amount_cents, description, status)
                    VALUES (?, ?, ?, ?, 'submitted') RETURNING id""")
                    .params(teamId, employeeId, amountCents, description).query(Long.class).single();
            Mail.send(employeeId, "We received your expense " + expenseId + ": " + description);
            return expenseId;
        };

        return Database.runTransaction(attempt, Isolation.SERIALIZABLE);
    }

    /** Reads one expense, or returns null. The replica answers, to keep load off the primary. */
    static Map<String, Object> find(long expenseId) {
        return JdbcClient.create(Database.REPLICA).sql("SELECT * FROM expenses WHERE id = ?")
                .param(expenseId).query().listOfRows().stream().findFirst().orElse(null);
    }
}
