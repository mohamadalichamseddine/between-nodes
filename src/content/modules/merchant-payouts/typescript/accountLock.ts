import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SharedStore } from './sharedStore';

export interface LockTimes { ttl: number; wait: number; retry: number }

export interface AccountLock {
  /** Returns false when the lock was no longer ours. */
  release(): Promise<boolean>;
}

/** Locks a payout account, waiting for its turn. Returns null when the turn didn't come in time. */
export async function lockAccount(
  store: SharedStore, accountId: string, times: LockTimes,
): Promise<AccountLock | null> {
  const key = `payout:lock:${accountId}`;
  const owner = randomUUID();
  const giveUpAt = Date.now() + times.wait;

  while (!(await store.create(key, owner, times.ttl))) {
    if (Date.now() >= giveUpAt) return null;
    await sleep(times.retry);
  }
  return { release: () => store.deleteIfEqual(key, owner) };
}
