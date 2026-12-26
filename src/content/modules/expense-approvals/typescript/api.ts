/** HTTP routes of expense-service (Express). It runs as 6 instances behind the API gateway. */
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { raiseBudget, report } from './budgets';
import { NotWaiting, OverBudget, approve, reject } from './decisions';
import { TooManyWaiting, find, submit } from './expenses';

const NewExpense = z.object({ employee_id: z.number().int(), amount_cents: z.number().int(), description: z.string() });
const Manager = z.object({ manager_id: z.number().int() });
const Raise = z.object({ manager_id: z.number().int(), extra_cents: z.number().int() });

const app = express();
app.use(express.json());
app.post('/teams/:id/expenses', submitExpense);
app.get('/expenses/:id', showExpense);
app.post('/expenses/:id/approve', approveExpense);
app.post('/expenses/:id/reject', rejectExpense);
app.post('/teams/:id/budget/raise', raiseTeamBudget);
app.get('/teams/:id/report', teamReport);
app.listen(Number(process.env.PORT ?? 8080));

type WithId = Request<{ id: string }>;

async function submitExpense(req: WithId, res: Response) {
  const body = NewExpense.parse(req.body);
  try {
    const id = await submit(Number(req.params.id), body.employee_id, body.amount_cents, body.description);
    res.status(201).json({ id });
  } catch (err) {
    if (!(err instanceof TooManyWaiting)) throw err;
    res.status(409).json({ detail: 'you already have 5 expenses waiting' });
  }
}

async function showExpense(req: WithId, res: Response) {
  const expense = await find(Number(req.params.id));
  if (!expense) res.status(404).json({ detail: 'no such expense' });
  else res.json(expense);
}

async function approveExpense(req: WithId, res: Response) {
  const body = Manager.parse(req.body);
  try {
    await approve(Number(req.params.id), body.manager_id);
    res.status(204).end();
  } catch (err) {
    if (err instanceof NotWaiting) res.status(409).json({ detail: 'already decided' });
    else if (err instanceof OverBudget) res.status(409).json({ detail: 'not enough budget left' });
    else throw err;
  }
}

async function rejectExpense(req: WithId, res: Response) {
  const body = Manager.parse(req.body);
  try {
    await reject(Number(req.params.id), body.manager_id);
    res.status(204).end();
  } catch (err) {
    if (!(err instanceof NotWaiting)) throw err;
    res.status(409).json({ detail: 'already decided' });
  }
}

async function raiseTeamBudget(req: WithId, res: Response) {
  const body = Raise.parse(req.body);
  res.json({ limit_cents: await raiseBudget(Number(req.params.id), body.extra_cents, body.manager_id) });
}

async function teamReport(req: WithId, res: Response) {
  res.json(await report(Number(req.params.id)));
}
