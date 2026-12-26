import { createHmac } from 'node:crypto';

export interface Instruction {
  accountId: string;
  number: number;
  amountCents: number;
  feeCents: number;
  reason: string;
}

export interface SignedInstruction { body: string; signature: string }

/** The same instruction always gets the same signature. */
export function sign(instruction: Instruction, key: string): SignedInstruction {
  const body = JSON.stringify(instruction);
  return { body, signature: createHmac('sha256', key).update(body).digest('hex') };
}

/** Questions to the bank. Asking changes nothing there. */
export interface Bank {
  nextNumber(accountId: string): Promise<number>;
  quoteFee(amountCents: number): Promise<number>;
}

export class HttpBank implements Bank {
  constructor(private readonly url: string, private readonly timeout: number) {}

  async nextNumber(accountId: string): Promise<number> {
    const { next } = await this.get<{ next: number }>(`/accounts/${accountId}/next-number`);
    return next;
  }

  async quoteFee(amountCents: number): Promise<number> {
    const { feeCents } = await this.get<{ feeCents: number }>(`/fees?amount=${amountCents}`);
    return feeCents;
  }

  private async get<T>(path: string): Promise<T> {
    const response = await fetch(this.url + path, { signal: AbortSignal.timeout(this.timeout) });
    if (!response.ok) throw new Error(`The bank answered ${response.status} to ${path}`);
    return await response.json() as T;
  }
}
