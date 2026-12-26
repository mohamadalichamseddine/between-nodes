/** One MongoClient per instance, shared by every request that instance handles. */
import { MongoClient } from 'mongodb';
import { config } from './config';

export interface Event { _id: string; name: string; starts_at: Date; max_tickets_per_customer?: number }
export interface Seat {
  _id: string;    // like "evt42:A-12"
  event_id: string; status: string; hold_id: string | null; held_until: Date | null; order_id?: string;
}
export interface Hold {
  _id: string; event_id: string; customer_id: string; seat_ids: string[]; status: string; expires_at: Date;
}
export interface Order {
  _id: string; event_id: string; customer_id: string; seat_ids: string[]; payment_id: string; status: string;
}

// w: 1: a write counts as done as soon as the primary has it,
// without waiting for the secondaries. Chosen to keep checkout fast.
export const client = new MongoClient(config.mongoUri, { writeConcern: { w: 1 } });
const db = client.db(config.database);

export const events = db.collection<Event>('events');
export const seats = db.collection<Seat>('seats');
export const holds = db.collection<Hold>('holds');
export const orders = db.collection<Order>('orders');

// seats.status: "available" -> "held" -> "sold"   (or back to "available" when a hold expires)
// holds.status: "active" -> "converted"           (paid in time) or "expired"
