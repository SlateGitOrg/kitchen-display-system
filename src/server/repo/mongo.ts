import type { Collection } from 'mongodb';
import type { ServiceDoc } from '../../core/types.js';
import type { ServiceRepo } from './types.js';

type StoredDoc = Omit<ServiceDoc, 'id'> & { _id: string };

const DUPLICATE_KEY = 11000;

/** MongoDB adapter: one document per service night, `_id` is the service id. */
export class MongoServiceRepo implements ServiceRepo {
  constructor(private readonly collection: Collection<StoredDoc>) {}

  async load(id: string): Promise<ServiceDoc | null> {
    const found = await this.collection.findOne({ _id: id });
    if (!found) return null;
    const { _id, ...rest } = found;
    return { id: _id, ...rest };
  }

  async save(doc: ServiceDoc, expectedVersion: number): Promise<number | null> {
    const version = expectedVersion + 1;
    const { id, ...rest } = doc;
    const stored: StoredDoc = { _id: id, ...rest, version };
    if (expectedVersion === 0) {
      try {
        await this.collection.insertOne(stored);
        return version;
      } catch (err) {
        if ((err as { code?: number }).code === DUPLICATE_KEY) return null;
        throw err;
      }
    }
    const result = await this.collection.replaceOne({ _id: id, version: expectedVersion }, stored);
    return result.matchedCount === 1 ? version : null;
  }
}
