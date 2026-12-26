import type { SignedInstruction } from './bank';
import { GatewayError, type Gateway } from './gateways';

export type Answer =
  | { gateway: string; accepted: true }
  | { gateway: string; accepted: false; code: string };

/** Sends the instruction through every gateway and reports what each one answered. */
export async function submit(
  gateways: Gateway[], instruction: SignedInstruction, timeout: number,
): Promise<Answer[]> {
  const results = await Promise.allSettled(
    gateways.map((gateway) => atMost(timeout, gateway.send(instruction))),
  );
  return results.map((result, i) => toAnswer(gateways[i]!.name, result));
}

function atMost<T>(timeout: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GatewayError('GATEWAY_TIMEOUT')), timeout);
  });
  return Promise.race([work, tooLate]).finally(() => clearTimeout(timer));
}

function toAnswer(gateway: string, result: PromiseSettledResult<string>): Answer {
  if (result.status === 'fulfilled') return { gateway, accepted: true };

  const code = result.reason instanceof GatewayError ? result.reason.code : 'CONNECTION_LOST';
  // Another gateway was faster: the bank already has this very instruction.
  if (code === 'DUPLICATE_INSTRUCTION') return { gateway, accepted: true };
  return { gateway, accepted: false, code };
}
