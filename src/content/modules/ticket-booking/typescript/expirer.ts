/**
 * A background worker that frees the seats of holds nobody paid for in time.
 *
 * It runs every 30 seconds, as 2 instances so that one can fail.
 */
import type { ClientSession } from 'mongodb';
import { client, holds, seats } from './db';

export async function releaseExpiredHolds(): Promise<number> {
  const now = new Date();
  let released = 0;
  for await (const hold of holds.find({ status: 'active', expires_at: { $lt: now } })) {
    const attempt = async (session: ClientSession) => {
      const done = await holds.updateOne(
        { _id: hold._id, status: 'active' },      // still active? (the other expirer may have done it)
        { $set: { status: 'expired' } },
        { session },
      );
      if (done.modifiedCount === 0) return 0;
      await seats.updateMany(
        { hold_id: hold._id, status: 'held' },    // only seats this hold still has
        { $set: { status: 'available', hold_id: null, held_until: null } },
        { session },
      );
      return 1;
    };
    released += await client.withSession((session) => session.withTransaction(attempt));
  }
  return released;
}
