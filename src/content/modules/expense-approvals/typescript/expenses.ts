/** Submitting an expense, and looking one up. */
import type { PoolClient } from 'pg';
import { config } from './config';
import { replica, runTransaction } from './db';
import { sendMail } from './mail';

export class TooManyWaiting extends Error {}

export function submit(teamId: number, employeeId: number, amountCents: number, description: string): Promise<number> {
  const attempt = async (tx: PoolClient) => {
    const { rows: [waiting] } = await tx.query(
      "SELECT count(*) AS n FROM expenses WHERE employee_id = $1 AND status = 'submitted'",
      [employeeId],
    );
    if (waiting.n >= config.maxWaiting) throw new TooManyWaiting();

    const { rows: [expense] } = await tx.query(
      `INSERT INTO expenses (team_id, employee_id, amount_cents, description, status)
       VALUES ($1, $2, $3, $4, 'submitted') RETURNING id`,
      [teamId, employeeId, amountCents, description],
    );
    await sendMail(employeeId, `We received your expense ${expense.id}: ${description}`);
    return expense.id;
  };

  return runTransaction(attempt, 'SERIALIZABLE');
}

/** Reads one expense. The replica answers, to keep load off the primary. */
export async function find(expenseId: number) {
  const { rows: [expense] } = await replica.query('SELECT * FROM expenses WHERE id = $1', [expenseId]);
  return expense;
}
