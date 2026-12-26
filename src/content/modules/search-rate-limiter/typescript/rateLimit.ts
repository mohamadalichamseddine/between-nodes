import type { RequestHandler } from 'express';
import { clientId } from './clientId';
import type { RateLimitConfig } from './config';
import { logger } from './logger';
import { createRedis } from './redis';
import { createLimiter } from './strategies';

/** Counts each client's requests and refuses the ones over the limit. */
export function rateLimit(cfg: RateLimitConfig): RequestHandler {
  const redis = createRedis();
  const limiter = createLimiter(cfg.strategy, redis);

  return async (req, res, next) => {
    // Our partners are never limited.
    if (cfg.exemptKeys.includes(req.get('X-Api-Key') ?? '')) {
      return next();
    }

    const id = clientId(req);
    const limit = id.kind === 'key' ? cfg.limit : cfg.anonLimit;
    const key = `rl:${id.kind}:${id.value}`;

    try {
      const { count, resetMs } = await limiter.hit(key, cfg.windowSec);
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - count)));

      if (count > limit) {
        res.setHeader('Retry-After', String(resetMs));
        res.status(429).json({ error: 'rate_limited' });
        return;
      }
    } catch (err) {
      logger.warn({ err, key }, 'rate limiter unavailable, serving the request anyway');
    }
    next();
  };
}
