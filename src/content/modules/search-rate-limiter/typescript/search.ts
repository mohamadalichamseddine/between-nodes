import { Router } from 'express';
import { getDb } from './mongo';

export const searchRouter = Router();

searchRouter.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      res.status(400).json({ error: 'missing_query' });
      return;
    }
    const results = await getDb()
      .collection('products')
      .find({ $text: { $search: q } }, { projection: { score: { $meta: 'textScore' } } })
      .sort({ score: { $meta: 'textScore' } })
      .limit(20)
      .toArray();
    res.json({ results });
  } catch (err) {
    next(err);
  }
});
