import RedisMock from 'ioredis-mock';
import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { BalanceCache } from './balanceCache';
import { MemoryCursorStore } from './cursorStore';
import { ALICE, BOB, CAROL, fakeProvider, TOKEN, transferLog } from './fixtures';
import { TransferIndexer } from './transferIndexer';

const cfg = { token: TOKEN, batchSize: 500, confirmations: 12 };

describe('TransferIndexer', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let cache: BalanceCache;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    client = await MongoClient.connect(mongod.getUri());
  });

  beforeEach(() => {
    db = client.db(`t${Date.now()}`);
    cache = new BalanceCache(new RedisMock());
  });

  afterAll(async () => {
    await client.close();
    await mongod.stop();
  });

  it('resumes from the saved position after a restart', async () => {
    const provider = fakeProvider({ head: 1_000, logs: [transferLog(10, 0, ALICE, BOB, 5n)] });
    const cursor = new MemoryCursorStore(0);

    await new TransferIndexer(provider, db, cursor, cache, cfg).runOnce();
    await new TransferIndexer(provider, db, cursor, cache, cfg).runOnce();

    expect(await cursor.get(TOKEN)).toBe(988);
  });

  it('replaying a range leaves the data unchanged', async () => {
    const provider = fakeProvider({
      head: 1_000,
      logs: [transferLog(10, 0, ALICE, BOB, 5n), transferLog(10, 1, BOB, CAROL, 2n)],
    });
    const cursor = new MemoryCursorStore(0);
    const indexer = new TransferIndexer(provider, db, cursor, cache, cfg);

    await indexer.runOnce();
    await cursor.set(TOKEN, -1); // as if we had crashed before saving the position
    await indexer.runOnce();

    expect(await db.collection('transfers').countDocuments()).toBe(2);
  });
});
