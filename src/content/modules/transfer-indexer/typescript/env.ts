import { z } from 'zod';

const schema = z.object({
  RPC_URL: z.string(),
  MONGO_URL: z.string(),
  REDIS_URL: z.string(),
  TOKEN_ADDRESS: z.string(),
  START_BLOCK: z.coerce.number().int().nonnegative(),
  BATCH_SIZE: z.coerce.number().int().positive().default(500),
  CONFIRMATIONS: z.coerce.number().int().nonnegative().default(12),
  PORT: z.coerce.number().int().default(3000),
});

export const env = schema.parse(process.env);
