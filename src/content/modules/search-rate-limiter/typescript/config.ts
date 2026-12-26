export const config = {
  port: Number(process.env.PORT ?? 3000),
  mongoUrl: process.env.MONGO_URL ?? 'mongodb://localhost:27017/search',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
};

export type StrategyName = 'fixed' | 'token';

export interface RateLimitConfig {
  limit: number;        // requests per window for a client with an API key
  anonLimit: number;    // requests per window for a client without one
  windowSec: number;
  exemptKeys: string[]; // partners, never limited
  strategy: StrategyName;
}

export function loadRateLimitConfig(): RateLimitConfig {
  return {
    limit: Number(process.env.SEARCH_RATE_LIMIT ?? 60),
    anonLimit: Number(process.env.SEARCH_ANON_LIMIT ?? 10),
    windowSec: Number(process.env.SEARCH_RATE_WINDOW_SEC ?? 60),
    exemptKeys: (process.env.RATE_LIMIT_EXEMPT_KEYS ?? '').split(',').map((k) => k.trim()).filter(Boolean),
    strategy: (process.env.RATE_LIMIT_STRATEGY ?? 'fixed') as StrategyName,
  };
}
