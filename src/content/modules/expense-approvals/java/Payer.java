package expenses;

import java.util.List;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * A background worker that pays approved expenses back to the employees.
 *
 * <p>It runs every 30 seconds, as 2 instances so that one can fail.
 */
final class Payer {
    record Approved(long id, int employeeId, long amountCents) {}

    /** Pays the oldest approved expenses back and returns how many. */
    static int payBatch() {
        Function<JdbcClient, Integer> attempt = tx -> {
            List<Approved> batch = tx.sql("""
                    SELECT id, employee_id, amount_cents FROM expenses
                    WHERE status = 'approved' ORDER BY decided_at LIMIT ?
                    FOR UPDATE SKIP LOCKED""")
                    .param(Config.BATCH_SIZE).query(Approved.class).list();
            for (Approved expense : batch) {
                PaymentProvider.pay(expense.employeeId(), expense.amountCents(), "expense-" + expense.id());
                tx.sql("UPDATE expenses SET status = 'paid', paid_at = now() WHERE id = ?").param(expense.id()).update();
            }
            return batch.size();
        };

        return Database.runTransaction(attempt);
    }
}
