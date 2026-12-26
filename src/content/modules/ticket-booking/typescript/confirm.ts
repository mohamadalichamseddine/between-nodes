/**
 * Confirming an order: step 2 of a booking.
 *
 * The payment provider calls our webhook once the customer has paid.
 * We then turn the hold into an order and mark its seats as sold.
 */
import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { client, holds, orders, seats } from './db';

export class HoldNotActive extends Error {}

export async function confirmOrder(holdId: string, paymentId: string) {
  // Validate first, so the transaction stays short.
  const hold = await holds.findOne({ _id: holdId });
  if (!hold || hold.status !== 'active') throw new HoldNotActive(holdId);
  if (hold.expires_at < new Date()) throw new HoldNotActive(holdId);

  const orderId = randomUUID();

  const attempt = async (session: ClientSession) => {
    await orders.insertOne(
      { _id: orderId, event_id: hold.event_id, customer_id: hold.customer_id,
        seat_ids: hold.seat_ids, payment_id: paymentId, status: 'paid' },
      { session },
    );
    await seats.updateMany(
      { _id: { $in: hold.seat_ids } },
      { $set: { status: 'sold', order_id: orderId } },
      { session },
    );
    await holds.updateOne({ _id: holdId }, { $set: { status: 'converted' } }, { session });
    return { order_id: orderId };
  };

  return client.withSession((session) => session.withTransaction(attempt));
}
