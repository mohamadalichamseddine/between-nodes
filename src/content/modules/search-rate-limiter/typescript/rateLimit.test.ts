import Redis from 'ioredis';
import request from 'supertest';
import { buildApp } from './app';

jest.mock('ioredis', () => require('ioredis-mock'));
jest.mock('./search', () => ({ searchRouter: (_req: any, res: any) => res.json({ results: [] }) }));

describe('rate limiting on /v1/search', () => {
  const redis = new Redis();

  beforeEach(async () => {
    process.env.SEARCH_RATE_LIMIT = '3';
    process.env.SEARCH_ANON_LIMIT = '3';
    process.env.SEARCH_RATE_WINDOW_SEC = '60';
    process.env.RATE_LIMIT_EXEMPT_KEYS = 'partner-1';
    await redis.flushall();
  });

  it('returns 429 once a key goes over the limit', async () => {
    const app = buildApp();
    for (let i = 0; i < 3; i++) {
      await request(app).get('/v1/search?q=lamp').set('X-Api-Key', 'k1').expect(200);
    }
    const res = await request(app).get('/v1/search?q=lamp').set('X-Api-Key', 'k1');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('lets requests through again after the window resets', async () => {
    const app = buildApp();
    for (let i = 0; i < 4; i++) {
      await request(app).get('/v1/search?q=lamp').set('X-Api-Key', 'k2');
    }
    await redis.flushall(); // the window is over
    await request(app).get('/v1/search?q=lamp').set('X-Api-Key', 'k2').expect(200);
  });

  it('never limits partners', async () => {
    const app = buildApp();
    for (let i = 0; i < 10; i++) {
      await request(app).get('/v1/search?q=lamp').set('X-Api-Key', 'partner-1').expect(200);
    }
  });
});
