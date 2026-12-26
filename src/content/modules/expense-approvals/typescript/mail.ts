/** Emails, sent by another service of the company. */
import { config } from './config';

export async function sendMail(employeeId: number, text: string): Promise<void> {
  await fetch(`${config.mailUrl}/emails`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employee_id: employeeId, text }),
    signal: AbortSignal.timeout(2_000),
  });
}
