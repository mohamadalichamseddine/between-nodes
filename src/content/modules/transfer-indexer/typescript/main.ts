import { JsonRpcProvider } from 'ethers';
import Redis from 'ioredis';
import { MongoClient } from 'mongodb';
import { BalanceCache } from './balanceCache';
import { MongoCursorStore } from './cursorStore';
import { env } from './env';
import { ensureIndexes } from './indexes';
import { logger } from './logger';
import { TransferIndexer } from './transferIndexer';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const provider = new JsonRpcProvider(env.RPC_URL, undefined, {
    cacheTimeout: -1, // always ask the provider: ethers may not reuse an earlier answer
    batchMaxCount: 1, // send every call as a request of its own
  });
  const mongo = await MongoClient.connect(env.MONGO_URL);
  const db = mongo.db();
  const redis = new Redis(env.REDIS_URL);
  await ensureIndexes(db);

  const cursor = new MongoCursorStore(db, env.START_BLOCK);
  const indexer = new TransferIndexer(provider, db, cursor, new BalanceCache(redis), {
    token: env.TOKEN_ADDRESS,
    batchSize: env.BATCH_SIZE,
    confirmations: env.CONFIRMATIONS,
  });

  for (;;) {
    try {
      const blocks = await indexer.runOnce();
      if (blocks === 0) await sleep(4_000);
    } catch (err) {
      logger.error({ err }, 'batch failed, trying again');
      await sleep(4_000);
    }
  }
}

main().catch((err) => {
  logger.fatal({ err }, 'indexer crashed');
  process.exit(1);
});
