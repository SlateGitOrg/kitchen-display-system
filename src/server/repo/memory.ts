import type { ServiceDoc } from '../../core/types.js';
import type { ServiceRepo } from './types.js';

export class MemoryServiceRepo implements ServiceRepo {
  private readonly docs = new Map<string, string>();

  async load(id: string): Promise<ServiceDoc | null> {
    const raw = this.docs.get(id);
    return raw === undefined ? null : (JSON.parse(raw) as ServiceDoc);
  }

  async save(doc: ServiceDoc, expectedVersion: number): Promise<number | null> {
    const raw = this.docs.get(doc.id);
    const stored = raw === undefined ? 0 : (JSON.parse(raw) as ServiceDoc).version;
    if (stored !== expectedVersion) return null;
    const version = expectedVersion + 1;
    this.docs.set(doc.id, JSON.stringify({ ...doc, version }));
    return version;
  }
}
