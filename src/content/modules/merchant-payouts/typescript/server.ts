import Redis from 'ioredis';
import { buildApi } from './api';
import { HttpBank } from './bank';
import { config } from './config';
import { HttpGateway } from './gateways';
import { logger } from './logger';
import { PayoutNumbers } from './payoutNumbers';
import { SharedStore } from './sharedStore';

const store = new SharedStore(new Redis(config.redisUrl));
const bank = new HttpBank(config.bankUrl, config.bankTimeout);
const api = buildApi({
  store,
  bank,
  numbers: new PayoutNumbers(store, bank),
  gateways: config.gatewayUrls.map((url) => new HttpGateway(url)),
});

api.listen(config.port, () => logger.info({ port: config.port }, 'payouts-service is ready'));
