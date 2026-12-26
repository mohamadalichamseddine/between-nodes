import type Redis from 'ioredis';

const key = (address: string) => `bal:${address.toLowerCase()}`;
export const BALANCE_TTL_SECONDS = 300;

/** A copy of the balances in Redis, so the Balance API doesn't ask MongoDB every time. */
export class BalanceCache {
  constructor(private readonly redis: Redis) {}

  async get(address: string): Promise<bigint | null> {
    const raw = await this.redis.get(key(address));
    return raw === null ? null : BigInt(raw);
  }

  async set(address: string, balance: bigint): Promise<void> {
    await this.redis.set(key(address), balance.toString(), 'NX');
  }

  async invalidateMany(addresses: string[]): Promise<void> {
    if (addresses.length === 0) return;
    await this.redis.del(...addresses.map(key));
  }
}
