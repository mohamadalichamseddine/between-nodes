import express, { type Express } from 'express';
import { z } from 'zod';
import { payOut, type Services } from './payOut';

const Body = z.object({
  merchantId: z.string().min(1),
  accountId: z.string().min(1),
  amountCents: z.number().int().positive(),
  reason: z.string().max(140),
});

export function buildApi(services: Services): Express {
  const api = express();
  api.use(express.json());

  api.post('/payouts', async (req, res) => {
    const body = Body.safeParse(req.body);
    const requestKey = req.get('Idempotency-Key');
    if (!body.success || !requestKey) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    const result = await payOut(services, { ...body.data, requestKey });
    res.status(result.status === 'sent' ? 201 : 409).json(result);
  });

  return api;
}
