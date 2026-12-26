package expenses;

import java.util.Map;
import java.util.function.Function;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Isolation;

/** Raising a team's budget, and the monthly report. */
final class Budgets {
    /** Adds to the budget, writes the raise into the history, and returns the new limit. */
    static long raiseBudget(int teamId, long extraCents, int managerId) {
        Function<JdbcClient, Long> attempt = tx -> {
            long limit = tx.sql("SELECT limit_cents FROM budgets WHERE team_id = ?")
                    .param(teamId).query(Long.class).single();
            long newLimit = limit + extraCents;
            tx.sql("UPDATE budgets SET limit_cents = ? WHERE team_id = ?").params(newLimit, teamId).update();
            tx.sql("INSERT INTO budget_raises (team_id, extra_cents, manager_id) VALUES (?, ?, ?)")
                    .params(teamId, extraCents, managerId).update();
            return newLimit;
        };

        return Database.runTransaction(attempt);
    }

    /** What a team has spent: the total, and every expense in it. */
    static Map<String, Object> report(int teamId) {
        return Database.transaction(Database.REPLICA, Isolation.REPEATABLE_READ, tx -> {
            long total = tx.sql("""
                    SELECT coalesce(sum(amount_cents), 0) FROM expenses
                    WHERE team_id = ? AND status IN ('approved', 'paid')""")
                    .param(teamId).query(Long.class).single();
            var lines = tx.sql("""
                    SELECT id, employee_id, amount_cents, description FROM expenses
                    WHERE team_id = ? AND status IN ('approved', 'paid') ORDER BY id""")
                    .param(teamId).query().listOfRows();
            return Map.of("total_cents", total, "expenses", lines);
        });
    }
}
