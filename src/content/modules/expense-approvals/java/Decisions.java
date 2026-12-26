package expenses;

import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Isolation;

/** A manager's decision: approve or reject. */
final class Decisions {
    /** The expense doesn't exist, or somebody has already decided. */
    static class NotWaiting extends RuntimeException {}

    static class OverBudget extends RuntimeException {}

    record Expense(int teamId, long amountCents, String status) {}

    static void approve(long expenseId, int managerId) {
        Function<JdbcClient, Integer> attempt = tx -> {
            Expense expense = tx.sql("SELECT team_id, amount_cents, status FROM expenses WHERE id = ?")
                    .param(expenseId).query(Expense.class).optional().orElse(null);
            if (expense == null || !expense.status().equals("submitted")) throw new NotWaiting();

            long limit = tx.sql("SELECT limit_cents FROM budgets WHERE team_id = ?")
                    .param(expense.teamId()).query(Long.class).single();
            long spent = tx.sql("""
                    SELECT coalesce(sum(amount_cents), 0) FROM expenses
                    WHERE team_id = ? AND status IN ('approved', 'paid')""")
                    .param(expense.teamId()).query(Long.class).single();
            if (spent + expense.amountCents() > limit) throw new OverBudget();

            return tx.sql("UPDATE expenses SET status = 'approved', decided_by = ?, decided_at = now() WHERE id = ?")
                    .params(managerId, expenseId).update();
        };

        // Repeatable read: the numbers we decide on can't change while we decide.
        Database.runTransaction(attempt, Isolation.REPEATABLE_READ);
    }

    static void reject(long expenseId, int managerId) {
        Function<JdbcClient, Integer> attempt = tx -> {
            int changed = tx.sql("""
                    UPDATE expenses SET status = 'rejected', decided_by = ?, decided_at = now()
                    WHERE id = ? AND status = 'submitted'""")
                    .params(managerId, expenseId).update();
            if (changed == 0) throw new NotWaiting();
            return changed;
        };

        Database.runTransaction(attempt);
    }
}
