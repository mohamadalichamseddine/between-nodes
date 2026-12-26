/** The connections to PostgreSQL, and one way to run a transaction. */
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseError, Pool, types, type PoolClient } from 'pg';
import { config } from './config';

// pg returns PostgreSQL's large numbers as text unless told otherwise.
types.setTypeParser(types.builtins.INT8, Number);
types.setTypeParser(types.builtins.NUMERIC, Number);

export const primary = new Pool({ connectionString: config.primaryUrl }); // takes all writes
export const replica = new Pool({ connectionString: config.replicaUrl }); // a read-only copy

type Isolation = 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';
type Work<T> = (tx: PoolClient) => Promise<T>;

const ATTEMPTS = 5;
const SERIALIZATION_FAILURE = '40001'; // PostgreSQL's code for this error

/** Runs work(tx) in one transaction: commits at the end, or rolls back on an error. */
export async function transaction<T>(server: Pool, isolation: Isolation, work: Work<T>): Promise<T> {
  const tx = await server.connect();
  try {
    await tx.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await work(tx);
    await tx.query('COMMIT');
    return result;
  } catch (err) {
    await tx.query('ROLLBACK');
    throw err;
  } finally {
    tx.release();
  }
}

/**
 * Runs work(tx) in one transaction on the primary.
 *
 * When PostgreSQL stops the transaction because of a conflict with another one,
 * everything is rolled back and work runs again from the start.
 */
export async function runTransaction<T>(work: Work<T>, isolation: Isolation = 'READ COMMITTED'): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await transaction(primary, isolation, work);
    } catch (err) {
      const conflict = err instanceof DatabaseError && err.code === SERIALIZATION_FAILURE;
      if (!conflict || attempt === ATTEMPTS) throw err;
      await sleep(Math.random() * 50 * attempt);
    }
  }
}
