/** A manager's decision: approve or reject. */
import type { PoolClient } from 'pg';
import { runTransaction } from './db';

/** The expense doesn't exist, or somebody has already decided. */
export class NotWaiting extends Error {}

export class OverBudget extends Error {}

export function approve(expenseId: number, managerId: number): Promise<void> {
  const attempt = async (tx: PoolClient) => {
    const { rows: [expense] } = await tx.query(
      'SELECT team_id, amount_cents, status FROM expenses WHERE id = $1',
      [expenseId],
    );
    if (expense?.status !== 'submitted') throw new NotWaiting();

    const { rows: [budget] } = await tx.query(
      'SELECT limit_cents FROM budgets WHERE team_id = $1',
      [expense.team_id],
    );
    const { rows: [spent] } = await tx.query(
      `SELECT coalesce(sum(amount_cents), 0) AS total FROM expenses
       WHERE team_id = $1 AND status IN ('approved', 'paid')`,
      [expense.team_id],
    );
    if (spent.total + expense.amount_cents > budget.limit_cents) throw new OverBudget();

    await tx.query(
      "UPDATE expenses SET status = 'approved', decided_by = $1, decided_at = now() WHERE id = $2",
      [managerId, expenseId],
    );
  };

  // Repeatable read: the numbers we decide on can't change while we decide.
  return runTransaction(attempt, 'REPEATABLE READ');
}

export function reject(expenseId: number, managerId: number): Promise<void> {
  const attempt = async (tx: PoolClient) => {
    const { rowCount: changed } = await tx.query(
      `UPDATE expenses SET status = 'rejected', decided_by = $1, decided_at = now()
       WHERE id = $2 AND status = 'submitted'`,
      [managerId, expenseId],
    );
    if (changed === 0) throw new NotWaiting();
  };

  return runTransaction(attempt);
}
