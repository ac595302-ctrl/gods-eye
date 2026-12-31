import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { AUTOMATIC_POLICY_REVIEWER, MAX_ATTEMPTS, RETRY_AFTER_MS, RETRIES_PER_RUN, STORAGE_FAILURE, retryStorageFailedProjections } from '../src/features/global-feed/server/canonical/storageFailureRetry';

// Operator profile, 25 Nov 2026: 15 automatically delivered articles had waited up to 8 days in "failed to enter Memory",
// 14 of them on storage errors while the disk was full. Storage failures of automatic deliveries now go in again on their own.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-storage-retry-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db;
const ingest = (suffix: string) => store.ingestCanonicalNewsObservation({
  provider: 'rss', producerId: `unified-news:retry-${suffix}`, externalId: `external-${suffix}`, url: `https://example.com/retry/${suffix}`,
  title: `Retry article ${suffix}`, summary: `Summary ${suffix}.`, content: `Evidence body ${suffix}.`, publisher: 'Example News',
  publishedAt: '2026-11-20T00:00:00.000Z', topic: 'world', storyKey: `retry-story-${suffix}`, metadata: { fixture: suffix },
});
const failWith = (message: string, run: () => void) => {
  const original = store.ingestWorldMemoryPacket.bind(store);
  store.ingestWorldMemoryPacket = () => { throw new Error(message); };
  try { assert.throws(run); } finally { store.ingestWorldMemoryPacket = original; }
};
const status = (id: string) => store.getCanonicalNewsProjectionDetail(id)!.item.projection;
try {
  assert.ok(STORAGE_FAILURE.test('database or disk is full') && STORAGE_FAILURE.test('unable to open database file') && !STORAGE_FAILURE.test('function is not iterable'));
  // Automatic deliveries that stop on the store, one on a code error, and an operator approval that stops on the store.
  const full = ingest('full'), cantOpen = ingest('cant-open'), codeError = ingest('code'), operator = ingest('operator');
  failWith('database or disk is full', () => store.reviewCanonicalNewsProjection(full.projection.id, { decision: 'approve', deliveryMode: 'automatic_policy', reason: 'Automatic delivery' }));
  failWith('unable to open database file', () => store.reviewCanonicalNewsProjection(cantOpen.projection.id, { decision: 'approve', deliveryMode: 'automatic_policy', reason: 'Automatic delivery' }));
  failWith('function is not iterable', () => store.reviewCanonicalNewsProjection(codeError.projection.id, { decision: 'approve', deliveryMode: 'automatic_policy', reason: 'Automatic delivery' }));
  failWith('database or disk is full', () => store.reviewCanonicalNewsProjection(operator.projection.id, { decision: 'approve', actor: 'operator', reason: 'Reviewed' }));
  for (const item of [full, cantOpen, codeError, operator]) assert.equal(status(item.projection.id).status, 'failed');
  assert.equal(status(full.projection.id).reviewedBy, AUTOMATIC_POLICY_REVIEWER);

  const failedAt = Math.max(...[full, cantOpen, codeError, operator].map((item) => Date.parse(status(item.projection.id).updatedAt)));
  assert.deepEqual(retryStorageFailedProjections(store, failedAt + 60_000), { checked: 4, retried: 0, projected: 0, failed: 0 }, 'not within ten minutes of the failure');
  const before = store.getWorldMemoryStatus().sourceCount;
  const result = retryStorageFailedProjections(store, failedAt + RETRY_AFTER_MS + 1);
  assert.deepEqual(result, { checked: 4, retried: 2, projected: 2, failed: 0 }, 'the two automatic storage failures go in');
  assert.equal(status(full.projection.id).status, 'projected');
  assert.equal(status(cantOpen.projection.id).status, 'projected');
  assert.equal(store.getWorldMemoryStatus().sourceCount, before + 2, 'one source each, nothing duplicated');
  assert.equal(status(codeError.projection.id).status, 'failed', 'a code error waits for review');
  assert.equal(status(operator.projection.id).status, 'failed', 'an operator approval is the operator\'s to retry');
  const events = store.getCanonicalNewsProjectionDetail(full.projection.id)!.events.map((event) => event.eventType);
  assert.deepEqual(events.slice(-3), ['retry_requested', 'projection_started', 'projected'], 'the retry is recorded on the projection');
  assert.deepEqual(retryStorageFailedProjections(store, failedAt + 2 * RETRY_AFTER_MS).retried, 0, 'recovered items are not retried again');

  // A storage error that persists stops after the attempt limit.
  const stubborn = ingest('stubborn');
  failWith('database or disk is full', () => store.reviewCanonicalNewsProjection(stubborn.projection.id, { decision: 'approve', deliveryMode: 'automatic_policy', reason: 'Automatic delivery' }));
  const original = store.ingestWorldMemoryPacket.bind(store);
  store.ingestWorldMemoryPacket = () => { throw new Error('database or disk is full'); };
  let clock = Date.parse(status(stubborn.projection.id).updatedAt);
  for (let attempt = 0; attempt < MAX_ATTEMPTS + 2; attempt++) { clock = Math.max(clock, Date.parse(status(stubborn.projection.id).updatedAt)) + RETRY_AFTER_MS + 1; retryStorageFailedProjections(store, clock); }
  store.ingestWorldMemoryPacket = original;
  assert.equal(status(stubborn.projection.id).attemptCount, MAX_ATTEMPTS, 'retries stop at the attempt limit');
  assert.equal(status(stubborn.projection.id).status, 'failed');
  assert.ok(RETRIES_PER_RUN <= 5, 'bounded per run');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Storage-failed automatic deliveries are retried after ten minutes, up to four attempts; code errors and operator approvals wait for review.');
