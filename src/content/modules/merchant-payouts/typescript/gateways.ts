import type { SignedInstruction } from './bank';

/** A refusal, with the bank's code, such as INSUFFICIENT_FUNDS. */
export class GatewayError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** One of the bank's entrances. They all lead to the same accounts. */
export interface Gateway {
  readonly name: string;
  /** Sends a payout to the bank and returns the bank's reference for it. */
  send(instruction: SignedInstruction): Promise<string>;
}

export class HttpGateway implements Gateway {
  readonly name: string;

  constructor(private readonly url: string) {
    this.name = new URL(url).hostname;
  }

  async send({ body, signature }: SignedInstruction): Promise<string> {
    const response = await fetch(`${this.url}/instructions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
      body,
    });
    const answer = await response.json() as { reference: string; error?: string };
    if (answer.error) throw new GatewayError(answer.error);
    return answer.reference;
  }
}
