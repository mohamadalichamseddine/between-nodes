import { AbiCoder, id, zeroPadValue } from 'ethers';

export const TOKEN = '0x00000000000000000000000000000000000000Aa';
export const ALICE = '0x1111111111111111111111111111111111111111';
export const BOB = '0x2222222222222222222222222222222222222222';
export const CAROL = '0x3333333333333333333333333333333333333333';

/** A transfer as the chain reports it. Transfers in the same block share a transaction. */
export function transferLog(blockNumber: number, index: number, from: string, to: string, amount: bigint) {
  return {
    blockNumber,
    index,
    transactionHash: id(`tx-${blockNumber}`),
    topics: [id('Transfer(address,address,uint256)'), zeroPadValue(from, 32), zeroPadValue(to, 32)],
    data: AbiCoder.defaultAbiCoder().encode(['uint256'], [amount]),
  };
}

export function fakeProvider(opts: { head: number; logs: ReturnType<typeof transferLog>[] }) {
  return {
    getBlockNumber: async () => opts.head,
    getLogs: async (f: { fromBlock: number; toBlock: number }) =>
      opts.logs.filter((l) => l.blockNumber >= f.fromBlock && l.blockNumber <= f.toBlock),
    getBlock: async (n: number) => ({ number: n, timestamp: 1_700_000_000 + n * 12 }),
  } as any;
}
