import assert from 'node:assert/strict';
import express from 'express';
import { desktopRequestGuard } from '../src/server/desktopRequestGuard';
import { internalReaderHeaders } from '../src/features/article-reader/server/internalReaderHeaders';
const token = 'test-only-capability';
const app = express(); app.use(express.json()); app.use(desktopRequestGuard(token));
let origin = '', parses = 0;
app.post('/parse', (_req, res) => { parses++; res.json({ text: 'Exact fixture publisher body', images: ['fixture-image'] }); });
app.post('/bundle', async (_req, res) => {
  const response = await fetch(origin + '/parse', { method: 'POST', headers: internalReaderHeaders({ GODS_EYE_DESKTOP_TOKEN: token }), body: '{}' });
  res.status(response.status).json(await response.json());
});
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
try {
  const address = server.address(); assert(address && typeof address !== 'string'); origin = `http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(origin + '/parse', { method: 'POST' })).status, 401);
  const bundle = await fetch(origin + '/bundle', { method: 'POST', headers: { 'x-gods-eye-desktop': token } });
  assert.equal(bundle.status, 200); assert.deepEqual(await bundle.json(), { text: 'Exact fixture publisher body', images: ['fixture-image'] });
  assert.equal(parses, 1);
  assert.deepEqual(internalReaderHeaders({}), { 'Content-Type': 'application/json' });
  assert.deepEqual(internalReaderHeaders({ GODS_EYE_DESKTOP_TOKEN: token, GODS_EYE_ADMIN_TOKEN: 'admin', OPENAI_API_KEY: 'never-forward' }), {
    'Content-Type': 'application/json', 'x-gods-eye-desktop': token, 'x-gods-eye-admin-token': 'admin',
  });
} finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
console.log('Desktop bundle-to-parser authentication works while untrusted direct reads stay denied.');
