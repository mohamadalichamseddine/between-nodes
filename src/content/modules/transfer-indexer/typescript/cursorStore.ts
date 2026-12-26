import type Redis from 'ioredis';
import type { Db } from 'mongodb';

/** Remembers how far the indexer got. */
export interface CursorStore {
  /** The last block that was processed for `key`, or startBlock - 1 when there is none yet. */
  get(key: string): Promise<number>;
  set(key: string, block: number): Promise<void>;
}

type CursorDoc = { _id: string; block: number; updatedAt: Date };

export class MongoCursorStore implements CursorStore {
  constructor(private readonly db: Db, private readonly startBlock: number) {}

  async get(key: string): Promise<number> {
    const doc = await this.db.collection<CursorDoc>('cursors').findOne({ _id: key });
    return doc?.block ?? this.startBlock - 1;
  }

  async set(key: string, block: number): Promise<void> {
    await this.db
      .collection<CursorDoc>('cursors')
      .updateOne({ _id: key }, { $set: { block, updatedAt: new Date() } }, { upsert: true });
  }
}

export class RedisCursorStore implements CursorStore {
  constructor(private readonly redis: Redis, private readonly startBlock: number) {}

  async get(key: string): Promise<number> {
    const raw = await this.redis.get(`cursor:${key}`);
    return raw === null ? this.startBlock - 1 : Number(raw);
  }

  async set(key: string, block: number): Promise<void> {
    await this.redis.set(`cursor:${key}`, String(block));
  }
}

export class MemoryCursorStore implements CursorStore {
  private readonly blocks = new Map<string, number>();

  constructor(private readonly startBlock: number) {}

  async get(key: string): Promise<number> {
    return this.blocks.get(key) ?? this.startBlock - 1;
  }

  async set(key: string, block: number): Promise<void> {
    this.blocks.set(key, block);
  }
}
