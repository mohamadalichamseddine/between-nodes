import Redis from 'ioredis';
import { config } from './config';
import { logger } from './logger';

/** Opens a new Redis connection. */
export function createRedis(url: string = config.redisUrl): Redis {
  const client = new Redis(url, { maxRetriesPerRequest: 0 }); // connection lost: fail at once
  client.on('error', (err) => logger.warn({ err }, 'redis connection error'));
  return client;
}
