import { buildApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { connectMongo } from './mongo';

async function main() {
  await connectMongo();
  buildApp().listen(config.port, () => logger.info({ port: config.port }, 'public-api is listening'));
}

main().catch((err) => {
  logger.fatal({ err }, 'could not start');
  process.exit(1);
});
