/**
 * HTTP routes of booking-service (Express).
 *
 * Runs as 32 instances behind the API gateway. Each instance handles up to
 * 40 requests at once.
 */
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { HoldNotActive, confirmOrder } from './confirm';
import { SeatUnavailable, TicketLimitReached, holdSeats } from './holds';

const HoldRequest = z.object({ customer_id: z.string(), seat_ids: z.array(z.string()) });
const PaymentWebhook = z.object({ hold_id: z.string(), payment_id: z.string() });

export const app = express();
app.use(express.json());
app.post('/events/:eventId/holds', createHold);
app.post('/payments/webhook', paymentSucceeded);
app.listen(Number(process.env.PORT ?? 8080));

async function createHold(req: Request<{ eventId: string }>, res: Response) {
  const body = HoldRequest.parse(req.body);
  try {
    res.json(await holdSeats(req.params.eventId, body.customer_id, body.seat_ids));
  } catch (err) {
    if (err instanceof SeatUnavailable) res.status(409).json({ detail: 'one or more seats are not available' });
    else if (err instanceof TicketLimitReached) res.status(409).json({ detail: err.message });
    else throw err;
  }
}

async function paymentSucceeded(req: Request, res: Response) {
  const body = PaymentWebhook.parse(req.body);
  try {
    res.json(await confirmOrder(body.hold_id, body.payment_id));
  } catch (err) {
    if (err instanceof HoldNotActive) res.status(409).json({ detail: 'hold expired or already used' });
    else throw err;
  }
}
