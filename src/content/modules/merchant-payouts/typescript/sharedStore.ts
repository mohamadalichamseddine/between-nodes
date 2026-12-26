import type Redis from 'ioredis';

const DELETE_IF_EQUAL = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
return redis.call('DEL', KEYS[1])
`;

/** The few things this service does with Redis, which all its instances share. */
export class SharedStore {
  constructor(private readonly redis: Redis) {}

  read(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async write(key: string, value: string, ttl?: number): Promise<void> {
    if (ttl === undefined) await this.redis.set(key, value);
    else await this.redis.set(key, value, 'PX', ttl);
  }

  /** Writes the key unless it already exists. Returns whether it was written. */
  async create(key: string, value: string, ttl: number): Promise<boolean> {
    const reply = await this.redis.set(key, value, 'PX', ttl, 'NX');
    return reply === 'OK';
  }

  /** Deletes the key if it still holds this value. Returns whether it was deleted. */
  async deleteIfEqual(key: string, value: string): Promise<boolean> {
    const deleted = await this.redis.eval(DELETE_IF_EQUAL, 1, key, value);
    return deleted === 1;
  }
}
