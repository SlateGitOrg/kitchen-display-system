import { afterAll, describe, expect, it } from 'vitest';
import { MongoClient, type Collection } from 'mongodb';
import { MINI_KITCHEN } from './fixtures.js';
import { MemoryServiceRepo, MongoServiceRepo, type ServiceRepo } from '../src/server/repo/index.js';
import { newServiceDoc, type ServiceDoc } from '../src/core/types.js';

/** The behaviour every ServiceRepo must have, run against each implementation. */
function contract(name: string, make: () => Promise<ServiceRepo>) {
  describe(`ServiceRepo contract: ${name}`, () => {
    const fresh = (id: string): ServiceDoc => newServiceDoc(id, MINI_KITCHEN);

    it('returns null for a night that was never saved', async () => {
      const repo = await make();
      expect(await repo.load('missing')).toBeNull();
    });

    it('creates a document at version 1 and loads it back', async () => {
      const repo = await make();
      const doc = fresh('night-a');
      expect(await repo.save(doc, 0)).toBe(1);
      const loaded = await repo.load('night-a');
      expect(loaded).toMatchObject({ id: 'night-a', version: 1, counter: 0 });
      expect(loaded?.timelines).toEqual(doc.timelines);
    });

    it('rejects a second create of the same night', async () => {
      const repo = await make();
      expect(await repo.save(fresh('night-b'), 0)).toBe(1);
      expect(await repo.save(fresh('night-b'), 0)).toBeNull();
    });

    it('rejects a stale version and keeps the stored document', async () => {
      const repo = await make();
      await repo.save(fresh('night-c'), 0);
      const first = (await repo.load('night-c')) as ServiceDoc;
      expect(await repo.save({ ...first, counter: 5 }, 1)).toBe(2);
      expect(await repo.save({ ...first, counter: 9 }, 1)).toBeNull();
      expect((await repo.load('night-c'))?.counter).toBe(5);
    });

    it('hands out private copies', async () => {
      const repo = await make();
      await repo.save(fresh('night-d'), 0);
      const a = (await repo.load('night-d')) as ServiceDoc;
      a.eightySixed.push('steak');
      expect((await repo.load('night-d'))?.eightySixed).toEqual([]);
    });

    it('lets exactly one of two concurrent writers win', async () => {
      const repo = await make();
      await repo.save(fresh('night-e'), 0);
      const doc = (await repo.load('night-e')) as ServiceDoc;
      const results = await Promise.all([
        repo.save({ ...doc, counter: 1 }, 1),
        repo.save({ ...doc, counter: 2 }, 1),
      ]);
      expect(results.filter((r) => r === 2)).toHaveLength(1);
      expect(results.filter((r) => r === null)).toHaveLength(1);
    });
  });
}

contract('memory', async () => new MemoryServiceRepo());

type Stored = Omit<ServiceDoc, 'id'> & { _id: string };

/**
 * A stand-in for the three Collection calls the Mongo adapter makes. Each call yields to the
 * event loop first, so concurrent saves really interleave; each then applies atomically, as a
 * single-document operation does in MongoDB (duplicate `_id` raises error code 11000).
 */
function fakeCollection(): Collection<Stored> {
  const rows = new Map<string, Stored>();
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const fake = {
    async findOne(filter: { _id: string }) {
      await tick();
      const row = rows.get(filter._id);
      return row ? structuredClone(row) : null;
    },
    async insertOne(row: Stored) {
      await tick();
      if (rows.has(row._id))
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      rows.set(row._id, structuredClone(row));
    },
    async replaceOne(filter: { _id: string; version: number }, row: Stored) {
      await tick();
      const current = rows.get(filter._id);
      if (!current || current.version !== filter.version) return { matchedCount: 0 };
      rows.set(row._id, structuredClone(row));
      return { matchedCount: 1 };
    },
  };
  return fake as unknown as Collection<Stored>;
}

contract('mongo adapter on a fake collection', async () => new MongoServiceRepo(fakeCollection()));

describe('MongoServiceRepo error handling', () => {
  it('lets errors other than a duplicate key through', async () => {
    const collection = {
      insertOne: () => Promise.reject(Object.assign(new Error('network'), { code: 6 })),
    } as unknown as Collection<Stored>;
    await expect(
      new MongoServiceRepo(collection).save(newServiceDoc('night-z', MINI_KITCHEN), 0),
    ).rejects.toThrow('network');
  });
});

const mongoUrl = process.env.MONGO_URL;
if (mongoUrl) {
  const client = new MongoClient(mongoUrl);
  const dbName = `kds_contract_${process.pid}`;
  contract('mongo', async () => {
    await client.connect();
    const collection = client
      .db(dbName)
      .collection<Omit<ServiceDoc, 'id'> & { _id: string }>(
        `c${Date.now()}${Math.random().toString(36).slice(2)}`,
      );
    return new MongoServiceRepo(collection);
  });
  afterAll(async () => {
    await client.db(dbName).dropDatabase();
    await client.close();
  });
} else {
  describe('ServiceRepo contract: mongo', () => {
    it.skip('runs only when MONGO_URL is set', () => {});
  });
}
