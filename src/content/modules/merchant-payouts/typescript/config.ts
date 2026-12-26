const ms = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

/** Settings from environment variables. All times are in milliseconds. */
export const config = {
  port: Number(process.env.PORT ?? 3000),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  bankUrl: process.env.BANK_URL ?? 'https://core.bank.example',
  gatewayUrls: (process.env.GATEWAY_URLS
    ?? 'https://gw-1.bank.example,https://gw-2.bank.example,https://gw-3.bank.example').split(','),
  signingKey: process.env.SIGNING_KEY ?? 'only-for-development',

  lock: {
    ttl: ms('LOCK_TTL_MS', 8_000),     // a crashed instance frees the account after this long
    wait: ms('LOCK_WAIT_MS', 12_000),  // how long a payout waits for its turn
    retry: ms('LOCK_RETRY_MS', 100),
  },
  bankTimeout: ms('BANK_TIMEOUT_MS', 3_000),
  gatewayTimeout: ms('GATEWAY_TIMEOUT_MS', 20_000),
  resultTtl: ms('RESULT_TTL_MS', 24 * 60 * 60 * 1000),
};
