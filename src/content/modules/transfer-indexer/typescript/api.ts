import express from 'express';
import Redis from 'ioredis';
import { MongoClient } from 'mongodb';
import { BalanceCache } from './balanceCache';
import { balanceRoute } from './balanceRoute';
import { env } from './env';
import { logger } from './logger';

/** The Balance API: a separate service from the indexer, with its own instances. */
async function main() {
  const mongo = await MongoClient.connect(env.MONGO_URL);
  const app = express();
  app.use(balanceRoute(mongo.db(), new BalanceCache(new Redis(env.REDIS_URL))));
  app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'balance API is listening'));
}

main().catch((err) => {
  logger.fatal({ err }, 'balance API could not start');
  process.exit(1);
});
