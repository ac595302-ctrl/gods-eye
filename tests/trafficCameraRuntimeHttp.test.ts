import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createTrafficCameraRuntime } from '../src/features/world-map/server/cameras/runtime';
const app = express(), order: string[] = [], calls: string[] = [];
const guard = (name: string): express.RequestHandler => (req, res, next) => { order.push(name); if (name === 'root' && req.get('x-fixture') !== 'approved') { res.sendStatus(403); return; } next(); };
app.use(guard('root'));
const runtime = createTrafficCameraRuntime({ getEnv: () => '', readLimitedJson: response => response.json(), readLimitedArrayBuffer: response => response.arrayBuffer(), safeExternalFetch: async url => {
  calls.push(url); return { finalUrl: url, response: new Response(JSON.stringify([{ id: 11, name: 'Official fixture camera', area: 'Manhattan', latitude: 40.7, longitude: -74, imageUrl: 'https://webcams.nyctmc.org/camera.jpg' }]), { headers: { 'Content-Type': 'application/json' } }) };
} });
runtime.register(app, { expensiveApiLimiter: guard('limit'), requireSensitiveRead: guard('read') });
const server = http.createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + (server.address() as any).port;
const request = (url: string) => fetch(origin + url, { headers: { 'x-fixture': 'approved' }, signal: AbortSignal.timeout(3000) });
try {
  assert.equal((await fetch(origin + '/api/public-traffic-cameras')).status, 403); assert.equal(calls.length, 0);
  order.length = 0; const unknown = await (await request('/api/public-traffic-cameras?providers=not-a-provider')).json(); assert.deepEqual(unknown.cameras, []); assert.deepEqual(unknown.providers, []); assert.deepEqual(order, ['root', 'limit', 'read']);
  const keyed = await (await request('/api/public-traffic-cameras?providers=ny511&limit=2')).json(); assert.equal(keyed.providers[0].status, 'missing-key'); assert.equal(calls.length, 0);
  const first = await request('/api/public-traffic-cameras?providers=nyc-manhattan&limit=1'); const payload = await first.json(); assert.equal(first.status, 200); assert.equal(payload.providers[0].status, 'ok'); assert.equal(payload.cameras.length, 1); assert.match(payload.cameras[0].imageUrl, /^\/api\/public-traffic-camera-media\?url=/);
  const second = await request('/api/public-traffic-cameras?providers=nyc-manhattan&limit=1'); assert.equal(second.headers.get('x-godseye-cache'), 'public-traffic-cameras'); assert.equal(calls.length, 1);
  for (const url of ['http://127.0.0.1/private.jpg', 'https://evil.test/secret.jpg', 'javascript:alert(1)']) assert.equal((await request('/api/public-traffic-camera-media?url=' + encodeURIComponent(url))).status, 400);
  assert.equal(calls.length, 1, 'URL gate runs before upstream fetch');
  runtime.clearCaches(); await request('/api/public-traffic-cameras?providers=nyc-manhattan&limit=1'); assert.equal(calls.length, 2, 'cache retirement belongs to the one runtime owner');
} finally { runtime.clearCaches(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
console.log('Extracted camera routes preserve guards, provider filtering, missing-key behavior, media allowlist, shared caches and cleanup.');
