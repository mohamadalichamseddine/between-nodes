/** Settings, from environment variables. */
export const config = {
  primaryUrl: process.env.PRIMARY_URL ?? 'postgresql://app@pg-1/expenses',
  replicaUrl: process.env.REPLICA_URL ?? 'postgresql://app@pg-2/expenses',
  providerUrl: process.env.PROVIDER_URL ?? 'https://api.payments.example',
  providerTimeout: Number(process.env.PROVIDER_TIMEOUT_MS ?? 10_000), // milliseconds
  mailUrl: process.env.MAIL_URL ?? 'http://mail-service',
  maxWaiting: 5, // expenses one employee may have waiting for a decision
  batchSize: 10, // expenses paid back in one go
};
