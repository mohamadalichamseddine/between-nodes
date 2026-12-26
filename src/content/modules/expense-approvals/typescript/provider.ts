/** The payment provider, which moves the money to an employee's bank account. */
import { config } from './config';

/** Pays an employee. Throws an error if the provider refuses or doesn't answer in time. */
export async function pay(employeeId: number, amountCents: number, key: string): Promise<void> {
  const response = await fetch(`${config.providerUrl}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ recipient: `employee-${employeeId}`, amount_cents: amountCents }),
    signal: AbortSignal.timeout(config.providerTimeout),
  });
  if (!response.ok) throw new Error(`the provider answered ${response.status}`);
}
