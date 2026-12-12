import type { ServiceDoc } from '../../core/types.js';

/**
 * Storage for service documents. One document holds a whole service night, so every change is a
 * compare-and-set on `version`: it only lands if nobody else saved since the caller loaded.
 */
export interface ServiceRepo {
  /** A private copy of the stored document, or null if the night has no document yet. */
  load(id: string): Promise<ServiceDoc | null>;
  /**
   * Store `doc` if the stored version equals `expectedVersion` (0 when nothing is stored yet).
   * Returns the new stored version, or null when the version moved and nothing was written.
   */
  save(doc: ServiceDoc, expectedVersion: number): Promise<number | null>;
}
