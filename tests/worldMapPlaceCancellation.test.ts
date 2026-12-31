import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArticlePlaceService } from '../src/features/world-map/server/articlePlaceRoutes';

const item = { key: 'revision:rev1', revisionId: 'rev1', title: 'A report' };
const store = (): never => { throw Error('Unexpected fallback to the main thread'); };

test('a cancelled situation never submits a revision lookup', async () => {
  let reads = 0;
  const service = createArticlePlaceService({
    store, reads: () => ({ articlePlaces: async () => { reads++; return new Map(); } }),
  });
  await assert.rejects(service.places([item], AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(reads, 0);
});

test('a superseded map releases its Memory read without warming cities or reporting a storage failure', async t => {
  const request = new AbortController();
  const errors = t.mock.method(console, 'error', () => {});
  let loads = 0, received: AbortSignal | undefined;
  const service = createArticlePlaceService({
    store, reads: () => ({ articlePlaces: async (ids, signal?: AbortSignal) => {
      assert.deepEqual(ids, ['rev1']);
      received = signal;
      request.abort();
      throw request.signal.reason;
    } }),
    load: async () => { loads++; throw Error('Unexpected resolver'); },
  });
  await assert.rejects(service.places([item, { ...item, key: 'other' }], request.signal), { name: 'AbortError' });
  assert.equal(received, request.signal);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(loads, 0);
});

test('a cancelled warm-up never resolves an article or starts a second pass', async () => {
  const request = new AbortController();
  let warms = 0, resolutions = 0;
  const service = createArticlePlaceService({ store, load: async () => [
    { resolveArticlePlace: () => { resolutions++; throw Error('Unexpected resolver'); } },
    { newsCityGazetteerReady: () => false, releaseNewsCityGazetteer() {},
      async warmNewsCityGazetteer() { warms++; request.abort(); } },
  ] });
  await assert.rejects(service.places([{ key: 'test', title: 'Test' }], request.signal), { name: 'AbortError' });
  assert.equal(warms, 1);
  assert.equal(resolutions, 0);
});
