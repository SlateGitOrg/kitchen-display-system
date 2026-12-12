import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { MemoryServiceRepo, MongoServiceRepo, type ServiceRepo } from './repo/index.js';
import type { ServiceDoc } from '../core/types.js';

const here = dirname(fileURLToPath(import.meta.url));

async function openRepo(): Promise<ServiceRepo> {
  const url = process.env.MONGO_URL;
  if (!url) return new MemoryServiceRepo();
  const client = await new MongoClient(url).connect();
  const collection = client
    .db(process.env.MONGO_DB ?? 'kitchen')
    .collection<Omit<ServiceDoc, 'id'> & { _id: string }>('services');
  return new MongoServiceRepo(collection);
}

const repo = await openRepo();
const startedAt = Date.now();
const api = createApp({ repo, clock: () => Math.floor((Date.now() - startedAt) / 1000) });

const server = express();
server.use(api);
// After `npm run build` the client sits at dist/client, two levels above dist/server/server.
const client = resolve(here, '../../client');
if (existsSync(client)) server.use(express.static(client));

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`kitchen-display-system listening on http://localhost:${port}`);
});
