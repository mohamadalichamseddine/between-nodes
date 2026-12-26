/** Raising a team's budget, and the monthly report. */
import type { PoolClient } from 'pg';
import { replica, runTransaction, transaction } from './db';

/** Adds to the budget, writes the raise into the history, and returns the new limit. */
export function raiseBudget(teamId: number, extraCents: number, managerId: number): Promise<number> {
  const attempt = async (tx: PoolClient) => {
    const { rows: [budget] } = await tx.query('SELECT limit_cents FROM budgets WHERE team_id = $1', [teamId]);
    const newLimit = budget.limit_cents + extraCents;
    await tx.query('UPDATE budgets SET limit_cents = $1 WHERE team_id = $2', [newLimit, teamId]);
    await tx.query(
      'INSERT INTO budget_raises (team_id, extra_cents, manager_id) VALUES ($1, $2, $3)',
      [teamId, extraCents, managerId],
    );
    return newLimit;
  };

  return runTransaction(attempt);
}

/** What a team has spent: the total, and every expense in it. */
export function report(teamId: number) {
  return transaction(replica, 'REPEATABLE READ', async (tx) => {
    const { rows: [sum] } = await tx.query(
      `SELECT coalesce(sum(amount_cents), 0) AS total FROM expenses
       WHERE team_id = $1 AND status IN ('approved', 'paid')`,
      [teamId],
    );
    const { rows: lines } = await tx.query(
      `SELECT id, employee_id, amount_cents, description FROM expenses
       WHERE team_id = $1 AND status IN ('approved', 'paid') ORDER BY id`,
      [teamId],
    );
    return { total_cents: sum.total, expenses: lines };
  });
}
