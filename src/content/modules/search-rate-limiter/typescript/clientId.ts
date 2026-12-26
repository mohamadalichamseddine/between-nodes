import type { Request } from 'express';

/** Who is calling: their API key, or their IP address when they send none. */
export interface ClientId {
  kind: 'key' | 'ip';
  value: string;
}

export function clientId(req: Request): ClientId {
  const apiKey = req.headers['X-Api-Key'];
  if (typeof apiKey === 'string' && apiKey.length > 0) {
    return { kind: 'key', value: apiKey };
  }
  return { kind: 'ip', value: req.ip ?? 'unknown' };
}
