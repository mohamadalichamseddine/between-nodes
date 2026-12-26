import { getAddress, id as topicId, type JsonRpcProvider, type Log } from 'ethers';
import { Decimal128, type Db } from 'mongodb';
import type { BalanceCache } from './balanceCache';
import type { CursorStore } from './cursorStore';
import { logger } from './logger';
import { formatAmount } from './units';

const TRANSFER_TOPIC = topicId('Transfer(address,address,uint256)');

export interface IndexerConfig {
  token: string;
  batchSize: number;
  confirmations: number;
}

export interface TransferEvent {
  txHash: string;
  logIndex: number;
  blockNumber: number;
  timestamp: number;
  from: string;
  to: string;
  amount: string; // in the token's smallest unit, as a decimal string
}

export class TransferIndexer {
  constructor(
    private readonly provider: JsonRpcProvider,
    private readonly db: Db,
    private readonly cursor: CursorStore,
    private readonly cache: BalanceCache,
    private readonly config: IndexerConfig,
  ) {}

  /** Indexes one batch. Returns the number of blocks covered (0 when caught up). */
  async runOnce(): Promise<number> {
    const head = await this.provider.getBlockNumber();
    const safeHead = head - this.config.confirmations;
    const last = await this.cursor.get(this.config.token);
    const fromBlock = last + 1;
    const toBlock = Math.min(last + this.config.batchSize, safeHead);
    if (fromBlock > toBlock) return 0;

    const logs = await this.provider.getLogs({
      address: this.config.token,
      topics: [TRANSFER_TOPIC],
      fromBlock,
      toBlock,
    });

    const touched = new Set<string>();
    try {
      const events = await Promise.all(logs.map((log) => this.decode(log)));
      await Promise.all(events.map((evt) => this.apply(evt, touched)));
      await this.cache.invalidateMany([...touched]);
    } finally {
      await this.cursor.set(this.config.token, toBlock);
    }

    logger.info({ fromBlock, toBlock, logs: logs.length }, 'batch indexed');
    return toBlock - fromBlock + 1;
  }

  /** Turns a raw log into a transfer we can store. */
  private async decode(log: Log): Promise<TransferEvent> {
    const block = await this.provider.getBlock(log.blockNumber);
    return {
      txHash: log.transactionHash,
      logIndex: log.index,
      blockNumber: log.blockNumber,
      timestamp: block!.timestamp,
      from: getAddress('0x' + log.topics[1]!.slice(26)),
      to: getAddress('0x' + log.topics[2]!.slice(26)),
      amount: formatAmount(log.data),
    };
  }

  /** Stores the transfer once, then moves its amount between the two balances. */
  private async apply(evt: TransferEvent, touched: Set<string>): Promise<void> {
    await this.db.collection<TransferEvent>('transfers').updateOne(
      { txHash: evt.txHash, logIndex: evt.logIndex },
      { $setOnInsert: evt },
      { upsert: true },
    );

    const balances = this.db.collection('balances');
    const amount = Decimal128.fromString(evt.amount);
    const negated = Decimal128.fromString('-' + evt.amount);
    await balances.updateOne({ address: evt.from }, { $inc: { balance: negated } }, { upsert: true });
    await balances.updateOne({ address: evt.to }, { $inc: { balance: amount } }, { upsert: true });

    touched.add(evt.from);
    touched.add(evt.to);
  }
}
