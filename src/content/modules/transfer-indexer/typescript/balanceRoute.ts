import { getAddress } from 'ethers';
import { Router } from 'express';
import type { Db, Decimal128 } from 'mongodb';
import type { BalanceCache } from './balanceCache';

export function balanceRoute(db: Db, cache: BalanceCache): Router {
  const router = Router();

  router.get('/balances/:address', async (req, res) => {
    const address = getAddress(req.params.address);
    const cached = await cache.get(address);
    if (cached !== null) {
      res.json({ address, balance: cached.toString() });
      return;
    }

    const doc = await db.collection('balances').findOne({ address });
    const balance = doc ? BigInt((doc.balance as Decimal128).toString()) : 0n;
    await cache.set(address, balance);
    res.json({ address, balance: balance.toString() });
  });

  return router;
}
