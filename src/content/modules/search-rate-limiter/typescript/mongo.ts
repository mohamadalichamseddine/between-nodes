import { MongoClient, type Db } from 'mongodb';
import { config } from './config';

const client = new MongoClient(config.mongoUrl);

export async function connectMongo(): Promise<void> {
  await client.connect();
}

export function getDb(): Db {
  return client.db();
}
