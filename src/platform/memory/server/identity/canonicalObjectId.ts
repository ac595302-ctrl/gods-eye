import { createHash } from 'node:crypto';

/** The ID the store gives a record created from its canonical key (IntelRuntimeStore.upsertWorldMemoryObject:
 * `wmobj_` and the first 24 hex digits of the key's SHA-256). Producers that share a key use it to find the record
 * before writing, so they can keep another producer's label; reads go through getWorldMemoryObject, which follows
 * merge redirects. tests/countryIdentityAcrossProducers.test.ts checks it against the store. */
export function canonicalObjectId(canonicalKey: string) {
  return `wmobj_${createHash('sha256').update(canonicalKey).digest('hex').slice(0, 24)}`;
}
