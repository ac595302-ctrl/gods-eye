import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createFixedProxy } from '../src/features/world-map/server/fixedProxy';
import { readLimitedArrayBuffer, readLimitedText } from '../src/features/article-reader/server/networkHelpers';

// NASA EONET (25 Nov 2026) answers its JSON with Content-Type application/rss+xml, and World Map's Natural events layer
// failed with "Provider returned a non-JSON response". A JSON proxy serves a body that parses as JSON as JSON, and refuses
// one that does not; other proxies keep the upstream type.
const upstream = (body: string, type: string, status = 200) => async () => ({ response: new Response(body, { status, headers: { 'Content-Type': type } }) }) as any;
const serve = async (fetcher: any, json: boolean) => {
  const proxy = createFixedProxy({ safeExternalFetch: fetcher, readLimitedText, readLimitedArrayBuffer });
  const app = express(); app.get('/x', (_req, res) => void proxy(res, 'https://eonet.example/api/v3/events', 'NASA API', json ? { json: true } : {}));
  const server = app.listen(0); const port = (server.address() as AddressInfo).port;
  try { const response = await fetch(`http://127.0.0.1:${port}/x`); return { status: response.status, type: response.headers.get('content-type') || '', body: await response.text() }; }
  finally { server.close(); }
};
const events = JSON.stringify({ title: 'EONET Events', events: [{ id: 'EONET_1', geometry: [] }] });
const labelled = await serve(upstream(events, 'application/rss+xml; charset=utf-8'), true);
assert.equal(labelled.status, 200);
assert.match(labelled.type, /^application\/json/, 'JSON labelled as RSS is served as JSON');
assert.deepEqual(JSON.parse(labelled.body), JSON.parse(events), 'the body is unchanged');
const notJson = await serve(upstream('<rss><channel/></rss>', 'application/rss+xml'), true);
assert.equal(notJson.status, 502);
assert.match(JSON.parse(notJson.body).error, /not JSON/, 'a body that is not JSON is refused, never passed on as data');
const plain = await serve(upstream('<rss/>', 'application/rss+xml'), false);
assert.equal(plain.status, 200); assert.match(plain.type, /rss\+xml/, 'other proxies keep the upstream type');
console.log('Fixed proxy: JSON APIs are served as JSON whatever type the upstream claims; non-JSON bodies are refused.');
