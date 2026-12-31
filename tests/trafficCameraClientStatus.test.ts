import assert from 'node:assert/strict';
import { fetchPublicTrafficCameras } from '../src/features/world-map/runtime/geographic-data/publicTrafficCameraApi';

const original = globalThis.fetch;
const scope = new AbortController();
try {
  // GlobeView drops prior results on lost access. Preserve the HTTP status even
  // when an upstream error carries HTML instead of a JSON success response.
  for (const status of [401, 403, 429, 503]) {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/api/public-traffic-cameras?providers=west%2Ceast&limit=12');
      assert.equal(options?.signal, scope.signal);
      return new Response('<html>unavailable</html>', { status, headers: { 'Content-Type': 'text/html' } });
    };
    await assert.rejects(fetchPublicTrafficCameras({ providers: ['west', 'east'], limit: 12, signal: scope.signal }), {
      name: 'Error', status, message: `Public traffic camera fetch failed: ${status}`,
    });
  }
  const outage = new TypeError('offline');
  globalThis.fetch = async () => { throw outage; };
  await assert.rejects(fetchPublicTrafficCameras(), error => error === outage);

  const missingKey = { cameras: [], providers: [{ id: 'west', label: 'West', status: 'missing-key', count: 0 }] };
  globalThis.fetch = async () => Response.json(missingKey);
  assert.deepEqual(await fetchPublicTrafficCameras({ providers: ['west'] }), missingKey);

  scope.abort();
  globalThis.fetch = async (_url, init) => {
    init?.signal?.throwIfAborted();
    return Response.json(missingKey);
  };
  await assert.rejects(fetchPublicTrafficCameras({ signal: scope.signal }), error => error === scope.signal.reason);
} finally {
  globalThis.fetch = original;
}
