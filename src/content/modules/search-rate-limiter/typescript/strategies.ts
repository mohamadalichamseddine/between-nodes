import type Redis from 'ioredis';
import type { StrategyName } from './config';

export interface HitResult {
  count: number;   // requests in the current window, including this one
  resetMs: number; // time until the window resets
}

export interface LimiterStrategy {
  hit(key: string, windowSec: number): Promise<HitResult>;
}

/** One counter per client and window. The window starts with the client's first request. */
export class FixedWindowLimiter implements LimiterStrategy {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowSec: number): Promise<HitResult> {
    const count = await this.redis.incr(key);
    if (count === 1) {
      this.redis.expire(key, windowSec);
    }
    const resetMs = await this.redis.pttl(key);
    return { count, resetMs };
  }
}

export class TokenBucketLimiter implements LimiterStrategy {
  async hit(_key: string, _windowSec: number): Promise<HitResult> {
    throw new Error('token bucket: not implemented yet');
  }
}

export function createLimiter(name: StrategyName, redis: Redis): LimiterStrategy {
  switch (name) {
    case 'fixed':
      return new FixedWindowLimiter(redis);
    case 'token':
      return new TokenBucketLimiter();
  }
}
