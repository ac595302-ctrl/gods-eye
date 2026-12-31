import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { installProxiedFeedCache, ProxiedFeedCache } from '../src/features/world-map/server/proxiedFeedCache';
import { registerWorldMapProxyRoutes } from '../src/features/world-map/server/proxyRoutes';

test('OpenSky permission is deployment-owned, checked before cached and upstream reads', async () => {
  const app = express();
  let license = '', upstream = 0;
  installProxiedFeedCache(app, new ProxiedFeedCache({
    fetchAnswer: async url => {
      upstream++;
      assert.equal(url, 'https://opensky-network.org/api/states/all');
      return { status: 200, contentType: 'application/json', body: '{"states":null}' };
    },
  }));
  registerWorldMapProxyRoutes(app, {
    expensiveApiLimiter: (_req, _res, next) => next(),
    requireSensitiveRead: (req, res, next) => {
      if (req.get('x-local-test') !== 'operator') { res.sendStatus(403); return; }
      next();
    },
    getEnv: key => key === 'GODS_EYE_OPENSKY_OPERATIONAL_LICENSE' ? license : '',
    async safeExternalFetch() { throw Error('Unexpected outbound call from route.'); },
    async readLimitedText() { throw Error('Unexpected body read'); },
    parseCsvRecords: () => [], sanitizeProxyPath: value => value,
    async proxyFixedUpstream() { throw Error('Uncached proxy must not run'); },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const read = (path: string, authenticated = true) => fetch(`http://127.0.0.1:${address.port}${path}`, {
    headers: authenticated ? { 'x-local-test': 'operator' } : {},
  });
  try {
    const status = await read('/api/aircraft/provider-access?openSkyOperational=true');
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await status.json(), { openSkyOperational: false });
    assert.equal((await read('/api/aircraft/provider-access', false)).status, 403);
    const denied = await read('/api/opensky/states/all?license=1');
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, 'OPENSKY_LICENSE_REQUIRED');
    assert.equal(upstream, 0);
    license = 'true';
    assert.equal((await read('/api/opensky/states/all')).status, 403);
    license = '1';
    assert.deepEqual(await (await read('/api/aircraft/provider-access')).json(), { openSkyOperational: true });
    const permitted = await read('/api/opensky/states/all');
    assert.equal(permitted.status, 200);
    assert.equal(permitted.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await permitted.json(), { states: null });
    const cached = await read('/api/opensky/states/all');
    assert.equal(cached.headers.get('x-feed-cache'), 'cached');
    assert.equal(upstream, 1);
    license = '';
    assert.equal((await read('/api/opensky/states/all')).status, 403, 'withdrawal cannot serve cached global states');
    assert.equal(upstream, 1);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
