import type { Bank } from './bank';
import type { SharedStore } from './sharedStore';

/** Hands out payout numbers. Use it only while holding the account's lock. */
export class PayoutNumbers {
  constructor(private readonly store: SharedStore, private readonly bank: Bank) {}

  /** The number the bank expects next, or our own next number if we are further ahead. */
  async take(accountId: string): Promise<number> {
    const expected = await this.bank.nextNumber(accountId);
    const ours = Number(await this.store.read(this.key(accountId)) ?? 0);
    const number = Math.max(expected, ours);
    await this.store.write(this.key(accountId), String(number + 1));
    return number;
  }

  /** Frees the number of a payout that the bank never received. */
  async giveBack(accountId: string, number: number): Promise<void> {
    await this.store.write(this.key(accountId), String(number));
  }

  private key(accountId: string): string {
    return `payout:next-number:${accountId}`;
  }
}
