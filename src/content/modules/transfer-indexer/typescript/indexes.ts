import type { Db } from 'mongodb';

export async function ensureIndexes(db: Db): Promise<void> {
  await db.collection('transfers').createIndex({ txHash: 1, logIndex: 1 }, { unique: true });
  await db.collection('balances').createIndex({ address: 1 }, { unique: true });
}
