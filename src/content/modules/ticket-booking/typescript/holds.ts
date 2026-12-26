/** Holding seats: step 1 of a booking. The customer then has 10 minutes to pay. */
import { randomUUID } from 'node:crypto';
import { Mutex } from 'async-mutex';
import type { ClientSession } from 'mongodb';
import { config } from './config';
import { client, events, holds, seats } from './db';

export class SeatUnavailable extends Error {}
export class TicketLimitReached extends Error {}

// Makes sure two requests can't hold seats at the same moment.
const holdLock = new Mutex();

export async function holdSeats(eventId: string, customerId: string, seatIds: string[]) {
  const holdId = randomUUID();
  const expiresAt = new Date(Date.now() + config.holdMinutes * 60_000);

  const attempt = async (session: ClientSession) => {
    // Runs inside the transaction. withTransaction may run it more than once.
    const event = await events.findOne({ _id: eventId }, { session });
    const limit = event!.max_tickets_per_customer ?? config.defaultMaxTicketsPerCustomer;

    // Rule 1: at most `limit` tickets per customer per event (held or bought).
    const mine = await holds.find(
      { event_id: eventId, customer_id: customerId, status: { $in: ['active', 'converted'] } },
      { session },
    ).toArray();
    const already = mine.reduce((sum, hold) => sum + hold.seat_ids.length, 0);
    if (already + seatIds.length > limit) {
      throw new TicketLimitReached(`${already} already held or bought, limit is ${limit}`);
    }

    // Rule 2: every requested seat must be free.
    const found = await seats.find({ _id: { $in: seatIds } }, { session }).toArray();
    if (found.length !== seatIds.length || found.some((seat) => seat.status !== 'available')) {
      throw new SeatUnavailable();
    }

    await seats.updateMany(
      { _id: { $in: seatIds } },
      { $set: { status: 'held', hold_id: holdId, held_until: expiresAt } },
      { session },
    );
    await holds.insertOne(
      { _id: holdId, event_id: eventId, customer_id: customerId,
        seat_ids: seatIds, status: 'active', expires_at: expiresAt },
      { session },
    );
    return { hold_id: holdId, expires_at: expiresAt };
  };

  return holdLock.runExclusive(() =>
    client.withSession((session) => session.withTransaction(attempt)));
}
