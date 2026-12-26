/**
 * A background worker that pays approved expenses back to the employees.
 *
 * It runs every 30 seconds, as 2 instances so that one can fail.
 */
import type { PoolClient } from 'pg';
import { config } from './config';
import { runTransaction } from './db';
import { pay } from './provider';

/** Pays the oldest approved expenses back and returns how many. */
export function payBatch(): Promise<number> {
  const attempt = async (tx: PoolClient) => {
    const { rows: batch } = await tx.query(
      `SELECT id, employee_id, amount_cents FROM expenses
       WHERE status = 'approved' ORDER BY decided_at LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [config.batchSize],
    );
    for (const expense of batch) {
      await pay(expense.employee_id, expense.amount_cents, `expense-${expense.id}`);
      await tx.query("UPDATE expenses SET status = 'paid', paid_at = now() WHERE id = $1", [expense.id]);
    }
    return batch.length;
  };

  return runTransaction(attempt);
}
