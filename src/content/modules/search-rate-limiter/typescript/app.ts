import express from 'express';
import { loadRateLimitConfig } from './config';
import { errorHandler } from './errorHandler';
import { rateLimit } from './rateLimit';
import { searchRouter } from './search';

export function buildApp() {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => { res.json({ ok: true }); });
  // Read the limits on every request, so they can be changed without a redeploy.
  app.use('/v1/search', (req, res, next) => rateLimit(loadRateLimitConfig())(req, res, next));
  app.use('/v1/search', searchRouter);

  app.use(errorHandler);
  return app;
}
