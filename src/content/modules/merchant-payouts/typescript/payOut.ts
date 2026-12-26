import { lockAccount } from './accountLock';
import { sign, type Bank } from './bank';
import { config } from './config';
import type { Gateway } from './gateways';
import { logger } from './logger';
import type { PayoutNumbers } from './payoutNumbers';
import type { SharedStore } from './sharedStore';
import { submit } from './submit';

export interface PayoutRequest {
  merchantId: string;
  accountId: string;
  amountCents: number;
  reason: string;
  /** Chosen by the caller, who sends the same one again when repeating a request. */
  requestKey: string;
}

export type PayoutResult =
  | { status: 'sent'; number: number; feeCents: number }
  | { status: 'not_sent'; code: string };

export interface Services {
  store: SharedStore;
  numbers: PayoutNumbers;
  bank: Bank;
  gateways: Gateway[];
}

/** Pays a merchant from its payout account. */
export async function payOut(services: Services, request: PayoutRequest): Promise<PayoutResult> {
  const { store, numbers, bank, gateways } = services;
  const { accountId, amountCents, reason } = request;
  const log = logger.child({ accountId, requestKey: request.requestKey });

  // A repeated request gets the result of the first one.
  const resultKey = `payout:result:${request.merchantId}:${request.requestKey}`;
  const earlier = await store.read(resultKey);
  if (earlier) return JSON.parse(earlier) as PayoutResult;

  // One payout at a time per account, across all instances.
  const lock = await lockAccount(store, accountId, config.lock);
  if (!lock) return { status: 'not_sent', code: 'ACCOUNT_BUSY' };

  try {
    const number = await numbers.take(accountId);

    let feeCents: number;
    try {
      feeCents = await bank.quoteFee(amountCents);
    } catch (err) {
      log.warn({ err, number }, 'no fee quote, payout stopped');
      await numbers.giveBack(accountId, number);
      return { status: 'not_sent', code: 'NO_FEE_QUOTE' };
    }

    const instruction = sign({ accountId, number, amountCents, feeCents, reason }, config.signingKey);
    const answers = await submit(gateways, instruction, config.gatewayTimeout);
    log.info({ number, answers }, 'payout submitted');

    const refusal = answers.find((answer) => !answer.accepted);
    if (refusal && !answers.some((answer) => answer.accepted)) {
      await numbers.giveBack(accountId, number);
      return { status: 'not_sent', code: refusal.code };
    }

    const result: PayoutResult = { status: 'sent', number, feeCents };
    await store.write(resultKey, JSON.stringify(result), config.resultTtl);
    return result;
  } finally {
    const wasOurs = await lock.release();
    if (!wasOurs) log.warn('the account lock had already expired');
  }
}
